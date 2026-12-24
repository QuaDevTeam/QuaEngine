# 原生 JavaScriptCore 运行时

JavaScriptCore 是 Native 打包应用的可选引擎，仅在设置 `targets.native.distribution.jsExecution: jit` 时使用。Native 的其他部分，包括开发和嵌入库，都运行在 [Hermes](./native-aot-runtime.md) 上。选用它的应用与开发时使用的引擎不同，需要单独测试。

构建 `quajs_native_runtime` 或 `quajs_native_app` 时需要加上 `--features javascriptcore`。两个 feature 同时启用时以 `hermes-aot` 为准，都未启用的构建会显式暴露不支持求值器的状态。

## 平台依赖

| 目标平台 | JavaScriptCore 提供方 |
| --- | --- |
| macOS arm64 / x64 | 系统 JavaScriptCore framework |
| iOS arm64 与 iOS Simulator | 系统 JavaScriptCore framework，签名资源包使用与操作系统版本无关的提供方标识符 |
| Android arm64-v8a | 固定在 `crates/quajs_native_runtime/mobile-jsc.json` 中的打包版 JavaScriptCore 动态库 |
| Linux | JavaScriptCoreGTK 开发包，优先使用 `libjavascriptcoregtk-4.1-dev` |
| Windows x64 MSVC | `otter-jsc-sys = 0.1.1`，静态链接的 bun-webkit 发行版 |

Windows 依赖在首次构建时会从 `oven-sh/WebKit` 下载并缓存固定版本 `aaf3f80b1cc701b412f8abfb7c7f413644a229ff` 的发行包，并链接 JavaScriptCore、WTF、ICU 以及所需的 Windows 系统库。主动设置的 `BUN_WEBKIT_VERSION` 覆盖值会被嵌入宿主的运行时标识中。Windows 运行时与链接测试配置在 `.github/workflows/native-jsc.yml`；单靠跨目标 `cargo check` 不能证明 Windows 链接、JIT 执行或窗口行为正常。

在为 Android 构建之前，需先运行 `python3 packages/native/sdk/prepare-android-jsc.py <directory>`，并将 `QUA_ANDROID_JSC_LIB_DIR` 指向该目录。该辅助脚本会校验固定的 arm64 bun-webkit 静态发行包，并使用 NDK r28c 将其 C API 链接为 16 KB 对齐的动态库。Cargo 在链接前会校验产出的库摘要，Quack 也会原样打包这一二进制文件。编译桌面窗口探测程序的 Linux 构建环境需要安装 JavaScriptCoreGTK、ALSA 和 libudev 开发包。

iOS 系统 JSC 导出了本运行时所使用的执行超时看门狗（execution-time watchdog），但其设置/清除函数未包含在公开的 iOS JavaScriptCore 头文件中。仅完成归档构建或在模拟器上运行，并不能证明该 API 依赖满足 App Store 上架合规要求。

启用 Hardened Runtime 的 macOS 发布包必须在签名 entitlements 中开启 `com.apple.security.cs.allow-jit`，以允许 JSC 执行 JIT 代码。

`QuaNativeHostInfo.runtime.jscVersion` 以 `javascriptcore-<provider>;javascriptcore-c-api-1` 形式上报诊断用的底层引擎版本与 QuaEngine 桥接层 ABI（macOS 上报系统 framework 版本，Linux 上报已加载的 GTK 库版本，iOS 上报系统提供方标识，Windows 与 Android 上报随包锁定的 `bun-webkit` 构建标识）。启动校验仅检查 JavaScriptCore 启用状态（`unsupported` vs 已启用）与桥接层 ABI（`javascriptcore-c-api-1`）是否一致，不对底层 WebKit / GTK 补丁版本做强绑定，因此系统更新或 WebKit 安全补丁升级不会导致兼容资源包失效。更换桥接层 ABI 或 `nativeRuntimeVersion` 后必须重新生成目标清单以及原生 JS/QPK 资源包。不存在 QuickJS 回退路径，也不保留旧版通信协议别名。

## 模块执行与所有权

公开的 JSC C API 只能求值脚本，不支持直接执行 ESM 模块图。Rust 会使用 SWC 解析经校验的模块字节，并将 ESM 降级转换为 `System.register`。由包级局部加载器负责处理实时导出（live exports）、循环依赖、异步执行和顶层 `await`。模块定义在全局作用域下编译，仅可访问固定的注册 API，因此资源包代码无法触及加载器内部的模块图状态。在任何模块开始执行前，注册阶段就会关闭。静态和动态 `import` 都只能在显式声明的 `metadata.nativeJsc.imports` 依赖图或原生宿主的固定辅助模块目录中解析。import attributes、文件系统/URL 解析以及原生二进制负载都会被拒绝。SWC 仅用于语法转换，所有应用 JavaScript 均在 JSC 中执行。

每次求值都独占自己的模块图。被保留的命名空间、`GameStep`、续体（continuation）和监听器对象会通过 JSC GC root 维持其上下文存活。资源包释放时会经由现有的宿主注册表与管线生命周期移除这些 root。运行时不存在进程级全局的资源包代码缓存；卸载后重新求值会使用最新传入的 QPK 字节。

每个上下文都显式拥有一个独立的上下文组（context group），被 root 引用的值会同时维持两者的存活。销毁阶段会先清除执行看门狗，释放全局上下文，再通过 JSC 带 VM 锁的 group API 释放上下文组。固定的 Windows 发行版并未对 `JSGlobalContextRelease` 加锁；如果允许它直接销毁最后一个 VM 引用，在析构过程中可能导致 weak-block 堆损坏。因此必须在该调用返回后再释放上下文组引用；不得通过泄漏上下文或禁用并发运行时测试来回避析构问题。

JavaScript 始终运行在常驻引擎工作线程上。JSC 会在 C API 调用返回时排空 Promise 任务队列；该工作线程仅在收到渲染器意图或到达下一个定时器截止时间时唤醒，其余时间处于挂起状态。渲染器状态边界与通信方式保持不变：游戏状态由引擎/store 维护，`@quajs/pipeline` 负责传递投影与意图。

## 运行限制与桥接

`NativeJscSandboxLimits` 包含 `maxModuleBytes`（默认 4 MiB）和 `maxExecutionTimeMs`（默认 1000，允许范围 1–60000）。命名空间的时间预算同样适用于后续的导出函数、`GameStep` 以及监听器调用。定时器驱动循环使用当前活跃命名空间中的最小时间预算。JSC 在内部自行管理堆与栈，其 C API 不提供按上下文划分的硬性堆/栈字节配额；因此本契约不声明进程级内存隔离。

不可变的引擎命令名与桥接函数句柄在每个上下文中只缓存一次。字符串输出直接调用 JSC 的 UTF-8 转换 API，避免每次投影都在 Rust 侧逐字符循环转换。

TS/Rust 通信协议 API 使用 `Jsc` / `jsc` 命名。通过设置 `QUA_NATIVE_JSC_BRIDGE=1` 可启用 JSONL 测试宿主；它接受现有的宿主请求信封，包括 `evaluateJscModule`、JSON 安全导出以及 `GameStep` 续体调用，但不会绕过 QPK 校验，也不提供任意文件系统脚本执行能力。

## 验证

```sh
cargo test --locked --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features javascriptcore
cargo test --locked --manifest-path packages/native/Cargo.toml -p quajs_native_app --features javascriptcore
cargo run --locked --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features javascriptcore --example jsc_performance
```

对比基准测试数据时应使用相同的 Rust 编译 profile 和测试夹具。桥接耗时不能代表整体游戏运行速度或帧率。`pnpm native:e2e` 运行在 Hermes 上，不覆盖该引擎。
