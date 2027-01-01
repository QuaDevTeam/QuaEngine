---
title: "Native：Rust、Hermes 与 wgpu"
description: "理解原生运行时、QuaUI 表面、音视频与着色器合成、移动端构建以及当前操作系统验证边界。"
order: 6
---

## 运行时结构

Native 宿主采用 Rust 编写，JavaScript 业务代码以 Hermes 字节码运行，画面则通过 wgpu 渲染。UI 层由独立的 **`packages/quaui`（QuaUI）** Git 子模块提供 TSX/QUI 与 QSS 的布局和绘制能力，引擎则负责管线、覆盖层注册、QPK 资源查找、原生绘制命令转译与剧情状态管理。

```bash
pnpm --dir packages/quaui install --frozen-lockfile
pnpm dev:native
pnpm native:e2e
```

开发窗口、打包应用、[嵌入库](#导出给父应用作为原生库)和已签名的运行时包都使用 Hermes，[Godot](/docs/platforms/godot) 与 [Unity](/docs/platforms/unity) 默认也是如此。升级宿主后请重新生成应用、QPK 以及 `target-bundle-manifest.json`。

每台电脑需要构建一次 Hermes SDK，QuaEngine 更新 Hermes 版本后需要重新构建，大约需要十分钟：

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot
```

开发时，错误信息会指向原始源文件和行号。

## 桌面与移动平台依赖

所有系统都需要 Hermes SDK 和 Rust。构建 SDK 还需要 Python 3、CMake 和 C++ 编译器。

| 操作系统 / 目标 | 额外准备 | Hermes 状态 |
| --- | --- | --- |
| macOS | Xcode Command Line Tools（deployment target 11.0+） | 已在 Demo 与 CI（`quajs_native_runtime`、`quajs_native_app`、`quajs_scene_vm`）中测试 |
| Linux | ALSA、libudev 与窗口系统开发包 | Hermes SDK 构建及 `quajs_native_runtime`、`quajs_native_app`、`quajs_scene_vm` 测试已在 x64 CI（及 arm64）通过；交互式桌面窗口与音频游玩尚待实测 |
| Windows x64 | MSVC 工具链 | Hermes SDK 构建及 `quajs_native_runtime`、`quajs_native_app`、`quajs_scene_vm` 测试已在 CI 通过，且 `native-window` + `native-audio-rodio` 编译通过；交互式桌面窗口与音频游玩尚待实测 |
| iOS / iOS Simulator | Xcode 与 iOS 15.4+ SDK；通过 Quack `ios` / `ios-simulator` 平台构建 | 已在 CI 中编译，Demo 可在模拟器中运行，真机运行尚待实测 |
| Android | Android NDK、API 28+（Vulkan 1.1+）；通过 Quack `android` 平台构建 | 已通过编译校验，真机运行尚待实测 |

`target-bundle-manifest.json` 中的 `nativeRuntime.jsEngineVersion` 记录资源包对应的引擎，宿主会拒绝不匹配的引擎。启动校验、执行限制与运行时包见[原生字节码运行时](/docs/design/native-aot-runtime)。完整的桌面与移动端构建细节见 [Native 架构与移动端指南](/docs/reference/native-stack)。

## UI、媒体、着色器与显示特性

- **QuaUI、排版与页面过渡**：共享界面由 `packages/quaui`（`@quajs/quaui`）驱动，支持混合样式 `<Span>` 片段与行内链接连续排版、吸顶容器（sticky）与表格，以及可逆的 `surface.pageTransition` 页面淡入淡出过渡；具体细节参考 [Native / Web 渲染一致性检查](/docs/reviews/native-web-render-parity)、[Native UI 创作评审](/docs/reviews/native-ui-authoring)、[Native 文字排版](/docs/design/native-text-layout) 以及 [Native UI 编辑扩展](/docs/reference/native-vscode)。QSS 只支持文档化的受控子集，不支持把任意 Web CSS 属性直接当作 QSS 使用。
- **视频、QuaLix 媒体与着色器合成**：Native 渲染器支持 MP4 背景视频播放、QuaLix（`.qlx`）静态与动画纹理媒体、完整画面交叉淡化、着色器图层合成，以及通过 `@quajs/plugin-animation` 时间轴驱动的作用域着色器。
- **空间音频、实时音效与输出设备路由**：桌面端基于 Rodio 混音器支持带房间反射的 3D HRTF 空间定位、实时音效链、语音切换时的无爆音脱离式平滑淡出，以及通过管线 `audio/select-output` 动态切换音频输出设备（宿主通过 `audio/outputs` 上报设备列表、偏好设备与当前生效回退，不改动操作系统设置）。
- **启动呈现与已签名 Runtime QPK 下载**：支持通过 `@quajs/plugin-asset-loading` 的 `nativeStartup`（时间窗口或同步 `strategy` 回调）控制隐藏桌面窗口的首帧揭示时机；支持在 `targets.native.build.startupAssets` 中拆分首屏资源，并在打包应用中通过固定源站 `downloadOrigins` 下载、验签与常驻加载已签名 Runtime QPK。
- **显示、存储与输入**：支持 sRGB/ICC 与 HDR/EDR swapchain、最高 240 Hz 的 Follow Display 刷新节奏、手柄导航、应用私有目录持久化存档（`resolveNativeProductStorage`）以及移动端 wgpu Surface 重建恢复。

桌面游戏可用 `--fullscreen` 启动无边框全屏，或按 F11 切换。Demo 可执行 `pnpm --dir demo dev:native --fullscreen`。帧率上限继续使用玩家的设置。Windows DX12 会在不透明全屏窗口、显示器与渲染适配器匹配、驱动确认已启用游戏 VRR 且交换链允许 tearing 时自动选择 Immediate，其余情况使用 FIFO。macOS 使用当前屏幕的刷新区间，Wayland 跟随合成器。窗口诊断报告给出实际呈现模式、驱动设置与可查询的刷新区间。显示器的实时 Hz 可通过驱动指示器或面板菜单核实。

## QuaUI 共享交互、控件与 CSS 变换规则

Native 与其他自绘宿主共用 QuaUI 的过渡、焦点、指针与控件会话，行为与 Web 保持一致：

- **过渡引擎**：`transition` 以渲染器时钟驱动；交互状态变化与新界面投影均会触发过渡，子节点随父节点平移和缩放，且窗口仅在过渡进行期间重绘。多个状态同时成立时按 `:active`、`:focus-visible`、`:focus`、`:hover` 优先级匹配；除文本框外，指针聚焦不匹配 `:focus-visible`。
- **焦点规则**：焦点会话统一覆盖所有浮层与剧情选项。`autoFocus`、`modal`、`onFocus` 和 `onBlur` 与 Web 一致，对话框关闭后焦点回到下层控件，按键事件送达最内层绑定了 `onKeyDown` 的元素；手柄焦点同样会停在文本框、复选框和单选框上。键盘归引擎输入绑定管理，Tab 键不移动焦点。
- **指针规则**：滚轮、上下文菜单、双击和拖拽可跨越浮层，窗口同步显示节点声明的 `cursor`。滚动区域滚到底后将滚轮交给外层容器；面板、滚动区域和禁用按钮会阻挡下方命中。只有主按键能点击控件或推进剧情，且已被界面消费的按下操作不会推进剧情。
- **表单控件**：拖动滑块时每进一档触发 `onChange`、松手时触发 `onCommit`，并在引擎投影新值前先行更新滑块位置。下拉框最多同时展示 8 个可滚动选项，支持按键操作并在界面更新期间保持展开，重复选择当前项不发送意图；手柄左右键调节滑块或切换下拉项，确认键展开下拉框，取消键收起列表。文本框绘制文本、遮盖密码、淡化占位符，遵守 `type`、`maxLength` 与 `readOnly`，光标固定在文本末尾。
- **滤镜、缩放、旋转与背景**：`filter` 按书写顺序执行；`scale` 同时缩放节点的文字、媒体和子节点；未设置 `background-size` 的背景图保持原始尺寸并平铺。`rotate` 绕 `transform-origin` 将节点连同背景、边框、阴影、文字与子节点整体旋转，祖先裁剪区域保持不动，指针命中与滚轮均以旋转后画面为准。仅绘制单个矩形的节点直接旋转顶点，其余旋转节点各需 `1` 次离屏合成；旋转节点内的 `backdrop-filter` 会模糊节点背后的画面（通常多用 `1` 次合成，若节点自身还带有 `opacity`、`filter`、`backdrop-filter` 或 `LayerShader` 则只模糊节点内部画面）；超出舞台尺寸的旋转内容分块绘制（通常为 `2` 块，每块 `1` 次合成）。

## `<Embed>` 纹理绑定与动态着色器管线

- **纹理注册与插槽解耦绑定（`RealRuntimeEmbedRegistry`）**：Native 将 `<Embed>`（QuaUI `<Embed>` / `embed().id(...)`）作为一等元素编译至专用 `DrawBatchPipeline::Embed` 合成管线（区别于静态 `Image` 解码），并将槽位标识与底层内容/纹理彻底解耦：
  - `register_embed_external_texture(content_key, external: ExternalEmbedTexture)`：零拷贝绑定调用方持有的 `wgpu::Texture`（支持自定义 `TextureView`、`Sampler`、`EmbedAlphaMode::{Premultiplied, Straight, Opaque}`、`flip_y` 与 `[f32; 4]` `uv_transform`）。
  - `register_embed_render_target(content_key, pixel_width, pixel_height, needs_depth_stencil, alpha_mode)` 与 `render_to_embed_target(content_key, |ctx: EmbedSurfaceRenderContext| ...)`：由渲染器托管持久 `Rgba8Unorm`（及可选 `Depth24PlusStencil8`）离屏目标，供 Live2D、Spine、3D 子场景或自定义渲染管线直接绘制，无需 CPU 回读。
  - 同一 `<Embed>` 槽位动态切换上屏内容：通过 `bind_embed_slot(slot_or_id, content_key)`、`unbind_embed_slot(slot_or_id)`、`unregister_embed_content(content_key)`、`backend().embed_slot_binding(slot_or_id)` 或按帧回调 `NativeEmbedRenderProvider`（`render_embed_surfaces` / `prepare_and_render_with_embed_provider`）实时重新关联内容；候选查找顺序为 `embed:slot:{slot_id}` → `embed:slot:{surface_id}` → `embed:src:{src}` → `{resource_id}` → `embed:id:{surface_id}`。未绑定槽位直接跳过 GPU 绘制调用（不分配 1×1 占位纹理），切换同尺寸纹理时直接复用 `stable_device_plan`，无需重建顶点与索引缓冲。
- **基于 CSS 的动态渲染管线与后处理规划**：wgpu 后端依据每层与每节点当前生效的 CSS/QSS 样式动态选择着色器与离屏合成策略：
  - **逐绘制着色器特化**：无滤镜、阴影或渐变的元素走直通着色器（`SolidColor`、`TexturedQuad`、`EmbedComposite`、`TextPlaceholder`）；仅当元素当前启用了对应效果时才选择 `GradientFill`、`BoxShadow`、`TexturedQuadFiltered`、`EmbedFiltered` 或 `TextAtlasBlurred`。
  - **离屏后处理裁剪**：当容器或图层不存在 `filter: blur(...)`、多绘制 `opacity < 1`、多绘制 `rotate`、非 `normal` `blend-mode`、`mask`、`backdrop-filter` 或 `LayerShader` 时，`Compositor` 分配 `0` 张离屏中间纹理、`0` 次额外渲染通道。
  - **单次绘制透明度折叠与轻量合成**：单次绘制元素（如 `<Embed style={{ opacity: 0.8 }}>` 及其外层纯透明度包裹）的透明度直接折叠进顶点 Alpha（`0` 次离屏通道）；多绘制且仅含 `opacity < 1` 或 2D 仿射 `transform` 的分组使用轻量 `COMPOSITE_FAST_WGSL`；未激活的 `:hover` / `:focus` / `:active` 状态样式在平时零 GPU 开销，全透明媒体框底色与零模糊零偏移阴影在顶点装配前直接剔除。

## 当前验证边界

- **Hermes 字节码与多系统 CI 验证**：`native-product-smoke`、`quajs_native_runtime`、`quajs_native_app` 与 `quajs_scene_vm` 测试已在 macOS、Linux x64（及 arm64）和 Windows x64 的 CI 中基于 Hermes 字节码持续运行（含 Windows 上 `native-window` + `native-audio-rodio` 编译检查）。
- **2026-09-21 迁移验证（Hermes 之前的历史里程碑）**：记录了早期 JavaScriptCore 阶段在 macOS 上的运行时、原生应用启动、动态 QPK 加载、Demo E2E 流程以及 Windows 交叉编译检查，详见 [迁移验证报告](/docs/reviews/native-jsc-migration-2026-09-21)。
- **2026-11-21 移动端就绪度评估**：覆盖模糊管线、图集预算与移动端性能热点优化，详见 [Native 移动端性能评估](/docs/reviews/native-renderer-mobile-performance-2026-11-21)。
- **尚未覆盖项**：Linux 与 Windows 桌面窗口及物理音频的交互式实机游玩，以及 iOS / Android 真机长时间游玩与发布包验收；无头 CI 测试、GPU 离屏读回、编译通过与真实操作系统窗口呈现属于不同的验证层级，发布前仍需在目标设备实测。

## 导出给父应用作为原生库

`quack project build --target native --embedded --all` 可以导出 C ABI 1 的动态库与静态库，并附带独立的 Cocoa 父窗口示例。父应用负责管理 Metal 视图、主事件循环与界面导航，独立的 Hermes VM 接收 `open` 和 `cancel` 指令并返回业务结果，`close` / `closed` 则表示资源回收完毕。配置方式、文件锁、哈希锁定、签名及输入边界见 [Native 父应用集成](/docs/guides/exported-module#native-父应用) 与 [Native C ABI 1 SDK](/docs/reference/native-sdk)。该嵌入库入口目前仅支持构建 macOS 本机架构（Editor 自带的私有 compositor 预览不走这里），暂不提供 Windows、Linux、移动端嵌入式 SDK 或 IME 输入法支持。
