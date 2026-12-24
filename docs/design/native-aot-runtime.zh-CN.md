# 原生 AOT 编译与运行时设计

> 状态：已落地架构与实施规范（AOT-First 生产打包、Static Hermes 多分片编译、禁 JIT 平台硬门禁与动态 Runtime QPK `.hbc` 变体签名已接入；开发期热更新与可选 JIT 基线见 [原生 JavaScriptCore 运行时](./native-jsc-runtime.md)）。

本文档定义 QuaEngine 原生目标（`quack project build --target native`）的 JavaScript 提前编译（AOT）架构、多编译单元分片流水线、禁 JIT 分发平台硬门禁以及动态 Runtime QPK 的预编译字节码闭环。

## 背景与目标

在基于 JavaScriptCore 的初始原生打包流程中，逻辑层代码（`@quajs/engine`、功能插件、QuaUI 运行时以及由 `.qs` 编译生成的 TypeScript/JavaScript 模块）由 Vite 以 SSR 单文件模式输出为明文 ESM 脚本 `assets/scripts/native-app.mjs`，并直接写入未压缩、未加密的 `startup.qpk` 与 `content-0.qpk`（见 [`packages/build/quack/src/production/build.ts`](../../packages/build/quack/src/production/build.ts)）。进程启动时，客户端先用 Rust SWC 将该文件解析并降级为 `System.register` 字符串，再通过 `Function('System', ...)` 交由 `JSEvaluateScript` 二次词法/语法解析后运行（见 [`packages/native/crates/quajs_native_runtime/src/jsc/modules.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/modules.rs)）。

在面向多平台发行时，上述路径存在四项现实限制：

1. **禁 JIT 分发平台缺少机器码路径**：在 iOS（App Store / Ad-Hoc / Enterprise）、未授予 `com.apple.security.cs.allow-jit` 的 macOS 沙盒/Mac App Store 分发模式，以及主机与封闭系统（Switch / PlayStation / Xbox / tvOS / visionOS）上，内核强制执行 `W^X`，禁止第三方应用分配可写可执行内存页。JavaScriptCore 在此类平台上退化为“客户端双重解析数 MB 明文源码 + 纯 LLInt 解释执行”，且系统 `JavaScriptCore.framework` 未公开离线字节码 API（`JSScript.h` 属于私有头文件）。
2. **iOS 系统 JSC 未公开符号风险**：现有执行超时看门狗调用的 `JSContextGroupSetExecutionTimeLimit` 未包含在公开的 iOS JavaScriptCore 头文件中（见 [`packages/native/crates/quajs_native_runtime/src/jsc/value.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/value.rs)），存在 App Store 静态扫描拒审隐患。
3. **生产包暴露明文业务与剧本代码**：未压缩的 `.qpk` 直接携带 `native-app.mjs` 明文脚本与编译后的 `.qs` 剧情代码。
4. **冷启动解析成本与外部运行时体积**：单文件脚本体量随章节增长逼近 `JscSandboxLimits` 默认 4 MiB 单模块上限；此外 Linux 可重定位包依赖宿主预装 `JavaScriptCoreGTK`，Windows 与 Android 需捆绑体积较大的 `bun-webkit` 与 ICU 数据。

### 设计原则

1. **生产构建默认优先 AOT（AOT-First），禁 JIT 平台强制 AOT（Fail-Closed）**：五个原生生产目标（`macos`、`windows`、`linux`、`ios`、`android`）在 `release` 构建下默认优先采用机器码 AOT；凡在分发层面不支持运行时 JIT 的平台（`ios`、禁 `allow-jit` 的 `macos` 及未来主机目标）硬性锁定 `aot`，显式配置为 `jit` 或尝试回退加载明文脚本均在构建期与启动期直接报错阻断；允许 JIT 的平台保留本地 `pnpm dev:native` 秒级热更新以及显式选配的 `jit` 路径。
2. **保持 `.qs` → TypeScript/JavaScript 编译模型不变**：`@quajs/script-compiler` 继续将 `.qs` 编译为标准 TS/JS 模块，不引入第二套剧本表格解释器，直接在 `.qs` 与引擎、业务逻辑汇合后的 TS/JS 打包产物上通过多编译单元分片并行编译生成原生机器码。

## 实测基线与可行性依据

基于 Demo（[`demo/vite.native-jsc.config.ts`](../../demo/vite.native-jsc.config.ts)）与 `quajs_native_runtime` Release 基准（[`packages/native/crates/quajs_native_runtime/examples/jsc_performance.rs`](../../packages/native/crates/quajs_native_runtime/examples/jsc_performance.rs)）的实测结果：

- **产物规模**：Demo 单文件 SSR 产物为 3,247.1 KB（104,206 行，158 个模块），Rolldown `--minify` 后为 2,453.1 KB；其中 16 个 `.qs` 章节模块编译生成的 TS/JS 占 1,955.8 KB（61.7%），引擎、插件、QuaUI 与业务 TS 合计 1,291.3 KB。
- **动态语言特性审计**：扫描完整产物确认 `eval` = 0、`new Function` = 0、动态 `import()` = 0、`function*` = 0、`async function*` = 0、`WeakRef` = 0、`FinalizationRegistry` = 0，无 `Intl` 硬依赖；仅使用标准 ES2022 子集（5 处 `new Proxy`、4 处 `BigInt` 64 位 FNV-1a 哈希、17 处 `WeakMap`、`TypedArray`、`RegExp` 以及 `Promise` / `async` / `await`）。
- **无 JIT 运行期敏感度**：本机 Release 实测中，JSC 默认开启 JIT 时单步 `GameStep` 桥接耗时 `9.89 µs`、32 KB 视图投影耗时 `24.3 µs`；设置 `JSC_useJIT=false` 关闭全部 JIT 后分别为 `8.95 µs` 与 `21.5 µs`。WGPU 渲染提交、动画插值、打字机揭示、Rodio/HRTF 混音与 QuaLix 视频解码均位于 Rust 原生层，逻辑工作线程无 60 Hz 轮询，仅由交互意图与定时器驱动唤醒。

### Static Hermes 多单元分片路线

选用 MIT 许可的 Static Hermes（`shermes`）作为原生机器码 AOT 编译器：

1. **兼容现有 TS 擦除产物**：对 Vite/Rolldown 擦除类型后的标准 ES2022 代码运行默认模式的 `shermes -O -emit-c --exported-unit=<name>`，无需将现有 TypeScript 改写为受限强类型方言即可保留 `Proxy`、`BigInt`、`async/await` 与装饰器运行时语义，同时将 JS 函数离线编译为 C 函数，再由目标平台 C 编译器产出原生机器码。
2. **多 `SHUnit` 分片消除巨型单文件编译瓶颈**：单个 10 万行级 C 翻译单元在 Clang `-O2` 或 Windows MSVC 下会产生较高的编译内存与耗时开销。Static Hermes 支持在同一 `SHRuntime` 内链接并按拓扑顺序初始化多个独立的 `SHUnit`（`sh_export_<unit_name>`）。将产物按核心库与剧本/业务模块切分为 50–250 KB 的分片后，可多核并行执行 `shermes` 与 C 编译，并按分片 SHA-256 做增量缓存，修改单章 `.qs` 只需重编对应分片。

## 总体流程与平台策略

```text
[源码层]
  *.qs 剧本 ──(@quajs/script-compiler)──┐
  *.scss/QSS ─(@quajs/vite-plugin-native-ui)─┼─> 标准 TS / TSX 模块图
  @quajs/* 引擎、插件与业务代码 ────────┘
                     │
                     ▼ (Vite / Rolldown 分块打包 + Target Isolation 校验)
        多编译单元 JS 分片 (unit_0_runtime, unit_1_app, unit_2_scene_a, ...)
                     │
        ┌────────────┴────────────────────────────────────┐
        │ 默认优先 & 禁 JIT 平台强制: jsExecution = aot   │ 仅允许 JIT 平台显式选配: jit
        ▼                                                 ▼
  并行 shermes -O -emit-c --exported-unit=qua_unit_i    构建期 SWC 预降级 + 压缩封装
  (带分片级 SHA-256 本地缓存)                                    │
        │                                                 ▼
        ▼                                           cargo build --release
  多核并行 C 编译 (Clang / clang-cl / MSVC / NDK)    --features javascriptcore
  归档为 libqua_native_app_aot.a / .lib                   │
        │                                                 ▼
        ▼                                           可选 JSC JIT 宿主
  cargo build --release --features hermes-aot       (同时用于本地 dev:native 热更新)
  静态链接全部 SHUnit + libhermesvm_aot
        │
        ▼
  [已签名原生可执行文件]
   - 启动直接调用二进制内原生机器码 SHUnit 表
   - QPK 零明文 .mjs、客户端零 SWC 依赖、macOS 默认无 allow-jit
   - 动态 Runtime QPK 加载经 P-384 v2 签名的预编译 .hbc 字节码变体
```

### 平台执行策略矩阵

| 目标平台 / 场景 | 分发层 JIT 可用性 | 默认 `jsExecution` | 是否允许配置 `'jit'` | 常驻主包交付形态 | 动态 Runtime QPK 载荷 |
| --- | --- | --- | --- | --- | --- |
| `ios` / `ios-simulator` (Release) | 禁止 (`W^X`) | `aot`（强制） | 禁止（构建报错阻断） | 多分片 `SHUnit` 原生机器码静态链入 `game` Mach-O | 预编译签名 `.hbc` 变体 |
| `macos`（Mac App Store / 无 `allow-jit`） | 禁止 / 受限 | `aot`（强制） | 禁止（构建报错阻断） | 多分片 `SHUnit` 原生机器码静态链入 `.app`（无 `cs.allow-jit`） | 预编译签名 `.hbc` 变体 |
| 主机 / 封闭 OS（规划目标） | 禁止 | `aot`（强制） | 禁止（构建报错阻断） | 多分片 `SHUnit` 原生机器码静态链接 | 预编译签名 `.hbc` 变体 |
| `macos`（Developer ID / Ad-Hoc Release） | 允许 | `aot`（默认优先） | 允许显式选配 | 默认同上（默认不写入 `cs.allow-jit` entitlement） | 预编译签名 `.hbc` 变体 |
| `windows` (`x64 MSVC` Release) | 允许 | `aot`（默认优先） | 允许显式选配 | 多分片 `SHUnit` 经 `clang-cl` / MSVC 并行编译静态链入 `game.exe` | 预编译签名 `.hbc` 变体 |
| `linux` (`x64 / arm64` Release) | 允许 | `aot`（默认优先） | 允许显式选配 | 多分片 `SHUnit` 静态链入 `game`（免除宿主系统 `JavaScriptCoreGTK` 运行时依赖） | 预编译签名 `.hbc` 变体 |
| `android` (`arm64-v8a` Release) | 允许 | `aot`（默认优先） | 允许显式选配 | 多分片 `SHUnit` 经 NDK Clang 并行编译静态链入 `libquajs_native.so`（免打包 `libjsc.so`） | 预编译签名 `.hbc` 变体 |
| 本地开发窗口 (`pnpm dev:native`) | 开发机允许 | `jit`（开发默认） | 默认（可加 `--aot` 预演） | Vite 实时输出 `.mjs` + CDP 调试端口 `127.0.0.1:4789` | 开发策略直接求值 |

## 子系统契约设计

### 1. 多编译单元分片与增量缓存

在不改动 `.qs` → TS/JS 编译语义的前提下，Quack 在生产 `aot` 打包阶段注入确定性分块规则：

1. **分片切分**：
   - `unit_000_vendor`：`@quajs/*` 核心引擎、功能插件与纯逻辑第三方依赖；
   - `unit_001..N_scene_<hash>`：按 `.qs` 剧本模块（或按约 150 KB 阈值归并的小模块组）生成独立 chunk；
   - `unit_last_entry`：会话组装与驻留入口（向宿主受控槽位 `__quaRegisterResidentApp` 注册 `{ bootstrap, destroy, getInteractionDiagnostics }` 及共享模块目录 `globalThis.__quaDirectSharedModules`）。
   - 跨分片引用由打包插件转换为面向宿主静态注册表 `globalThis.__quaAotRegistry` 的闭包注册与读取，保证每个分片均为无外部文件导入的顶层脚本，可直接作为单个 `shermes --exported-unit` 输入。所有分片的已渲染模块汇总写出 `retained-module-graph.json`，继续执行五端目标核心隔离校验。
2. **语法归一化与并行 C 编译**：
   - 分片在进入 `shermes` 前先经过一道固定 SWC 降级 pass，将外部依赖可能引入的 `async function*` 等语法统一降级为标准 ES2020 Promise 状态机；
   - 以 `sha256(shermesDigest + targetTriple + compileFlags + chunkBytes)` 作为缓存键查找 `.quack-cache/native-aot/<key>.o`，未命中分片按 CPU 核心数并发执行 `shermes -O -g -emit-c --exported-unit=qua_unit_<i>` 与目标 C 编译器（`-O2 -fvisibility=hidden`）；
   - 生成汇总文件 `qua_aot_manifest.c`：

```c
#include <hermes/VM/static_h.h>
#include <stdint.h>

extern SHUnit *sh_export_qua_unit_0(void);
extern SHUnit *sh_export_qua_unit_1(void);

typedef SHUnit *(*QuaShUnitCreator)(void);
const QuaShUnitCreator QUA_AOT_UNITS[] = {
    sh_export_qua_unit_0,
    sh_export_qua_unit_1,
};
const uint32_t QUA_AOT_UNIT_COUNT = 2;
const char QUA_AOT_MANIFEST_SHA256[] = "<all-units-sha256>";
```

所有分片目标文件与 `qua_aot_manifest.o` 归档为 `libqua_native_app_aot.a`（Windows 为 `qua_native_app_aot.lib`），供 `quajs_native_app` 在 `cargo build --release` 阶段静态链接。由于 Static Hermes `SHRuntime::units[8]` 将索引 `0` 保留为未分配哨兵、单进程最多允许注册 `7` 个（`1..=7`）静态 `SHUnit`（`include/hermes/VM/sh_runtime.h`），Quack 会将任意数量的细粒度 `.cjs` 分块按字节大小确定性归并为最多 `7` 个均衡编译分片，在兼顾多核并行 C 编译与增量 SHA-256 缓存的同时不受章节数上限约束。

### 2. 项目配置与 Fail-Closed 校验（`qua.project.yaml` & `@quajs/quack`）

扩展 [`packages/build/quack/src/project-native-distribution.ts`](../../packages/build/quack/src/project-native-distribution.ts) 与 [`packages/build/quack/src/project-native.ts`](../../packages/build/quack/src/project-native.ts)：

```yaml
targets:
  native:
    distribution:
      # 默认 'aot'（AOT-First）：全部五个原生平台生产构建默认采用 Static Hermes 机器码 AOT
      # 'auto'：等同于优先选择 'aot'
      # 'jit'：仅允许在分发层支持 JIT 的平台显式启用；若目标含 ios 或无 allow-jit 的 macos，直接报错阻断
      jsExecution: aot
      macos:
        minimumSystemVersion: '11.0'
        signing:
          # 支持 'adhoc' | 'developer-id' | 'mac-app-store'
          mode: developer-id
```

校验与派生规则：

- 当 `platform === 'ios'`（含 `--platform ios` 与 `--platform ios-simulator`），或 `platform === 'macos'` 且 `signing.mode === 'mac-app-store'` / `signing.allowJit === false` 时，判定为禁 JIT 分发目标。若配置 `jsExecution: 'jit'`，`validateQuaProjectConfig`、`quack project doctor` 与 `createQuaProjectNativeArtifactPlans` 直接抛出错误终止。
- 在 `release` + `aot` 计划下，Quack 自动将编译 `quajs_native_app` 的运行时 Cargo feature 归一化为 `hermes-aot`，因此项目无需为生产构建手工改动供 `dev:native` 使用的 `cargoFeatures` 列表。
- 当 `macos` 构建处于 `aot` 模式时，[`packages/build/quack/src/production/macos.ts`](../../packages/build/quack/src/production/macos.ts) 默认生成的签名 `entitlements.plist` 不再包含 `com.apple.security.cs.allow-jit`。

### 3. 五端 Static Hermes 预构建工具链

参照 `mobile-jsc.json` 与 [`packages/native/sdk/prepare-android-jsc.py`](../../packages/native/sdk/prepare-android-jsc.py) 的供应链校验模式：

- **`packages/native/crates/quajs_native_runtime/aot-hermes.json`**：锁定上游 `meta/hermes` 精确 commit SHA、源码与预构建包 SHA-256、HBC 字节码版本号（`hbcVersion`）、macOS / Linux / Windows 三端构建宿主机 `shermes` 与 `hermesc` 可执行文件摘要，以及九个目标架构切片（`aarch64-apple-darwin`、`x86_64-apple-darwin`、`aarch64-apple-ios`、`aarch64-apple-ios-sim`、`x86_64-apple-ios`、`x86_64-pc-windows-msvc`、`x86_64-unknown-linux-gnu`、`aarch64-unknown-linux-gnu`、`aarch64-linux-android`）的 `libhermesvm_aot` 静态库 SHA-256。
- **`packages/native/sdk/prepare-hermes-aot.py`**：将经过哈希校验的编译器与静态库安装至 `QUA_HERMES_AOT_SDK_DIR`（默认 `.local/hermes-aot`），并提供 `--build-from-source` 选项使用 CMake + Ninja + Clang/MSVC/NDK 以 `-DHERMES_ENABLE_JIT=OFF -DHERMES_ENABLE_DEBUGGER=OFF` 从锁定源码重编。`build.rs` 与 Quack 在链接前复核全部输入文件摘要。

### 4. Rust 运行时 `hermes-aot` 后端（`quajs_native_runtime`）

逻辑层与 `quajs_wgpu_renderer` 之间仍仅通过 `@quajs/pipeline` 通信，渲染器与 TS 适配层协议保持不变。

```toml
[features]
default = []
javascriptcore = [
  "dep:javascriptcore-sys",
  "dep:otter-jsc-sys",
  "dep:swc_common",
  "dep:swc_ecma_ast",
  "dep:swc_ecma_parser",
  "dep:swc_ecma_codegen",
  "dep:swc_ecma_transforms_base",
  "dep:swc_ecma_transforms_module",
]
hermes-aot = ["dep:cc"]
```

- **裁剪客户端 SWC 依赖**：`hermes-aot` 不链接任何 `swc_*` crate。
- **微任务队列排空**：JSC 会在最外层 C API 返回前自动排空微任务，而 Static Hermes 必须在 C++ 桥接层每次完成 `_sh_unit_init`（按序初始化 `QUA_AOT_UNITS[0..QUA_AOT_UNIT_COUNT]`）、渲染意图回调或定时器触发后显式循环调用 `drainJobs()`，确保 `async function bootstrap()` 与管线异步续体及时落盘发布 `view/update`。
- **宿主原语与存储对齐**：在初始化 `SHUnit` 前向 `SHRuntime` 注入与 [`jsc_backend.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/jsc_backend.rs) 一致的 `console`、`AbortController`、定时器钩子、`__quaNativeRendererBridge`、`__quaNativePipelineBridge`、`TextEncoder`/`TextDecoder` 及持久化 `ProductStorage`。
- **公开合规的超时与内存隔离**：使用 Hermes 公开的超时监控机制执行 `maxExecutionTimeMs` 预算（替代 iOS 未公开的 `JSContextGroupSetExecutionTimeLimit`）；为 `sandboxed` 动态包创建的独立 `SHRuntime` 同时启用硬性 GC 最大堆上限，并按“应用 `destroy` → 清除超时监控 → 释放持久化句柄表 → 销毁 `SHRuntime`”的固定顺序回收资源。

### 5. 生产包去明文化与启动清单校验

- **QPK 剔除主程序脚本**：生产打包时，主应用代码无论处于默认 `aot` 模式（静态链入二进制机器码段）还是显式选配的 `jit` 模式（构建期 SWC 预降级压缩后内嵌二进制数据段），`QuackBundler` 均将 `build.appAsset` 从 `content-*.qpk` 与 `startup.qpk` 中剔除。
- **清单与启动门禁**：
  - [`packages/native/contracts/src/target-bundle/native-runtime-validation.ts`](../../packages/native/contracts/src/target-bundle/native-runtime-validation.ts) 中的 `TargetBundleNativeRuntimeInfo` 增加 `executionMode: 'aot' | 'jit'`，在 `hermes-aot` 下将引擎指纹记录为 `"hermes-static-<commit>;hermes-aot-c-api-1;hbc-<ver>"`；
  - `native-app.json`（由编译进可执行文件的 `QUA_NATIVE_DISTRIBUTION_SHA256` 锁定）记录 `appDelivery: { mode: "aot-linked", manifestSha256: "<QUA_AOT_MANIFEST_SHA256>", unitCount: N }`；
  - [`packaged_app.rs`](../../packages/native/crates/quajs_native_app/src/packaged_app.rs) 启动时核对二进制内嵌的 `QUA_AOT_MANIFEST_SHA256` 与 `target-bundle-manifest.json`：凡禁 JIT 平台或 `hermes-aot` 可执行文件，一律拒绝从外部路径或 QPK 求值明文主应用脚本。

### 6. 动态 Runtime QPK 的 `.hbc` 预编译字节码闭环

动态加载的 [Runtime QPK](./dynamic-runtime-qpk.md) 继续遵守 `nativeCode: false` 约束（严禁携带动态库或原生机器码），在 `hermes-aot` 宿主上通过内置字节码执行器运行预编译 `.hbc`：

1. **构建期双变体与签名**：Quack 打包 Runtime QPK 时，利用 [`packages/native/engine-native/src/runtime/module-loader.ts`](../../packages/native/engine-native/src/runtime/module-loader.ts) 已有的 `variants` 字段，在保留 `.js` 资产（供 Web 与 `dev:native` 使用）的同时，将入口模块及其 `metadata.nativeJsc.imports` 封闭子图在构建期合并降级后调用 `hermesc -O -emit-binary` 产出 `<module>.hbc`，登记至 `variants["hermes-hbc-<ver>"]`，并纳入 ECDSA P-384 + SHA-384 Signature v2 完整资产目录签名。
2. **守卫校验与隔离执行**：
   - `@quajs/native-contracts/package-guard` 继续拦截 `.dylib`、`.so`、`.dll`、`.wasm` 等原生二进制扩展名，仅在 `variants["hermes-hbc-*"]` 显式声明且 `nativeCode: false` 校验通过时允许加载 `.hbc` 字节码，并由 Rust 校验 `.hbc` 魔数、精确 `hbcVersion` 与 `maxModuleBytes`；
   - `executionMode: 'direct'`（受信签名包）在常驻主程序的 `SHRuntime` 内直接零解析加载 `.hbc`，通过 `globalThis.__quaDirectSharedModules` 与 AOT 机器码编译的核心引擎对象共享同一 GC 堆；
   - `executionMode: 'sandboxed'`（非受信/UGC 包）在独立隔离的 `SHRuntime` 中加载 `.hbc`，经 JSON 安全 `GameStep` 命令与续体桥接通信；缺少 `sandboxEvaluator` 时直接拒绝激活。

## 分阶段实施与验证门禁

1. **阶段 M1（Static Hermes 工具链与多 `SHUnit` 分片编译穿刺）**：落地 `aot-hermes.json` 与 `prepare-hermes-aot.py`，用完整 Demo TS + 16 章 `.qs` 分片实测 `shermes -O -emit-c --exported-unit` + Clang 并行编译与 Rust FFI 初始化，验证首帧 `view/update` 发布、单章增量重编耗时、Promise 微任务排空、`Proxy`/`BigInt` 语义及 100 次 `SHRuntime` 创建/销毁无泄漏。
2. **阶段 M2（`quajs_native_runtime` `hermes-aot` 后端实现）**：完成常驻产品桥接、`GameStep` 工厂与续体协议、管线订阅回调、命名空间资源账本与独立沙箱 `SHRuntime`，跑通现有宿主脚本求值测试矩阵与基准对比。
3. **阶段 M3（Quack 五端 AOT-First 生产打包与禁 JIT 门禁）**：集成自动分片器、分片 SHA-256 缓存、`jsExecution` 默认 `'aot'` 策略、禁 JIT 平台 Fail-Closed 校验、QPK 剔除明文 `native-app.mjs` 以及 `--progress-fd 3` 进度阶段更新；通过 AOT 生产模式下的 `pnpm native:e2e`（15 张 WGPU 检查点截图）、QPK 零明文主脚本扫描、iOS Mach-O 符号审计（`otool -L` / `nm -u` 确认未链接系统 `JavaScriptCore.framework`、零私有符号、零 `MAP_JIT`）及移动端杀进程重启存档恢复验证。
4. **阶段 M4（动态 Runtime QPK `.hbc` 变体闭环）**：完成 Quack `.hbc` 变体生成与 P-384 v2 签名、守卫放行与篡改拦截、多 QPK 同场景续写、存读档依赖追踪、卸载内存回收测试以及五端目标核心隔离校验。
