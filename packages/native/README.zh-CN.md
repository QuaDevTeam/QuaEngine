# Native 包目录

本目录包含 Hermes/wgpu 原生目标、引擎侧 UI 编写工具以及原生宿主适配器。各包内部在 `src` 目录下按职责划分实现文件。调用方应通过包的公开导出使用，不要直接引用内部源码路径。

| 包名              | 源码组织                                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts`       | `host/` 定义宿主能力与通信协议；`target/` 负责选择并隔离目标核心；`target-bundle/` 校验产物清单；`compatibility/` 检查渲染器要求；`package-guard/` 拒绝不安全的运行时包内容。             |
| `engine-native`   | `bootstrap/` 校验启动清单并安装适配器（含面向已签名 Runtime QPK 的 `resident` 常驻运行时适配器）；`runtime/` 检查兼容性、验签并通过常驻 Hermes 字节码求值加载受限模块；`bridge/` 转发管线与渲染器消息；`renderer/` 负责帧序列化、转发用户意图以及处理预加载/存档预览投影。 |
| `assets-native`   | `storage/` 负责缓存记录、路径、索引持久化、固定源站 `downloadOrigins` 资源包拉取以及宿主/常驻存储适配器；根入口用于创建 QuaAssets 适配器。                                                                                              |
| `store-native`    | `storage/` 负责原生持久化后端、存储键与记录序列化；根入口导出公开 API。                                                                                                                   |
| `sdk`             | `prepare-hermes-aot.py` 工具链构建脚本，以及 macOS C ABI 1 头文件（`include/qua_native.h`）、CMake 配置与独立 C/Cocoa 宿主示例。                                                          |
| `language-server` | `language/` 适配编译器的文档操作；`project/` 索引文档、资源与引用；`lsp/` 负责协议转换、代码操作、会话设置与会话协调；`shared/` 包含源码区间转换；`server.ts` 为进程入口。                |
| `vscode`          | 单一扩展入口，以及语言配置、代码片段、语法高亮定义与扩展打包配置。                                                                                                                        |
| `vite-plugin`     | 单一插件入口，用于构建期原生 UI 编译。                                                                                                                                                    |
| `benchmarks`      | `authoring/` 包含确定性测试样本与基准测试定义；`measurement/` 包含计时、内存采样与阈值检查；`bench-smoke.ts` 为 CLI 入口。                                                                |
| `product-smoke`   | 基于编译后的 QuaScript、QPK 资源包与真实 Rust 桥接的集成测试。                                                                                                                        |

Rust 工作区（`crates/`）包含 6 个领域 crate（其中 `quajs_audio_effects` 与 `quajs_audio_hrtf` 已独立发布至 crates.io，可脱离引擎宿主直接处理 PCM 缓冲区）：

- `quajs_hermes`：围绕 Hermes 虚拟机的 Rust FFI 绑定与字节码执行封装。
- [`quajs_audio_effects`](https://crates.io/crates/quajs_audio_effects)：供 Native、Web worklet、Godot 与 Unity 复用的实时零分配 DSP 音效处理链。
- [`quajs_audio_hrtf`](https://crates.io/crates/quajs_audio_hrtf)：结构化 3D HRTF 双耳空间定位与房间反射/混响处理器。
- `quajs_native_runtime`：`host/` 负责宿主 API、固定源站 `downloadOrigins` 资源包下载与元数据；`js/` 负责脚本桥接契约、请求校验、已签名 Runtime QPK 常驻字节码求值与命名空间注册表；`hermes/` 负责运行字节码。
- `quajs_wgpu_renderer`：包含投影、布局、渲染图、输入、资源与媒体模块（含 QuaLix `.qlx` 静态与动画媒体解码），GPU 执行位于 `renderer/backend/wgpu/`。
- `quajs_native_app`：包含启动与目标清单、产品/窗口协调器、媒体后端（集成 HRTF 与房间反射、实时音效及语音切换无爆音平滑淡出的 Rodio 混音器）与同步机制，以及独立的渲染器/窗口冒烟测试模块。现有子目录存放各模块的辅助代码与测试。

以单一入口为主的小型包应保持扁平目录结构；仅当多个模块共担同一职责时才划分子目录，不要为单个文件单独建目录。TypeScript 测试统一放在各包的 `test/` 目录下，Rust 测试则沿用模块就近布局；共享的帧解析结果测试样本位于 `test-fixtures/renderer/`。

[QuaUI 子模块](../quaui) 负责 TSX、QSS 子集与逻辑布局、DOM 及场景节点绘制，以及 Rust UI 界面（surface）类型。游戏代码应导入 `@quajs/quaui/runtime`，构建期 Sass 与编写工具使用 `@quajs/quaui/compiler`。原生包兼容性辅助工具由 `@quajs/native-contracts/ui` 提供。wgpu 宿主通过路径依赖消费 `quaui`，并将解析后的 UI 界面转换为绘制命令。引擎、store 与插件保留游戏状态权威，渲染器意图继续通过管线传递。

## 桌面窗口首帧、页面过渡与音频设备路由

Hermes 桌面独立窗口在启动时保持隐藏，由虚拟机与 GPU 在后台准备首帧，待业务画面或错误页就绪后再显示。可通过 `new AssetLoadingPlugin({ nativeStartup: { revealAfterMs: 400, minVisibleMs: 450, handoffGraceMs: 450 } })` 调整默认时序：首个完整加载帧触发 `revealAfterMs` 显示延迟，GPU 上传完成触发 `handoffGraceMs` 交接宽限期，而 `minVisibleMs` 最短停留时间仅在加载页实际显示后才生效。编辑器预览与移动端由各自宿主自行控制显示时机。

将 `nativeStartup` 设为 `'skip'` 可一直等待至业务画面或错误页就绪；也可传入同步回调 `nativeStartup.strategy`，返回 `'show'`、`'skip'` 或 `{ waitMs: 100 }`（100 ms 后重新检查）。请通过 `emitNativeRendererIntentToPipeline` 转发 `asset-loading/startup-check` 与 `asset-loading/renderer-progress`。最短停留时间结束后，插件会向 `prepareRenderer` 回调传入 `presented`，未展示加载页的冷启动可据此跳过退场动画；详见[资源加载插件指南](../../docs/content/docs/plugins/asset-loading.md)。

Web 与 Native 的 QUI 浮层可将 `surface.pageTransition` 设为 `{ key, durationMs }`：`key` 不变时原地更新内容，`key` 变化时让不可交互的旧页面平滑淡出（持久共享背景应放在独立 surface 上）。当面板遮挡当前对白时，请在投影中保留原文本与 `revision` 并将 `visible` 设为 `false`——Native 会暂停打字机揭示，待面板关闭后从原位置继续；进入下一句对白时即使文本相同也应递增 `revision`。

桌面端启用 Rodio 时，可通过管线发送 `audio/select-output`（值为 `'system'` 或不透明设备 ID）动态切换输出设备。宿主通过 `audio/outputs` 上报 `{ devices: [{ id, label }], preferred, defaultId, activeId }`（后两项可能为 `null`）；建议持久化保存玩家的 `preferred` 偏好，并在界面上单独展示当前实际生效的回退设备。游戏音轨与 MP4 视频共用同一混音器，切换设备时保留播放进度，无可用输出设备时仍正常推进时钟，且不会改动操作系统的全局音频设置。

## 窗口色彩与刷新率

启动桌面端游戏时可传入 `--fullscreen`，或按 F11 切换无边框全屏。Demo 可通过 `pnpm --dir demo dev:native --fullscreen` 启动。窗口移动或切换显示模式时，宿主会保持已选的帧率上限。在不透明 DX12 表面上，若渲染适配器连接的输出已启用 FreeSync 或 G-SYNC，可使用带 DXGI tearing 支持的 Immediate 呈现模式；未确认的输出则使用 FIFO。macOS 下帧率调度器会从 AppKit 读取当前刷新率范围；Wayland 下窗口会在呈现前向合成器请求反馈。窗口报告包含 `borderlessFullscreen`、`variableRefreshEnabled`、`refreshRangeMillihertz` 和 `presentMode`：前三项反映操作系统窗口与输出状态，面板实际扫描输出需借助驱动指示或带实时刷新率遥测的显示器确认。

原生场景美术资源与 CSS 颜色共享 sRGB 工作色彩空间。PNG、JPEG 与 WebP 加载器会在预乘与生成 mipmap 前转换受支持的内置 RGB 和灰度 ICC 配置文件；未标记的像素默认按 sRGB 处理。GPU 帧捕获与存档预览会导出带 sRGB 标记的非预乘（straight-alpha）PNG，即使窗口经由 HDR 交换链呈现也是如此。工作帧采用 8 位 SDR，因此广色域颜色会被映射到 sRGB，专门制作的 HDR 高光内容暂不在当前资源管线支持范围内。

独立窗口会探测当前所在显示器。在 macOS 上读取屏幕配置文件与 EDR 裕度（headroom），并为 Metal 图层标注输出色彩空间；在 Windows 上查询当前 DXGI 输出与桌面 SDR 白电平。符合条件的显示器与图形后端可通过 FP16 交换链以扩展线性 sRGB（extended linear sRGB）呈现场景。最终通道会解码场景的 sRGB 传输函数，并将白色映射到系统的 SDR 参考电平。未知显示器能力（包括 Linux 以及缺少屏幕信息的嵌入式图层）统一使用 SDR。窗口冒烟诊断会分别上报显示器能力与协商后的输出模式。

玩家的 **Follow Display**（跟随显示器）设置会跟踪当前显示器刷新率，最高至 240 Hz；当无法获取显示器刷新率时回退为 60 FPS。指定具体数值则会限制输出节拍。原生调度器以毫赫兹（millihertz）处理非整数刷新率模式，并将有效目标帧率与实测帧吞吐分开上报。

### 窗口输入

主点按会激活命中的 UI 元素或推进舞台剧情。拖拽可滚动列表或调节滑块数值。触摸取消、失去焦点或应用挂起会丢弃当前手势，但滑块会保留已到达的数值。鼠标与触摸使用相互独立的指针标识。

方向键（D-pad）用于在可见操作与选项间移动焦点。A/Cross 激活当前焦点项、确认首个可见弹窗操作，或在游玩时推进对话；B/Circle 取消；Start 呼出菜单。左右方向调整已聚焦的范围控件或选择器。A/Cross 切换已聚焦的开关，或展开已聚焦的选择器；列表展开后由方向键、A/Cross 和 B/Circle 操作。按住右肩键和右扳机分别对应快进与跳过。Apple 窗口使用 GameController 扩展手柄接口；Windows 与 Linux 使用 gilrs（Linux 构建需安装 libudev 开发包）。Android 上 `NativeActivity` 在 winit 回调中读取 NDK 输入源、方向键 HAT 轴与右扳机/GAS 轴。同时上报按键和轴事件的手柄会被合并为单次逻辑按下与抬起。常规键盘与触摸屏事件保持其 winit 绑定。嵌入式 C SDK 接受宿主转发的标准按钮索引与主触控事件，详见 [SDK 输入契约](sdk/include/qua_native.h)。

## Embed 纹理绑定与 CSS 管线规划

`quajs_wgpu_renderer` 将 `<Embed>` 插槽（`DrawCommandKind::Embed`、`DrawBatchPipeline::Embed`）作为一等合成图元处理，与静态 `Image` 解码分离，使任意屏幕内纹理都能在交换链呈现前直接参与 QuaUI 的布局、裁剪、圆角边框、阴影、透明度以及 `LayerShader` 栈合成：

- **解耦的插槽-纹理关联（`RealRuntimeEmbedRegistry`）**：宿主可通过 `register_embed_external_texture(content_key, ExternalEmbedTexture)`（支持 `EmbedAlphaMode::{Premultiplied, Straight, Opaque}`、`flip_y`、`[f32; 4]` `uv_transform`）注册外部 GPU 纹理，或通过 `register_embed_render_target` / `render_to_embed_target` 注册由渲染器管理的离屏目标，并经由 `bind_embed_slot(slot_or_id, content_key)`、`unbind_embed_slot`、`unregister_embed_content` 或逐帧 `NativeEmbedRenderProvider` 在任意 `<Embed>` 插槽上绑定或切换。未绑定的插槽不会产生任何绘制调用，也不会创建占位纹理；切换同尺寸已绑定纹理时会复用 `stable_device_plan`。
- **CSS 驱动的动态管线与后处理规划**：每个图层与绘制调用默认选用轻量的直通着色器（`SolidColor`、`TexturedQuad`、`EmbedComposite`、`TextPlaceholder`），仅在生效的 CSS 属性需要时才升级为专用着色器（`GradientFill`、`BoxShadow`、`TexturedQuadFiltered`、`EmbedFiltered`、`TextAtlasBlurred`）。当生效 CSS 未涉及模糊、多绘制透明度、非普通混合模式、遮罩、backdrop-filter 与 `LayerShader` 时，`Compositor` 不会分配任何中间纹理与通道；单次绘制的透明度会折叠进顶点 alpha，仅含透明度/变换的多绘制分组则会选用快速分组合成着色器。

## 构建移动端独立游戏

在 `targets.native.platforms` 中启用 `ios` 和/或 `android`，并包含 `release` 构建配置。Demo 的 `qua.project.yaml` 提供了原生应用入口、Quack 工作区、图标、Bundle ID 与 Cargo features 配置。请在游戏目录下执行以下命令：

| 命令                                                                     | 输出产物                                           |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| `pnpm exec quack project build --target native --platform ios-simulator` | 对应当前 Mac 架构的模拟器 `.app`                   |
| `pnpm exec quack project build --target native --platform ios`           | 真机 arm64 `.xcarchive`，可选导出已签名 `Game.ipa` |
| `pnpm exec quack project build --target native --platform android`       | arm64-v8a APK，可选签名                            |

iOS 最低部署目标为 15.4。Apple 平台构建需要安装 Xcode 的 macOS 环境及对应的 Rust target（`aarch64-apple-ios`、`aarch64-apple-ios-sim` 或 `x86_64-apple-ios`）。可通过 `xcrun simctl install booted <path-to-app>` 将模拟器包安装到已启动的模拟器。

若需导出可安装的开发版或 Ad-Hoc IPA，将 `QUA_IOS_SIGNING_IDENTITY` 设为本地签名证书的 SHA-1 指纹，并将 `QUA_IOS_PROVISIONING_PROFILE` 设为 Xcode 已安装的对应设备描述文件。执行同一条 `--platform ios` 构建命令即可校验描述文件、对归档签名并在本地导出 `Game.ipa`。真机安装要求描述文件包含该设备；未提供上述环境变量时，构建会生成未签名归档。另见 [Quack 生产构建指南](../build/quack/docs/production-build.md)。

Android 构建支持 macOS 或 Linux 构建宿主机，要求 JDK 17+、Rust target `aarch64-linux-android`、SDK Platform 35、Build Tools 35.0.0 以及 NDK 28.2.13676358。先设置 `ANDROID_HOME` 和 `JAVA_HOME`，再为宿主机和 Android 构建 [Hermes SDK](../../docs/design/native-aot-runtime.zh-CN.md#工具链)。目标设备需运行 Android 9（API 28）及以上并支持 Vulkan 1.1。
如需生成可安装的签名 APK，构建前请设置 `QUA_ANDROID_KEYSTORE`、`QUA_ANDROID_KEY_ALIAS` 和 `QUA_ANDROID_STORE_PASSWORD`；若密钥使用独立密码，还需设置 `QUA_ANDROID_KEY_PASSWORD`。产物会按平台归档至配置的原生输出目录。iOS 与 Android 均通过原生解析器加载项目的 QPK 资源包，并使用 wgpu 渲染共享 QUI。单独导出的嵌入式 C SDK 仅面向 macOS。

签名后的独立游戏会将存档槽与设置保存在应用私有数据目录中。槽位数据与索引会一并提交，在进程终止后依然保留。在 Android 上数据位于 `NativeActivity` 的内部文件目录；在 iOS 上位于沙盒的 `Application Support` 目录。
