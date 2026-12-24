---
title: "Native：Rust、JSC 与 wgpu"
description: "理解原生运行时、QuaUI 表面、音视频与着色器合成、移动端构建以及当前操作系统验证边界。"
order: 6
---

## 运行时结构

Native 宿主采用 Rust 编写，JavaScript 业务代码运行在 JavaScriptCore（JSC）中，画面则通过 wgpu 渲染。UI 层由独立的 **`packages/quaui`（QuaUI）** Git 子模块提供 TSX/QUI 与 QSS 的布局和绘制能力，引擎则负责管线、覆盖层注册、QPK 资源查找、原生绘制命令转译与剧情状态管理。

```bash
pnpm --dir packages/quaui install --frozen-lockfile
pnpm dev:native
pnpm native:e2e
```

上述仓库命令会自动开启 JavaScriptCore 特性。Native 目标原先使用的 QuickJS 路径已经彻底移除，升级宿主后请重新生成原生 JS、QPK 以及 `target-bundle-manifest.json`。[Godot 目标](/docs/platforms/godot) 与 [Unity 目标](/docs/platforms/unity)使用各自独立的 Hermes 或 QuickJS 宿主，不在这条迁移路径上。

## 桌面与移动平台依赖

| 操作系统 / 目标     | JavaScriptCore 来源                                      | 额外准备与基线                                                      |
| ------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| macOS               | 系统自带 JavaScriptCore framework                        | Rust、Xcode Command Line Tools（deployment target 11.0+）           |
| Linux               | JavaScriptCoreGTK（推荐 4.1）                            | 对应开发头文件包与系统链接器                                        |
| Windows x64 MSVC    | 固定版本的 bun-webkit / otter-jsc-sys                    | MSVC 工具链与固定依赖下载                                           |
| iOS / iOS Simulator | 系统自带 JavaScriptCore framework                        | Xcode 与 iOS 15.4+ SDK；通过 Quack `ios` / `ios-simulator` 平台构建 |
| Android             | 随包预构建 JavaScriptCore 库（`prepare-android-jsc.py`） | Android NDK、API 28+（Vulkan 1.1+）；通过 Quack `android` 平台构建  |

在 macOS 上以 Hardened Runtime 分发时，记得在签名 entitlements 里允许 JSC JIT。另外，`target-bundle-manifest.json` 中的 `nativeRuntime.jscVersion` 会校验宿主的 JSC 启用状态与桥接层 ABI（`javascriptcore-c-api-1`），底层系统 WebKit / GTK 版本仅用于运行时诊断。模块解析、执行预算与沙箱边界见 [JavaScriptCore 运行时](/docs/design/native-jsc-runtime)，完整的桌面与移动端构建细节见 [Native 架构与移动端指南](/docs/reference/native-stack)。

## UI、媒体、着色器与显示特性

- **QuaUI 与排版**：共享界面由 `packages/quaui`（`@quajs/quaui`）驱动，具体细节参考 [Native / Web 渲染一致性检查](/docs/reviews/native-web-render-parity)、[Native UI 创作评审](/docs/reviews/native-ui-authoring)、[Native 文字排版](/docs/design/native-text-layout) 以及 [Native UI 编辑扩展](/docs/reference/native-vscode)。QSS 只支持文档化的受控子集，不支持把任意 Web CSS 属性直接当作 QSS 使用。
- **视频背景与着色器合成**：Native 渲染器已支持 MP4 背景视频播放、完整画面交叉淡化、着色器图层合成，以及通过 `@quajs/plugin-animation` 时间轴驱动的作用域着色器。
- **按需加载验证包**：支持在 `targets.native.build.startupAssets` 中区分首屏必备资源与后续按需加载的已签名原生资源包，缩短冷启动时间。
- **显示、存储与输入**：支持 sRGB/ICC 与 HDR/EDR swapchain、最高 240 Hz 的 Follow Display 刷新节奏、手柄导航、应用私有目录持久化存档（`resolveNativeProductStorage`）以及移动端 wgpu Surface 重建恢复。

桌面游戏可用 `--fullscreen` 启动无边框全屏，或按 F11 切换。Demo 可执行 `pnpm --dir demo dev:native --fullscreen`。帧率上限继续使用玩家的设置。Windows DX12 会在不透明全屏窗口、显示器与渲染适配器匹配、驱动确认已启用游戏 VRR 且交换链允许 tearing 时自动选择 Immediate，其余情况使用 FIFO。macOS 使用当前屏幕的刷新区间，Wayland 跟随合成器。窗口诊断报告给出实际呈现模式、驱动设置与可查询的刷新区间。显示器的实时 Hz 可通过驱动指示器或面板菜单核实。

## Embed 上屏纹理关联与 CSS 动态管线规划

- **纹理注册与插槽解耦绑定（`RealRuntimeEmbedRegistry`）**：Native 将 `<Embed>`（QuaUI `<Embed>` / `embed().id(...)`）作为一等元素编译至专用 `DrawBatchPipeline::Embed` 合成管线（区别于静态 `Image` 解码），并将槽位标识与底层内容/纹理彻底解耦：
  - `register_embed_external_texture(content_key, external: ExternalEmbedTexture)`：零拷贝绑定调用方持有的 `wgpu::Texture`（支持自定义 `TextureView`、`Sampler`、`EmbedAlphaMode::{Premultiplied, Straight, Opaque}`、`flip_y` 与 `[f32; 4]` `uv_transform`）。
  - `register_embed_render_target(content_key, pixel_width, pixel_height, needs_depth_stencil, alpha_mode)` 与 `render_to_embed_target(content_key, |ctx: EmbedSurfaceRenderContext| ...)`：由渲染器托管持久 `Rgba8Unorm`（及可选 `Depth24PlusStencil8`）离屏目标，供 Live2D、Spine、3D 子场景或自定义渲染管线直接绘制，无需 CPU 回读。
  - 同一 `<Embed>` 槽位动态切换上屏内容：通过 `bind_embed_slot(slot_or_id, content_key)`、`unbind_embed_slot(slot_or_id)`、`unregister_embed_content(content_key)`、`backend().embed_slot_binding(slot_or_id)` 或按帧回调 `NativeEmbedRenderProvider`（`render_embed_surfaces` / `prepare_and_render_with_embed_provider`）实时重新关联内容；候选查找顺序为 `embed:slot:{slot_id}` → `embed:slot:{surface_id}` → `embed:src:{src}` → `{resource_id}` → `embed:id:{surface_id}`。未绑定槽位直接跳过 GPU 绘制调用（不分配 1×1 占位纹理），切换同尺寸纹理时直接复用 `stable_device_plan`，无需重建顶点与索引缓冲。
- **与浏览器一致的过渡引擎**：`transition` 由 QuaUI 供自绘宿主共用的过渡引擎驱动，时钟来自渲染器。交互状态变化和新的界面投影都会触发过渡，子节点随父节点移动和缩放，只有过渡进行时窗口才会重绘。多个状态同时成立时，依次取 `:active`、`:focus-visible`、`:focus`、`:hover`。除文本框外，指针聚焦不匹配 `:focus-visible`。
- **共享的焦点规则**：焦点由 QuaUI 供自绘宿主共用的焦点会话管理，覆盖所有覆盖层与剧情选项。`autoFocus`、`modal`、`onFocus` 和 `onBlur` 的行为与 Web 一致，对话框关闭后焦点回到后面的控件，按键事件会送达最内层绑定了 `onKeyDown` 的元素。手柄也会停在文本框、复选框和单选框上。键盘由引擎的输入绑定管理，因此 Tab 键不会移动焦点。
- **滤镜、缩放与背景遵循 CSS 规则**：`filter` 按书写顺序执行；`scale` 会同时缩放节点的文字、媒体和子节点；未设置 `background-size` 的背景图保持原始尺寸并平铺。`rotate` 绕 `transform-origin` 把节点连同背景、边框、阴影、文字和子节点作为一个整体旋转，祖先的裁剪区域保持不动，指针命中与滚轮也以旋转后的画面为准。只画一个矩形的节点直接旋转顶点，其余节点各需 `1` 次离屏合成。旋转节点内的 `backdrop-filter` 会模糊该节点背后的画面，通常多用 `1` 次合成；如果该节点自身还设置了 `opacity`、`filter`、`backdrop-filter` 或 `LayerShader`，则只模糊节点内部的画面。比舞台更大的旋转内容会分块绘制，通常为 `2` 块，每块 `1` 次合成。
- **基于 CSS 的动态渲染管线与后处理规划**：wgpu 后端依据每层与每节点当前生效的 CSS/QSS 样式动态选择着色器与离屏合成策略：
  - **逐绘制着色器特化**：无滤镜、阴影或渐变的元素走直通着色器（`SolidColor`、`TexturedQuad`、`EmbedComposite`、`TextPlaceholder`）；仅当元素当前启用了对应效果时才选择 `GradientFill`、`BoxShadow`、`TexturedQuadFiltered`、`EmbedFiltered` 或 `TextAtlasBlurred`。
  - **离屏后处理裁剪**：当容器或图层不存在 `filter: blur(...)`、多绘制 `opacity < 1`、多绘制 `rotate`、非 `normal` `blend-mode`、`mask`、`backdrop-filter` 或 `LayerShader` 时，`Compositor` 分配 `0` 张离屏中间纹理、`0` 次额外渲染通道。
  - **单次绘制透明度折叠与轻量合成**：单次绘制元素（如 `<Embed style={{ opacity: 0.8 }}>` 及其外层纯透明度包裹）的透明度直接折叠进顶点 Alpha（`0` 次离屏通道）；多绘制且仅含 `opacity < 1` 或 2D 仿射 `transform` 的分组使用轻量 `COMPOSITE_FAST_WGSL`；未激活的 `:hover` / `:focus` / `:active` 状态样式在平时零 GPU 开销，全透明媒体框底色与零模糊零偏移阴影在顶点装配前直接剔除。

## 当前验证边界

- **2026-09-21 迁移验证**：涵盖 macOS 运行时、原生应用启动、动态 QPK 加载、Demo E2E 流程以及 Windows 交叉编译检查，详见 [迁移验证报告](/docs/reviews/native-jsc-migration-2026-09-21)。
- **2026-11-21 移动端就绪度评估**：覆盖模糊管线、图集预算与移动端性能热点优化，详见 [Native 移动端性能评估](/docs/reviews/native-renderer-mobile-performance-2026-11-21)。
- **尚未覆盖项**：上述记录不包含 Windows 实际链接与 JIT、Linux 实机运行，以及 iOS / Android 真机长时间游玩与发布包验收；GPU 离屏读回、编译通过与真实操作系统窗口呈现属于不同的验证层级，发布前仍需在目标设备实测。

## 导出给父应用作为原生库

`quack project build --target native --embedded --all` 可以导出 C ABI 1 的动态库与静态库，并附带独立的 Cocoa 父窗口示例。父应用负责管理 Metal 视图、主事件循环与界面导航，独立的 JSC VM 接收 `open` 和 `cancel` 指令并返回业务结果，`close` / `closed` 则表示资源回收完毕。配置方式、文件锁、哈希锁定、签名及输入边界见 [Native 父应用集成](/docs/guides/exported-module#native-父应用) 与 [Native C ABI 1 SDK](/docs/reference/native-sdk)。该嵌入库入口目前仅支持构建 macOS 本机架构（Editor 自带的私有 compositor 预览不走这里），暂不提供 Windows、Linux、移动端嵌入式 SDK 或 IME 输入法支持。
