# Qua Native 库 SDK

在 macOS 上运行 `quack project build --target native --embedded --all` 构建。需配置 `targets.native.build.embeddedEntry`（`bootstrap(services)` 工厂函数）、`cargoManifest`（QuaEngine Native Cargo 工作区）及常规模块图标元数据。请先构建公开 TypeScript 包；业务项目需要来自同一源码/版本集的 `@quajs/assets-native`、`@quajs/store-native`、`@quajs/engine-native` 和 `@quajs/plugin-embedded`。`embeddedViteConfig` 可提供 QuaScript/QSS 编译插件，与独立应用的 `viteConfig` 分开配置。

构建产物包含 `lib/libquajs_native.dylib`、`lib/libquajs_native.a`、`include/qua_native.h`、打包后的原生入口、静态 QPK 资源包、兼容性元数据、目标清单、示例代码以及 `module.json` 哈希校验信息，不包含宿主启动应用。二进制文件与当前 macOS 架构一致；部署目标设为 macOS 11.0（并不代表已在 11.0 上做过运行时验证）。该导出器不提供 Windows、Linux、iOS、Android 及通用（universal）二进制产物。

使用 CMake 的宿主应用可引入 `qua-native.cmake` 并链接 `QuaNative::Dynamic` 或 `QuaNative::Static`；执行 `cmake -S examples -B build && cmake --build build` 可编译独立调用示例。runpath、Frameworks 嵌入及代码签名由宿主应用自行负责。

SDK 为每个不透明整数句柄分配一个隔离的 Hermes 虚拟机，并在校验哈希后运行模块的字节码（`runtime.hbc`）。宿主应用持有自己的事件循环、导航、焦点与视图。在打开会话前，需绑定一次强引用持有（retained）的 `CAMetalLayer`，并设置 `framebufferOnly=NO`、物理像素 `drawableSize` 及对应的 backing scale；宿主必须保证该图层在 close、destroy 或 abort 完成前始终存活。所有渲染表面相关调用均须在主线程执行。SDK 不创建隐藏窗口，不依赖私有合成器 SPI、Electron/dev CDP，也不暴露进程退出 API。

1. 宿主中只链接单一版本的 SDK，避免加载同名（install name 冲突）的动态库。采用动态链接时，将 dylib 嵌入宿主的 Frameworks 目录、配置好 runpath，并随最终应用一并签名。导出产物自带的 ad-hoc 签名仅作本地构建签名之用。分发前请核查宿主沙盒的文件访问权限。Hermes 不需要 JIT entitlement。如果宿主已经链接了 Hermes（例如 React Native 应用），必须使用动态库，否则静态库会重复定义同名符号。
2. 在宿主构建期或其他可信发布通道中固定（pin）`module.json` 的 SHA-256。`qua_native_create` 在执行任何 JavaScript 之前都会核对该固定哈希及清单中的每个文件。直接从同一个不可信的可写模块目录读取期望哈希并不能建立信任。宿主的签名与更新策略也应覆盖实际链接的 SDK 二进制文件。
3. 传入明确的可写 `storageDirectory`，然后使用 qua-embedded v1 JSON 调用 `qua_native_open`。为产品/账号指定稳定的命名空间以及唯一的会话 ID。存储层基于模块 ID 与命名空间的哈希划分路径，采用原子文件替换与独占命名空间锁。被 `await` 的保存失败会在返回成功结果前传递到业务持久化钩子。该机制仅提供本地存储，不包含加密或跨记录数据库事务。
4. 由宿主定时器驱动 `qua_native_tick`，并持续读取 `qua_native_poll` 直至清空。当输出缓冲区为空或容量不足时，`poll` 会返回所需字节数且不消费事件；缓冲区写入精确的 UTF-8 字节，不附带 NUL 终止符。SDK 不会向宿主发起任何回调。
5. 收到 `completed` 结果后请先校验再发放幂等的宿主奖励。页面跳转时先调用 close，继续驱动 tick/poll 直至收到 `closed` 事件，随后再 destroy 并移除视图；重新打开时需创建新句柄。业务结果与资源释放彼此独立，`closed` 事件会在 GPU 与媒体资源清理完成后才发出。

针对同一句柄的所有调用均须在其创建线程上执行。跨线程调用、重复打开、使用失效句柄以及同一命名空间下的并发重叠操作都会失败。并发运行多个虚拟机时必须使用不同的命名空间。`destroy` 会拒绝销毁仍在运行中的会话。如果关闭流程卡住，宿主可按自定义超时调用 `qua_native_abort`：该操作属于强制驱逐，不保证产出业务结果或完成最后一次保存。进程异常崩溃后可能残留 `session.lock`（含 PID/会话诊断信息）或 `records.pending`，仅在确认持有进程已不存在后才可清理恢复，切勿自动抢占存活中的命名空间锁。

指针坐标为以左上角为原点的视图局部逻辑点（points）；调整尺寸使用物理像素与 backing scale。ABI 1 接受指针、滚轮、主触控、键盘、文本、标准手柄按钮、推进（advance）和焦点事件。非主按键点击需传入指针的 `button` 字段：右键用于打开上下文菜单，只有主按键会推进剧情。请及时转发触摸取消、手柄断开及视图失焦事件，确保被中断的手势和长按动作能够正确结束。输入 JSON 结构详见 `include/qua_native.h`。快捷键映射与输入法（IME）组词需由宿主自行处理。Cocoa 示例仅在剧情视图处于 first responder 状态时才转发 Space/Return 按键。隐藏视图并不等同于完整暂停引擎或音频；后台挂起、宿主音频混音/中断与销毁策略均需在宿主侧明确定义。

在模块根目录编译并运行独立的 Cocoa 宿主示例（命令亦记录在源码中）：

```sh
clang -fobjc-arc examples/macos-parent.m -Iinclude -Llib -lquajs_native \
  -framework Cocoa -framework QuartzCore -Wl,-rpath,@executable_path/lib -o parent
./parent /absolute/path/to/module PINNED_MODULE_JSON_SHA256 /absolute/writable/storage '{"quest":42}'
```

`examples/protocol.c` 是面向 CI 的独立链接无头调用端，用于测试真实业务结果、跨进程存储、账号隔离、取消流程、推进输入、缓冲区处理及句柄归属检查，但不验证 GPU 呈现。`macos-parent.m` 则覆盖真实的宿主 Metal 视图、窗口缩放与完整生命周期。SDK 编译、无头测试、可见窗口检查、媒体试听、Hardened Runtime/签名以及真机/平台验收分属不同维度的验证证据。

叙事状态仍归引擎所有，内部通知与用户意图均通过管线流转。原生渲染复用既有的投影、纹理/字体/媒体生命周期与 GPU 路径。此处仅支持经校验的构建期 QPK 资源包，不暴露宿主任意代码求值、动态模块加载或松散资源推送接口。替换完整模块前须先关闭旧会话；更新原生库需重新构建或重启宿主应用，不支持热替换。
