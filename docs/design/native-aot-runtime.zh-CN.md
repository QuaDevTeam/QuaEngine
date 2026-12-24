# 原生 AOT 编译与运行时设计

> 状态：已实现。Native 发布构建默认把应用编译为 Hermes 字节码。本地热更新与可选 JIT 路径见 [原生 JavaScriptCore 运行时](./native-jsc-runtime.md)。

`quack project build --target native` 会把应用的 JavaScript 提前编译成 Hermes 字节码（`.hbc`），嵌入可执行文件，并在不使用 JIT 的情况下运行。配置和 API 中的 “AOT”（`jsExecution: 'aot'`、`executionMode: 'aot'`、Cargo feature `hermes-aot`）指的就是这一点。JavaScript 不会被编译成机器码。

## 目标

- **在禁止 JIT 的平台上运行。** iOS、Mac App Store 构建和主机平台禁止可写可执行内存。JavaScriptCore 在这些平台上只能在设备端解析源码再解释执行。
- **在 iOS 上只使用公开 API。** Apple 的公开头文件中没有 JavaScriptCore 的执行时限接口。
- **不分发明文剧本源码。** 字节码仍然可以被提取和反编译，只能视为混淆，不能视为保护。
- **不依赖系统运行时。** Linux 构建不再需要 `JavaScriptCoreGTK`。

`.qs` 文件仍然编译为普通的 TypeScript/JavaScript 模块。

## 为什么用字节码而不是机器码

早期版本用 Static Hermes 把 bundle 编译成 C，再链接为机器码。它并不更快，而且更难分发，因此已被替换。下表是 macOS arm64 上 Demo 400 步流程中每一步的中位耗时，包含发送给渲染器的 JSON：

| 引擎 | 每步耗时（ms） |
| --- | --- |
| JavaScriptCore，开启 JIT | 5.2–5.4 |
| Hermes 字节码 | 19.9–25.7 |
| Hermes 机器码 | 20.9–24.4 |
| JavaScriptCore，关闭 JIT | 26–29 |
| QuickJS | 89.5–96.3 |

上面的测试只连续运行 JavaScript，中间没有停顿。在打包后的 macOS Demo 中，JIT 没有带来提升。下表为启动并推进 12 句对白的结果，两者各运行四次，测试机为 M5 Max，当时还有其他负载：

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

1. Vite 把项目的 Native 入口打包成一个压缩后的 CommonJS 文件。只要有未打包的导入，构建就会失败。渲染进产物的模块会被记录，用于目标隔离检查。
2. Quack 用严格模式函数包裹该文件，以模块导出作为脚本的完成值，然后运行 `hermesc -O -emit-async-break-check`。执行时限依赖其中的中断检查。
3. Cargo 以 `--features hermes-aot` 构建 `quajs_native_app`。`QUA_NATIVE_APP_BYTECODE` 指定 `.hbc` 文件，`build.rs` 将其与 SHA-256 一起嵌入。
4. 打包 QPK 时会排除 `build.appAsset`。如果仍有 QPK 包含它，构建会失败。

`hermesc` 使用相对源码路径，因此字节码不含本地路径，相同输入得到相同输出。Rust 代码的发布构建也会把 panic 信息中的用户目录、Cargo 目录和源码目录替换为 `/home`、`/cargo` 和 `/source`。Demo 从源码到字节码约需六秒。

实现位于 [`hermes-bytecode.ts`](../../packages/build/quack/src/production/hermes-bytecode.ts)、[`vite.ts`](../../packages/build/quack/src/production/vite.ts) 和 [`build.ts`](../../packages/build/quack/src/production/build.ts)。

### 工具链

[`aot-hermes.json`](../../packages/native/crates/quajs_native_runtime/aot-hermes.json) 固定了 Hermes 的提交、源码哈希和字节码版本。每台机器需要构建一次 SDK，固定版本变化后需要重新构建：

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot --targets aarch64-apple-darwin aarch64-apple-ios
```

移动端发布同样需要宿主机切片，因为 Quack 会运行一次宿主机构建来读取运行时元数据。Quack 会在编译前列出所有缺失的切片。Quack 和 `build.rs` 都会校验 SDK 哈希。可用 `QUA_HERMES_AOT_SDK_DIR` 指定其他位置。

- 达到堆上限时抛出错误，而不是中止进程（`HERMESVM_EXCEPTION_ON_OOM`）。
- Android 使用 Hermes 内置的 Unicode 表，因为默认后端需要 `fbjni` 和 Java 类，而 NativeActivity 游戏不包含它们。因此 Android 上的日期、排序和大小写转换不跟随设备语言。

## 执行策略

| 目标 | 默认 | 是否允许 `jit` |
| --- | --- | --- |
| `ios`、`ios-simulator` | `aot` | 否 |
| `macos`，使用 `mac-app-store` 签名或 `allowJit: false` | `aot` | 否 |
| `macos`、`windows`、`linux`、`android` | `aot` | 是 |
| `pnpm dev:native` | JavaScriptCore，带 HMR 与 CDP | 默认 |

```yaml
targets:
  native:
    distribution:
      jsExecution: aot # 'aot'（默认）、'auto'（等同 'aot'）或 'jit'
```

被禁止的组合会在配置校验时失败，启动时也会再次拒绝。发布构建中 Quack 会把 `javascriptcore` 换成 `hermes-aot`，因此项目可以在 `build.cargoFeatures` 中保留 `javascriptcore` 供开发使用。macOS 字节码构建不包含 `com.apple.security.cs.allow-jit`。JIT 构建仍以明文形式把 `build.appAsset` 保存在 QPK 中。

## 启动校验

`native-app.json` 记录 `appDelivery: { mode: "hermes-bytecode", sha256 }`，可执行文件固定了 `native-app.json` 的哈希。启动时 [`packaged_app.rs`](../../packages/native/crates/quajs_native_app/src/packaged_app.rs) 会将其与嵌入字节码的哈希比对。`hermes-aot` 可执行文件拒绝明文应用，iOS 的任何构建都拒绝明文应用。

运行时版本格式为 `hermes-static-<commit>;hermes-aot-c-api-<n>;hbc-<version>`。shim 或 SDK 构建出现不兼容变化时，需要提升 C API 编号。

## 运行时

后端位于 [`src/hermes`](../../packages/native/crates/quajs_native_runtime/src/hermes)，由 Rust 模块、基于 JSI 的 C++ shim 和 JavaScript prelude 组成。它提供与 JavaScriptCore 后端相同的桥接、存储和 `GameStep` 调用。

- **原地读取字节码。** Hermes 直接从可执行文件读取嵌入的应用，由操作系统按需换入。
- **微任务。** 每次宿主调用返回前，shim 都会清空微任务队列。
- **执行时限。** `maxExecutionTimeMs` 使用 Hermes 的公开时限 API。Hermes 只在带中断检查的字节码中检查时限，因此在原生代码中到期的时限会保持挂起。shim 会在每次限时调用后运行一个小探针将其清除，否则它会中断下一次调用。
- **堆上限。** 默认 1 GiB。达到上限时当前调用失败，该运行时不再可用，进程继续运行。
- **管线监听器。** 监听器可以等待立即完成的异步操作。如果监听器挂起（例如等待 `waitFor`），会以 `unsupportedStepContextCommand` 失败，与 JavaScriptCore 一致。
- **缺少的内置对象。** 该 Hermes 构建没有 `Intl`、`eval` 和 `Function` 构造器。prelude 提供 UTF-8 的 `TextEncoder` 与 `TextDecoder`。`@quajs/render-core` 的 `splitGraphemes` 会退回到正则匹配，打字机效果不会拆开表情符号或组合字符。

## 动态 Runtime QPK

[Runtime QPK](./dynamic-runtime-qpk.md) 保持 `nativeCode: false`。设置 `hermesAot: true` 后，`buildRuntimePackageBuffer` 会把每个声明的模块及其可达的包内模块编译成一个 `.hbc` 文件，声明为 `variants["hermes-hbc-<version>"]`，并随包一起签名。原始 `.js` 保留给其他目标。Hermes 宿主拒绝没有匹配变体的模块。如果某个包声明了 Native 兼容性却没有字节码，Quack 会给出警告。

Hermes **不校验字节码**。恶意构造的 `.hbc` 可以破坏内存，独立的堆无法隔离它。

- 只加载签名已验证的包中的字节码，并使用 `executionMode: 'direct'`。
- 不要把来自不可信作者的字节码交给 `sandboxModuleEvaluator`。请在自己控制的服务器上编译其源码，或在独立进程中运行。

### 在打包后的应用中加载

包的字节码在应用自身的堆中执行，并共享应用的 `@quajs/*` 实例。在打包后的 Hermes 应用之外，`resolveNativeResidentHost` 返回 `undefined`，`jsExecution: jit` 构建也是如此。

```ts
import * as engine from '@quajs/engine'
import { createNativeResidentAssetsAdapter } from '@quajs/assets-native'
import { createNativeResidentRuntimeAdapters, resolveNativeResidentHost } from '@quajs/engine-native'

const host = resolveNativeResidentHost({ trustedKeys: { studio: STUDIO_PUBLIC_KEY_PEM } })
if (!host)
  throw new Error('Runtime packages need a packaged Hermes app.')

const game = new engine.QuaEngine({
  assets: { adapter: createNativeResidentAssetsAdapter({ host }) },
  ...createNativeResidentRuntimeAdapters({ host, sharedModules: { '@quajs/engine': engine } }),
})
await game.init()
for (const file of host.listInstalledPackages())
  await game.loadRuntimePackage(file)
```

- **投递。** 应用按文件名读取数据目录下 `qua-packages` 中的 `.qpk` 文件，该目录与 `qua-store` 同级。文件由安装程序、商店附加内容或平台下载器放入。QuaEngine 没有为打包后的应用提供下载功能。链接、子目录和超过 1 GiB 的文件会被拒绝。
- **信任。** 公钥是应用字节码的一部分，由已签名的可执行文件锁定。首次调用后，公钥在进程内不可更改。未签名的包、未知密钥和被修改的文件都会在挂载前被拒绝。
- **渲染。** 资源适配器把每个包当前生效的版本复制给渲染器，脚本除外。图片和声音归属于包 id，包不能替其他内容覆盖基础游戏的资源。
- **升级。** 升级会移除该包正在显示的全部内容。请自行重新显示新版本的内容，例如再次运行它的脚本。
- **共享模块。** 列出包会从应用导入的所有模块。共享整个模块会把它的全部导出保留在应用包中。Vite 无法解析的动态 `import()` 会在运行时以拒绝状态返回。

## 其他目标

| 目标 | 适用性 |
| --- | --- |
| Godot、Unity | 适合用同样的字节码替换 QuickJS，尚未实现。 |
| Web、Cocos | 不适用，JavaScript 引擎由平台提供。 |
| 主机平台 | 适合使用字节码，但需要各平台 SDK，尚未评估。 |
