# 原生 AOT 编译与运行时设计

> 状态：已实现。凡是由 QuaEngine 提供 JavaScript 引擎的地方，游戏都由 Hermes 运行。

`quack project build --target native` 会把应用的 JavaScript 提前编译成 Hermes 字节码（`.hbc`），嵌入可执行文件，并在不使用 JIT 的情况下运行。Cargo feature `hermes-aot`、包选项 `hermesAot` 等名称中的 “AOT” 指的就是这一点。JavaScript 不会被编译成机器码。

## 统一引擎

| JavaScript 运行位置 | 引擎 |
| --- | --- |
| Native 开发窗口、打包应用与嵌入库 | Hermes |
| Native 打包应用中的已签名运行时包 | Hermes |
| Godot 与 Unity | Hermes，可用 `build.jsEngine: quickjs` 改用 QuickJS |
| Web、Cocos | 平台自带的引擎 |
| `@quajs/generative` 对生成包的试运行 | 编译为 WebAssembly 的 QuickJS，用作沙箱 |

引擎差异会影响游戏表现。QuickJS 把 `'a'` 排在 `'B'` 之后，日期格式也不同，因此同一个存档或列表在两个目标上可能显示不同。所有宿主固定使用同一个 Hermes 提交，可以消除这种差异，开发者运行的也正是玩家运行的引擎。

## 目标

- **在禁止 JIT 的平台上运行。** iOS、Mac App Store 构建和主机平台禁止可写可执行内存。
- **在 iOS 上只使用公开 API。** Hermes 随应用一起分发，执行时限接口也包含在内。
- **不分发明文剧本源码。** 字节码仍然可以被提取和反编译，只能视为混淆，不能视为保护。
- **不依赖系统运行时。** 引擎不会随操作系统变化，Linux 构建也不需要额外的 JavaScript 库。

`.qs` 文件仍然编译为普通的 TypeScript/JavaScript 模块。

## 为什么用 Hermes 字节码

项目实现并实测过两种替代方案，现已移除：Static Hermes 生成的机器码，以及开启 JIT 的 JavaScriptCore。

**机器码**方案把 bundle 编译成 C 再链接。它并不更快，而且更难分发。下表是 macOS arm64 上 Demo 400 步流程中每一步的中位耗时，包含发送给渲染器的 JSON：

| 引擎 | 每步耗时（ms） |
| --- | --- |
| JavaScriptCore，开启 JIT | 5.2–5.4 |
| Hermes 字节码 | 19.9–25.7 |
| Hermes 机器码 | 20.9–24.4 |
| JavaScriptCore，关闭 JIT | 26–29 |
| QuickJS | 89.5–96.3 |

**JavaScriptCore** 在上面的测试中最快，但该测试只连续运行 JavaScript，中间没有停顿。在打包后的 macOS Demo 中，它的 JIT 没有带来提升，还多占用约 165 MB 内存。它也意味着玩家运行的引擎与开发者不同。下表为启动并推进 12 句对白的结果，两者各运行四次，测试机为 M5 Max，当时还有其他负载：

| | Hermes 字节码 | JavaScriptCore，开启 JIT |
| --- | --- | --- |
| 启动到标题画面 | 0.7–0.9 s | 0.9 s（首次启动 2.6 s） |
| 点击到新文本的中位时间 | 47–48 ms | 49–52 ms |
| CPU 时间 | 3.1–3.4 s | 3.5–3.6 s |
| 内存 | 633–636 MB | 792–804 MB |

| | 字节码 | 机器码 |
| --- | --- | --- |
| Demo 产物 | 5.2 MB，所有目标共用同一文件 | 每个目标 76 MB C 代码 |
| 构建工具 | 只需 `hermesc` | `shermes` 加每个目标的 C 编译器 |
| 单进程限制 | 无 | 最多 7 个编译单元，超出即中止 |
| 执行时限 | 有效 | 对编译后的代码无效 |

以上数据只来自一台机器和一个游戏，请在目标设备上实测后再作为依据。

## 构建

1. Vite 把项目的 Native 入口打包成一个压缩后的 CommonJS 文件。只要有未打包的导入，构建就会失败。实际打入产物的模块会被记录下来，用于目标隔离检查。
2. Quack 用严格模式函数包裹该文件，以模块导出作为脚本的完成值，然后运行 `hermesc -O -emit-async-break-check`。执行时限依赖其中的中断检查。
3. Cargo 以 `--features hermes-aot` 构建 `quajs_native_app`。`QUA_NATIVE_APP_BYTECODE` 指定 `.hbc` 文件，`build.rs` 将其与 SHA-256 一起嵌入。

`hermesc` 使用相对源码路径，因此字节码不含本地路径，相同输入得到相同输出。Rust 代码的发布构建也会把 panic 信息中的用户目录、Cargo 目录和源码目录替换为 `/home`、`/cargo` 和 `/source`。Demo 从源码到字节码约需六秒。`pnpm dev:native` 使用相同的步骤并附带 source map，保存后自动重新编译。

实现位于 [`hermes-bytecode.ts`](../../packages/build/quack/src/production/hermes-bytecode.ts)、[`vite.ts`](../../packages/build/quack/src/production/vite.ts) 和 [`build.ts`](../../packages/build/quack/src/production/build.ts)。

### 工具链

[`aot-hermes.json`](../../packages/native/crates/quajs_hermes/aot-hermes.json) 固定了 Hermes 的提交、源码哈希和字节码版本。每台机器需要构建一次 SDK，固定版本变化后需要重新构建：

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot --targets aarch64-apple-darwin aarch64-apple-ios
```

移动端发布同样需要宿主机切片，因为 Quack 会运行一次宿主机构建来读取运行时元数据。Quack 会在编译前列出所有缺失的切片。Quack 和 `build.rs` 都会校验 SDK 哈希。可用 `QUA_HERMES_AOT_SDK_DIR` 指定其他位置。

该 SDK 与标准 Hermes 构建有以下不同：

- 达到堆上限时抛出错误，而不是中止进程（`HERMESVM_EXCEPTION_ON_OOM`）。
- 所有目标的文本函数都使用 Hermes 内置的 Unicode 表（`HERMES_UNICODE_LITE`）。默认后端会调用操作系统，排序、日期和大小写转换会随系统及其语言变化。
- `drainMicrotasks(n)` 执行 `n` 个 Promise 任务后停止。原版 Hermes 会忽略这个上限，而 Godot 和 Unity 需要用它把很长的任务链分摊到多帧。

## 启动校验

`native-app.json` 以 `appBytecodeSha256` 记录字节码的哈希，可执行文件固定了 `native-app.json` 的哈希。启动时 [`packaged_app.rs`](../../packages/native/crates/quajs_native_app/src/packaged_app.rs) 会将其与嵌入字节码的哈希比对，并拒绝包含未知字段的启动文件。

`target-bundle-manifest.json` 中的 `nativeRuntime.jsEngineVersion` 必须与宿主完全一致，格式为 `hermes-static-<commit>;hermes-aot-c-api-<n>;hbc-<version>`。不含引擎的宿主使用 `unsupported`。shim 或 SDK 构建出现不兼容变化时，需要提升 C API 编号。

## 运行时

后端位于 [`src/hermes`](../../packages/native/crates/quajs_native_runtime/src/hermes)，由 Rust 模块、基于 JSI 的 C++ shim 和 JavaScript prelude 组成。JavaScript 在一个工作线程上运行，没有定时器或输入时线程会休眠。

- **原地读取字节码。** Hermes 直接从可执行文件读取嵌入的应用，由操作系统按需换入。
- **微任务。** 每次宿主调用返回前，shim 都会清空微任务队列。
- **执行时限。** `maxExecutionTimeMs` 使用 Hermes 的公开时限 API。Hermes 只在带中断检查的字节码中检查时限，因此在原生代码中到期的时限会保持挂起。shim 会在每次限时调用后运行一个小探针将其清除，否则它会中断下一次调用。
- **堆上限。** 默认 1 GiB。达到上限时当前调用失败，该运行时不再可用，进程继续运行。Hermes 不知道从 Rust 收到的缓冲区有多大，因此由 [`qua_hermes.h`](../../packages/native/crates/quajs_hermes/include/qua_hermes.h) 中的 `array_buffer` 上报大小，否则已丢弃的资源包和图片会一直留在内存中。
- **管线监听器。** 监听器可以等待立即完成的异步操作。如果监听器挂起（例如等待 `waitFor`），会以 `unsupportedStepContextCommand` 失败。
- **缺少的内置对象。** 该 Hermes 构建没有 `Intl`、`eval` 和 `Function` 构造器。prelude 提供 UTF-8 的 `TextEncoder` 与 `TextDecoder`。`@quajs/render-core` 的 `splitGraphemes` 会退回到正则匹配，打字机效果不会拆开表情符号或组合字符。

### 脚本桥接

当引擎在应用之外运行时（例如测试中），它通过 JSON 请求调用包脚本。类型定义为 `@quajs/native-contracts` 中的 `NativeJs*`，以及 Rust 中的 [`src/js`](../../packages/native/crates/quajs_native_runtime/src/js)。

- **句柄。** 模块、步骤、续体和监听器都是归属于某个包的不透明 id，卸载包时会一并释放。
- **限制。** `maxModuleBytes` 默认 4 MiB。`maxExecutionTimeMs` 默认为 `0`，即不限时，最大可设为 60,000。
- **模块。** 只能运行字节码。Quack 会把模块的导入打包进模块本身，模块不能使用顶层 `await`。
- **测试宿主。** 设置 `QUA_NATIVE_JS_BRIDGE=1` 后，以 `hermes-aot` 构建的应用会从标准输入读取这些请求，每行一个 JSON 对象。它执行同样的包检查，不能直接运行零散文件。

## 动态 Runtime QPK

[Runtime QPK](./dynamic-runtime-qpk.zh-CN.md) 保持 `nativeCode: false`。Quack 会把每个声明的模块及其可达的包内模块编译成一个 `.hbc` 文件，声明为 `variants["hermes-hbc-<version>"]`，并随包一起签名。原始 `.js` 保留给其他目标。Hermes 宿主拒绝没有匹配变体的模块。

只要包或其中某个插件通过 `metadata.nativeRenderer` 或 `metadata.renderers.native` 声明支持 Native，就会默认生成字节码。`buildRuntimePackageBuffer`、`QuackBundler` 和语言包遵循同一规则：

| `hermesAot` | 结果 |
| --- | --- |
| 未设置 | 为面向 Native 的包生成字节码，缺少 SDK 时构建失败 |
| `true` 或 `{ sdkDir }` | 为任意包生成字节码 |
| `false` | 不生成字节码。如果包面向 Native，Quack 会给出警告 |

`QuackBundler` 为其他平台构建时会跳过字节码。只要某种语言翻译了模块本身或它导入的任何模块，该语言就有自己的 `.hbc`，其他语言使用默认版本。`buildRuntimePackageBuffer` 按字面处理文件名，因此请用语言包翻译它生成的包，语言包中的脚本为 `.qs` 文件。`@quajs/generative` 的 `hermesAot` 只由宿主设置，不接受生成草稿中的值。

Hermes **不校验字节码**。恶意构造的 `.hbc` 可以破坏内存，独立的堆无法隔离它。

- 只加载签名已验证的包中的字节码，并使用 `executionMode: 'direct'`。
- 不要把来自不可信作者的字节码交给 `sandboxModuleEvaluator`。请在自己控制的服务器上编译其源码，或在独立进程中运行。

### 在打包后的应用中加载

包的字节码在应用自身的堆中执行，并共享应用的 `@quajs/*` 实例。在打包后的应用之外，`resolveNativeResidentHost` 返回 `undefined`。

```ts
import * as engine from '@quajs/engine'
import { createNativeResidentAssetsAdapter } from '@quajs/assets-native'
import { createNativeResidentRuntimeAdapters, resolveNativeResidentHost } from '@quajs/engine-native'

const host = resolveNativeResidentHost({ trustedKeys: { studio: STUDIO_PUBLIC_KEY_PEM } })
if (!host)
  throw new Error('Runtime packages need a packaged app.')

const game = new engine.QuaEngine({
  assets: { adapter: createNativeResidentAssetsAdapter({ host }) },
  ...createNativeResidentRuntimeAdapters({ host, sharedModules: { '@quajs/engine': engine } }),
})
await game.init()
for (const file of host.listInstalledPackages())
  await game.loadRuntimePackage(file)
```

- **投递。** 游戏启动所需的内容应作为资源包随应用发布。后续的包可以按下文的方式下载，也可以由安装程序或商店附加内容放入数据目录下与 `qua-store` 同级的 `qua-packages`，再按文件名加载。链接、子目录和超过 1 GiB 的文件会被拒绝。
- **信任。** 公钥是应用字节码的一部分，由已签名的可执行文件锁定。首次调用后，公钥在进程内不可更改。未签名的包、未知密钥和被修改的文件都会在挂载前被拒绝。
- **渲染。** 资源适配器把每个包当前生效的版本复制给渲染器，脚本除外。图片和声音归属于包 id，包不能替其他内容覆盖基础游戏的资源。
- **升级。** 升级会移除该包正在显示的全部内容。请自行重新显示新版本的内容，例如再次运行它的脚本。
- **共享模块。** 列出包会从应用导入的所有模块。共享整个模块会把它的全部导出保留在应用包中。Vite 无法在构建期解析的动态 `import()` 会在运行时返回被拒绝的 Promise。

### 下载运行时包

在项目配置中列出每个服务器。该列表由已签名的应用锁定，Native 宿主会拒绝其他地址：

```yaml
targets:
  native:
    distribution:
      downloadOrigins:
        - https://packages.example.com
```

然后与 Web 一样按 URL 加载。`assetsAdapter` 是传给引擎的资源适配器：

```ts
const index = await assetsAdapter.fetcher!.fetchJSON!<{ event: string }>('https://packages.example.com/index.json')
await game.loadRuntimePackage(`https://packages.example.com/${index.event}`)
```

- **地址。** 只接受 HTTPS。开发时可以从 `localhost`、`127.0.0.1` 和 `[::1]` 使用普通 HTTP。HTTPS 服务器可以重定向到其他 HTTPS 服务器，例如 CDN。
- **信任。** 下载的包与本地包经过相同的签名校验。索引等 JSON 文件没有签名，只能用来决定加载什么。
- **本地副本。** 包通过签名校验后才会保存。之后加载同一 URL 时直接使用副本，无需联网。每个版本应使用各自的 URL。`host.removeDownloadedPackage(url)` 删除副本。
- **进度与取消。** `host.download(url, { package: true, onProgress, signal, timeout })` 总是重新下载并返回字节。把结果传给 `loadRuntimePackage`，包会以同样的方式保存。
- **限制。** 单个文件最大 1 GiB。30 秒内没有收到任何数据时下载失败，可以在 `host.download` 的 `timeout` 中以毫秒为单位修改该时长。中断的下载会从头开始。
- **权限。** 只有列表不为空时，Quack 才会添加 Android 的 `INTERNET` 权限和 Mac App Store 的网络权限。自定义的 macOS entitlements 文件需要自行包含 `com.apple.security.network.client`。
- **iOS 备份。** 保存的包会计入玩家的设备备份。

## Godot 与 Unity

这两个宿主默认运行同样的字节码，也可以用 [`build.jsEngine`](../content/docs/platforms/godot.md#选择-javascript-引擎) 改用 QuickJS。

- **共用一个 VM crate。** [`quajs_scene_vm`](../../packages/platform/scene-runtime/native) 为两个宿主提供同一套 API，可使用任一引擎，并用同一套测试覆盖两者。[`quajs_hermes`](../../packages/native/crates/quajs_hermes) 保存固定版本、SDK 校验和链接逻辑，Native 也使用它。发布的 `@quajs/godot-host` 与 `@quajs/unity-host` 包会将 `quajs_scene_vm`、`quajs_hermes` 及配套 crate 归档在 `dist/runtime` 下（生成工程时仅复制当前构建平台的 Hermes 库切片），使生成工程在单仓外部也能独立编译。
- **帧预算。** 每帧最多用 4 ms 执行 Promise 任务，其余留到下一帧。`quajs_scene_vm` 在两种引擎上均按每轮单步推进一个任务——Hermes 调用修改版 SDK 的 `drainMicrotasks(1)`，QuickJS 调用 `JS_ExecutePendingJob`——并在两轮之间检查已用耗时，以强制执行每帧 4 ms 的任务预算。
- **没有执行时间限制。** 这些宿主不会中断 JavaScript，因此字节码不包含中断检查。
- **信任。** 游戏程序与旁边的原生库具有相同的信任级别。两个宿主仍然拒绝运行时 QPK。

## 其他目标

| 目标 | 适用性 |
| --- | --- |
| Web、Cocos | 不适用，JavaScript 引擎由平台提供。 |
| 主机平台 | 适合使用字节码，但需要各平台 SDK，尚未评估。 |

## 测试

以下命令需要已准备好的 SDK，最后一条会用签名包驱动真实应用：

```sh
cargo test --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features hermes-aot --lib
cargo test --manifest-path packages/native/Cargo.toml -p quajs_native_app --features hermes-aot
pnpm --filter @quajs/native-product-smoke exec vitest run
```
