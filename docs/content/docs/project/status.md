---
title: "项目当前进展"
description: "截至 2026 年 12 月 30 日的仓库能力快照，涵盖五大目标平台、QuaUI/QuaAudio/QuaLix 生态、Live2D/Spine、CLI 发布管线与实测边界。"
order: 1
---

## 升级到 QuaEngine 0.3.0

将引擎、Quack、渲染器和插件一起升级到 `0.3.0`。QuaUI、QuaAudio 和 QuaLix 的 npm 版本为 `0.2.0`。[QuaUI #1](https://github.com/QuaDevTeam/QuaUI/issues/1) 涉及滑块步长极小或最小值含小数的情况。TypeScript 和 Rust 控件现在都能保留这些数值。

- Native 使用 Hermes 字节码。从 JavaScriptCore 迁移后，请用配套 SDK 重新构建应用及包含可执行模块的运行时 QPK。
- Godot 和 Unity 默认使用 Hermes。需要直接运行源码时，可将 `build.jsEngine` 设置为 `quickjs`，无需安装 Hermes SDK。两个宿主的 npm 包都提供了生成工程所需的 Rust 源码和依赖锁文件。
- 使用 `@quajs/plugin-audio` 配置房间声学和实时音效。Web 端处理需要安全上下文，并开启 `webSecurity.csp.allowWebAssembly`。
- 当前 QuaLix 解码器使用 QLX v9，请用原始素材重新编码旧版视频。

### Rust 包

界面开发使用 [quaui](https://crates.io/crates/quaui)，可按需添加 [quaui-desktop](https://crates.io/crates/quaui-desktop)、[quaui-display](https://crates.io/crates/quaui-display) 和 [quaui-vector](https://crates.io/crates/quaui-vector)。音视频库包括 [quaaudio](https://crates.io/crates/quaaudio)、[qualix](https://crates.io/crates/qualix)、[quajs_audio_effects](https://crates.io/crates/quajs_audio_effects) 和 [quajs_audio_hrtf](https://crates.io/crates/quajs_audio_hrtf)。执行 `cargo install quaaudio --locked` 安装音频工具，执行 `cargo install qualix-cli --locked` 安装[视频工具](https://crates.io/crates/qualix-cli)。

## 已有实现

| 领域              | 当前能力                                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 叙事与状态        | 场景、可恢复场景栈（`@PushScene` / `@PopScene` / `@GotoScene`）、对白、选择、角色、检查点、存读档、故事图与章节选择                                                                |
| Web               | 共用 DOM/WebAudio 运行时、逻辑舞台适配，以及 Vue、React、Svelte 适配器                                                                                                             |
| Cocos             | 生成独立 Creator 3.8.8 工作区、共享 QuaUI（QUI/TSX）、动态角色投影与 QuaLix 解码、Web/macOS 构建、持久化与媒体投影；通用 Host 对不支持的能力自动回退或告警并忽略                   |
| Godot             | Godot 4.7.x 独立项目、GDExtension（Hermes）、共享场景投影、QuaUI、动态节点与 QuaLix 播放、持久化；仅支持构建时静态 QPK                                                               |
| Unity（初始适配） | Unity 6.3 LTS（6000.3.28f1）工程与 UPM 嵌入包、Hermes VM、共享场景投影、动态节点绑定与 QuaLix 帧解码；待真实 Editor 与 Player 验收                                                |
| Native            | Rust + Hermes + wgpu + 独立 QuaUI 子模块，支持 MP4/QuaLix 背景视频、着色器图层合成、按需加载验证包、HDR/240 Hz 显示与 iOS/Android 移动构建                                 |
| 共享生态组件      | **QuaUI**（TSX/QUI 与 QSS 跨平台界面）、**QuaAudio**（`.qaa`/`.qaab` 频谱无损与空间 VBR 音频编解码及固实音库）、**QuaLix**（`.qlx` 无损 RGBA / VBR / CBR / HDR10 游戏视频）        |
| 嵌入模块导出      | `--embedded` 统一导出 Web、Godot、Creator、Unity 及 macOS Native C ABI 1 剧情子模块与业务协议                                                                                      |
| 功能插件          | 背景、音频、动画（含作用域着色器与动态模型轨道）、Sprite/UI skin、Live2D、Spine、字体、回看、图库、成就、物品、设置、启动加载编排与嵌入会话                                        |
| 动态内容          | Runtime QPK 并列挂载、签名与哈希校验、脚本与插件激活、故事图增量、幂等迁移与受保护卸载（视宿主能力开放）                                                                           |
| 创作工具链        | QuaScript 编译与 HMR、Quack 多目标打包、Vite 集成、`create-qua-game` 脚手架（已通过端到端构建与预览验证）、项目诊断、语言服务与 Native UI VS Code 扩展                             |
| 独立编辑器        | Electron + Lit/SCSS 工作台、Monaco、停靠面板、启动流程预演、可视化场景导航、角色/动画与 Live2D/Spine 检查预览、Git、生产打包、插件市场、Web/Native 预览、Inspector 与性能/存储检查 |
| AI 写作辅助       | 编辑器内置 Novel Writer，支持项目上下文联动、分阶段审核与受保护的剧本草稿回写                                                                                                      |
| 文档站            | 基于 **svedocs 0.5.0** 与 SvelteKit 3 构建，提供中英文双语手册、页面过渡、架构总览图、API Reference、包参考、按语言搜索、机器可读文本与分享卡片                                              |

## 2026-12-07 近期里程碑

- **QuaUI / QuaAudio / QuaLix 生态整合**：除 `packages/quaui`（`@quajs/quaui`）外，已集成独立音频编解码与固实音库子模块 **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)**（`packages/quaaudio`）以及游戏视频编解码与多引擎运行时 **[QuaLix](https://qualix.quaengine.com/)**（`packages/qualix`），通过 Quack 默认管线接入 Web、Cocos、Godot、Unity 与 Native。
- **Live2D / Spine 动态模型与全目标联调**：新增 `@quajs/plugin-live2d` 与 `@quajs/plugin-spine`，打通 `@quajs/renderer-scene` 的角色/覆盖层嵌入事件路由，在 Cocos、Godot 与 Unity 中完成动态节点绑定和 QuaLix 帧解码，并在编辑器中支持 Live2D/Spine 资源检查预览与动画编辑器的动态模型轨道。
- **公共 npm 首发**。QuaEngine、QuaUI、QuaAudio 和 QuaLix 共上线 61 个版本，其中 `@quajs/store` 更新至 `0.2.0`。已用公开版 CLI 和 SDK 验证两个模板的安装和构建，并在 Vue 模板的生产预览中验证了 QPK 加载、对白和设置面板。[create-qua-game](https://www.npmjs.com/package/create-qua-game) · [QuaJS npm 组织](https://www.npmjs.com/org/quajs)
- **文档站升级至 svedocs 0.5.0**：启用客户端页面过渡（`pageTransition`），适配 `SearchPopup`、单层滚动表格与侧边栏渐隐遮罩，并通过四套浏览器冒烟测试。

## 2026-11-30 里程碑

- **独立 QuaUI 子模块**：`packages/quaui`（`@quajs/quaui`）已独立为 Git 子模块并随编辑器 SDK 归档打包，承载 TSX/QUI 与 QSS 的共享布局与绘制；Engine 侧继续持有管线、覆盖层注册、QPK 资源解析与剧情状态。
- **Native 移动端、媒体与显示升级**：新增 iOS（15.4+）与 Android（API 28+ / Vulkan 1.1）独立构建路径、应用私有目录持久化存档与 wgpu Surface 恢复；支持 MP4 背景视频、完整画面交叉淡化、着色器图层合成、动画时间轴作用域着色器、`startupAssets` 按需加载验证包、HDR/EDR 与 Follow Display（最高 240 Hz）以及手柄导航，并完成了移动端模糊与图集性能评估（见 [2026-11-21 性能评审](/docs/reviews/native-renderer-mobile-performance-2026-11-21)）。
- **启动编排与编辑器预演**：`@quajs/plugin-asset-loading`（`defineBootstrap`）与 QuaScript 可恢复场景导航（`@PushScene` / `@PopScene` / `@GotoScene`）已接入 Demo 可选开场影片（`VITE_QUA_OPENING=1`）和循环视频标题画面；Editor 支持「预演启动流程」、故事大纲「启动与场景」索引，以及在语句属性中可视化编辑场景切换与视频背景。
- **文档与 API Reference**：文档站已升级至 **svedocs 0.4.0** 与 SvelteKit 3，新增覆盖各包的 [API Reference](/docs/reference/api)，并将手册、参考页与设计文档补齐为中英文双语。

## 嵌入模块与 Unity 初始适配（2026-11-14）

可以通过 `quack project build --target <target> --embedded --all` 导出面向父工程的剧情子模块，配合 `@quajs/plugin-embedded` 接收外部参数、等待存档落盘并返回完成、取消或错误终态：

- Web（`qua-embedded` v1 + iframe SDK）、Godot（`module.tscn` + `open_story()`）与 Creator（`start()` + 作用域输入）均已在对应宿主跑通模块会话流程。
- Native 目标支持在 macOS 导出 C ABI 1 动态库和静态库，由父应用提供 `CAMetalLayer` 并驱动 `tick`/`poll`。
- Unity 提供 6.3 LTS 桌面初始适配与本地 UPM 包（`com.quajs.unity-host`），共享 `@quajs/renderer-scene` 和 `@quajs/scene-runtime`；但目前构建环境尚未接入真实 Unity Editor，C# 编译、Play Mode、Player 及 IL2CPP 仍有待实测。详细兼容性声明见 [宿主版本与兼容性](/docs/platforms/compatibility) 与 [模块导出指南](/docs/guides/exported-module)。

## Godot 接入

Quack 可以从同一份 Demo 源码直接生成独立的 Godot 4.7 项目。剧情 JS 在 Rust GDExtension 内以 Hermes 字节码执行，Godot 节点通过共享 scene renderer 绘制 QuaUI（QUI/TSX、QSS）、角色、对白、选择与媒体，运行时不依赖 Node 服务、WebView 或源码目录。配置和启动方式见 [Godot 独立项目](/docs/platforms/godot)。

目前 macOS 已作为首批平台完成实测；Windows 与 Linux 的原生构建路径已经就绪，但还需要在对应系统上实际验证。仓库里的媒体夹具和独立打包测试能验证基础解码和篡改拒绝，不过不能代替全剧情流程测试和主观听音。Godot 目前仅支持构建时静态 QPK，且参数化音频 EQ、非 `normal` 混合与图片阴影和 Web 端仍有差异，详见 [Godot Host 参考](/docs/reference/godot-host)。

## Native 运行时变化

Native 开发、打包应用、嵌入库、已签名的运行时包、Godot 与 Unity 都运行在同一个固定版本的 Hermes 上。macOS 实测覆盖 Demo 的开发窗口与打包应用、嵌入库、Godot，以及签名包的加载、升级和移除，详见[原生字节码运行时](/docs/design/native-aot-runtime)。

报告里的桥接基准数据只反映固定测试负载下的调用开销，不能直接推算实际游戏的帧率；Windows 交叉编译检查也不能替代真实的 Windows 可执行文件运行，移动端 iOS/Android 发布包同样需要真机实测。

## Cocos 更新（2026-10-12）

Quack 直接基于公开包的构建产物生成独立的 Creator 3.8.8 工作区，目前已经在本机完成了 Creator Web 预览与 macOS 应用运行验证。媒体夹具覆盖了音频增益、八段 EQ、变速播放、全屏静音 SDR H.264 视频和图片数值动画，存档和设置也做了真实重启恢复测试。接入方法见 [Cocos 与 Creator 工作区](/docs/platforms/cocos)，具体差异见 [媒体一致性](/docs/platforms/cocos-media)，审计记录见 [集成审查](/docs/design/cocos-integration-audit)。

需要注意，三端对比的范围是生产 Web、Creator Web 与 Cocos macOS；目前 Demo 图库和成就目录为空，这部分解锁流程尚未覆盖。手机真机、非静音音画同步、HDR、骨骼/粒子系统以及系统级输入自动化测试仍待验证。

## 后续方向

接下来重点推进几项工作：缩小各平台间的渲染与排版差异、补充 React/Svelte 内置模板、完成 Unity、Windows/Linux 与移动真机验收、完善第三方插件的发布与审核流程，以及继续补完 Demo 的剧本与演出内容。

公开 API 在 `0.x` 阶段仍可能变化。实际项目请锁定所有依赖版本，并在目标设备上回归验证阅读、分支与存读档流程。
