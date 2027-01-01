---
title: "项目当前进展"
description: "截至 2027 年 1 月 1 日的仓库能力快照，涵盖五大目标平台、统一 Hermes 运行时、双耳 HRTF 空间音频、QuaUI/QuaAudio/QuaLix 生态与实测边界。"
order: 1
---

## 升级到 QuaEngine 0.4.0

请将引擎、Quack、各平台渲染器与功能插件统一升级至 `0.4.0`。本次发布使用 `@quajs/quaui` `0.3.0`，`@quajs/quaaudio` 与 `@quajs/qualix` 仍为 `0.2.0`。新项目请运行 `pnpm create qua-game@0.4.0 my-game`。

- **QuaUI 控件**：`Select`、`Switch` 与分档 `Slider` 现在也接受字符串选项配合单个 `onChange`。原有选项写法继续有效，但属性类型已改为联合类型，继承这些类型的封装组件需要小幅调整，详见 [QuaUI 迁移指南](https://github.com/QuaDevTeam/QuaUI/blob/main/docs/content/docs/migration.md)。新增 `List`、`VirtualList`、`Dialog`、`Drawer`、`Popup` 与 `FilePicker`，其中 `FilePicker` 仅在浏览器中可用，且只返回所选文件的名称，不包含内容。
- **插件界面**：`UiSurfacePlugin` 的界面现在可以正常显示，并会在舞台横竖屏切换时重新布局。Quack 为 Cocos、Godot 与 Unity 生成的工程无需额外配置即可绘制这些界面，请重新构建相应工程。设置了 `surfaceKeys` 的 Web 覆盖层宿主还需传入 `surfaceKeyPrefixes: ['surface/']`；读取 `surface.projection` 的代码请改为读取 `surface.root`。
- **画布清晰度**：QuaUI `Canvas`、Live2D 与 Spine 现在在任意窗口尺寸下都与屏幕像素一致。传给自定义 Live2D 和 Spine 驱动的 `devicePixelRatio` 已包含舞台缩放，`width` 与 `height` 仍为逻辑像素。
- **Cocos 原生应用与 iOS 构建**：使用 `0.3.0` 构建的 Cocos macOS、iOS 与 Android 应用可能在启动时失败，Native iOS 构建也无法通过编译。请使用 `0.4.0` 重新构建。

## 从 0.2.x 升级到 0.3.0

从 `0.2.x` 直接升级到 `0.4.0` 时，也需要完成以下步骤。

请将引擎、Quack、各平台渲染器与功能插件统一升级至 `0.3.0`，配套生态包 `@quajs/quaui`、`@quajs/quaaudio` 与 `@quajs/qualix` 同步使用 npm `0.2.0`（其中 QuaUI `0.2.0` 修复了极小步长或含小数最小值的滑块精度问题，TypeScript 与 Rust 控件现均完整保留原始数值，详见 [QuaUI #1](https://github.com/QuaDevTeam/QuaUI/issues/1)）。

- **Native 字节码迁移**：Native 现统一运行 Hermes 字节码。从旧版 JavaScriptCore 升级后，请使用配套 Hermes SDK 重新构建宿主应用，以及所有包含可执行模块的 Runtime QPK。
- **Godot 与 Unity 脚本引擎**：两端默认均采用 Hermes；如需在未安装 Hermes SDK 的环境下直接运行源码，可将 `build.jsEngine` 设为 `'quickjs'`。两个宿主 npm 包均已内置生成工程所需的 Rust 源码与 `Cargo.lock`。
- **Web 空间音频与实时音效**：房间声学与实时音效统一通过 `@quajs/plugin-audio` 配置；Web 端音频处理要求运行在安全上下文（HTTPS 或 `localhost`）下，并在安全策略中开启 `webSecurity.csp.allowWebAssembly`。
- **QuaLix 视频格式**：当前解码器基于 QLX v9，旧版 `.qlx` 视频请使用原始片源重新编码。

### Rust Crates（crates.io）

配套 Rust crate 已发布至 crates.io。QuaUI 的 crate 为 `0.2.0`（`quaui-display` 为 `0.1.1`），其余为 `0.1.0` 系列。原生界面可使用 [quaui](https://crates.io/crates/quaui)，并按需搭配 [quaui-desktop](https://crates.io/crates/quaui-desktop)、[quaui-display](https://crates.io/crates/quaui-display) 与 [quaui-vector](https://crates.io/crates/quaui-vector)；音视频与空间声学 crate 包括 [quaaudio](https://crates.io/crates/quaaudio)、[qualix](https://crates.io/crates/qualix)、[quajs_audio_effects](https://crates.io/crates/quajs_audio_effects) 与 [quajs_audio_hrtf](https://crates.io/crates/quajs_audio_hrtf)。命令行编码工具可通过 `cargo install quaaudio --locked` 与 `cargo install qualix-cli --locked`（[qualix-cli](https://crates.io/crates/qualix-cli)）安装。

## 已有实现

| 领域              | 当前能力                                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 叙事与状态        | 场景、可恢复场景栈（`@PushScene` / `@PopScene` / `@GotoScene`）、对白、选择、角色、检查点、存读档、故事图与章节选择                                                                |
| Web               | 共用 DOM/WebAudio 运行时、逻辑舞台缩放、HRTF 空间音频与实时音效、QuaUI DOM 投影，以及 Vue、React、Svelte 薄适配器                                                                  |
| Cocos             | 生成独立 Creator 3.8.8 工作区、共享 QuaUI（QUI/TSX）、动态角色投影与 QuaLix 解码、Web/macOS 构建、持久化与媒体投影；通用 Host 对未实现能力自动回退或告警忽略                       |
| Godot             | Godot 4.7.x 独立工程与嵌入场景、GDExtension（默认 Hermes，可选 QuickJS）、共享场景投影、QuaUI、动态节点、QuaLix 播放、空间音频/音效与持久化；仅支持构建期静态 QPK                  |
| Unity（初始适配） | Unity 6.3 LTS（`6000.3.28f1`）独立工程与本地 UPM 包、默认 Hermes VM（可选 QuickJS）、共享场景投影、动态节点绑定与 QuaLix 帧解码；待真实 Unity Editor 与 Player 验收                 |
| Native            | Rust + Hermes + wgpu + QuaUI，支持可配置冷启动策略、HRTF 空间音频与音效、应用内输出设备切换、MP4/QuaLix 视频、着色器合成、HDR/240 Hz 与 iOS/Android 构建                           |
| 共享生态组件      | **QuaUI**（TSX/QUI 与 QSS 界面、支持中途反向的页面过渡、焦点与表单控件、内联富文本混排、吸顶容器与表格）、**QuaAudio v2**（恒定质量 VBR 与频谱无损 `.qaa`/`.qaab` 固实音库）、**QuaLix v9**（`.qlx` 无损 RGBA / VBR / CBR / HDR10 视频） |
| 嵌入模块导出      | `--embedded` 统一导出 Web、Godot、Creator、Unity 及 macOS Native C ABI 1 剧情子模块与会话协议                                                                                      |
| 功能插件          | 背景、音频（含 HRTF 房间声学与 `@quajs/audio-effects`）、动画（作用域着色器与动态模型轨道）、QuaUI 面板（`@quajs/plugin-ui-surface`）、立绘/UI 皮肤、Live2D、Spine、字体、回看、图库、成就、物品、设置、启动加载（`@quajs/plugin-asset-loading`）与嵌入会话 |
| 动态内容          | Runtime QPK 并列挂载、签名与哈希校验、脚本与插件激活、故事图增量、幂等迁移、受保护卸载（视宿主能力开放），以及 `@quajs/generative` ACP/MCP 生成式内容打包管线                      |
| 创作工具链        | QuaScript 编译与 HMR、Quack 多目标打包、Vite 插件、`create-qua-game` 脚手架（含 `--browser` 端到端验证）、项目诊断、语言服务与 Native UI VS Code 扩展                              |
| 独立编辑器        | Electron + Lit/SCSS 工作台、Monaco、命令面板与最近项目、配音导演台（Voice Studio，含台词配音、录音音效与空间声场试听）、Runtime QPK 调试器、角色/动画/Live2D/Spine 预览与编辑、启动流程预演、插件市场、Web/Native 预览与 Inspector |
| AI 写作辅助       | 编辑器内置 Novel Writer，支持项目上下文联动、分阶段审校与受保护的剧本草稿回写                                                                                                      |
| 文档站            | 基于 **svedocs 0.5.0** 与 SvelteKit 3 构建，提供中英文双语手册、页面过渡、架构总览图、API Reference、包参考、按语言搜索、机器可读文本与自动生成分享卡片                            |

## 2027-01-01 里程碑（v0.4.0）

- **QuaEngine `0.4.0` 与 QuaUI `0.3.0`**：在 npm 发布引擎、工具链与项目模板，带来 QuaUI 的列表、对话框、抽屉、弹出层与类型化表单控件；QuaUI 的 Rust crate 升至 `0.2.0`。
- **任意舞台尺寸下的清晰画布**：Web 端的 QuaUI `Canvas`、Live2D 与 Spine 会跟随窗口尺寸、屏幕密度与舞台缩放，并已使用 Live2D 与 Spine 官方示例模型验证。
- **插件界面覆盖各场景目标**：`UiSurfacePlugin` 的界面可在生成的 Godot 与 Cocos 工程中绘制并响应操作，并新增了对应的引擎测试。Unity 使用同一套代码，仍待在 Unity Editor 中验证。
- **Cocos 原生应用与 iOS 构建修复**：Demo 可重新在 Cocos macOS 应用与 Native iOS 模拟器中启动，CI 新增 iOS 目标的编译检查。

## 2026-12-30 里程碑（v0.3.0）

- **QuaEngine `0.3.0`、生态包 `0.2.0` 与 crates.io `0.1.0` 发布**：引擎与工具链包统一升至 `0.3.0`，`@quajs/quaui`、`@quajs/quaaudio`、`@quajs/qualix` 同步发布 npm `0.2.0`，独立宿主打包补齐源码与锁文件，并将 QuaUI、QuaAudio、QuaLix 及 `quajs_audio_effects` / `quajs_audio_hrtf` 发布至 crates.io。
- **Hermes 统一运行时与三平台 CI**：Native、Godot 与 Unity 默认统一到同一固定版本的 Hermes 字节码运行时并移除旧 JavaScriptCore 后端（Godot 与 Unity 保留 `build.jsEngine: 'quickjs'` 选项），CI 新增 `macos-15`、`ubuntu-latest` 与 `windows-latest` 三平台 Hermes 宿主编译与自动化测试。
- **双耳 HRTF 空间音频、音效链与输出设备切换**：新增多平台双耳 HRTF 空间音频与房间声学（`quajs_audio_hrtf`）、实时及离线文件音效处理（`@quajs/audio-effects`、`quajs_audio_effects`）；桌面 Native 支持按应用切换音频输出设备，并在设备断开时自动回退、重连后恢复。
- **QuaUI 面板插件与交互能力扩展**：新增 `@quajs/plugin-ui-surface` 管理 TSX/QSS 游戏界面面板，QuaUI 补充支持中途反向切换的统一页面过渡、共享焦点与表单控件、内联富文本混排、吸顶容器与表格布局以及扩展指针事件。
- **生成式 Runtime QPK 管线（`@quajs/generative`）**：新增 `@quajs/generative` 服务包，通过 ACP 与 MCP 接口编排、校验并调用 Quack 产出可挂载的 Runtime QPK。
- **QuaAudio v2、QuaLix v9 与 Native 冷启动策略**：升级至 QuaAudio v2 恒定质量 VBR 与 QuaLix v9，并在 `@quajs/plugin-asset-loading` 中支持配置 Native 冷启动加载页的延迟显示、最短停留时长与就绪直接跳过策略。
- **编辑器创作工具与插件市场增强**：编辑器新增配音导演台（Voice Studio，集成台词配音核对、`audio.effects.yaml` 录音音效与空间声场房间试听）、Runtime QPK 调试器、Live2D/Spine 模型文件预览、全局命令面板与最近项目入口；Registry Worker 支持官方扩展预置列表与关键词搜索。

## 2026-12-07 里程碑

- **QuaUI / QuaAudio / QuaLix 生态整合**：除 `packages/quaui`（`@quajs/quaui`）外，已集成独立音频编解码与固实音库子模块 **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)**（`packages/quaaudio`）以及游戏视频编解码与多引擎运行时 **[QuaLix](https://qualix.quaengine.com/)**（`packages/qualix`），通过 Quack 默认管线接入 Web、Cocos、Godot、Unity 与 Native。
- **Live2D / Spine 动态模型与全目标联调**：新增 `@quajs/plugin-live2d` 与 `@quajs/plugin-spine`，打通 `@quajs/renderer-scene` 的角色/覆盖层嵌入事件路由，在 Cocos、Godot 与 Unity 中完成动态节点绑定和 QuaLix 帧解码，并在编辑器中支持 Live2D/Spine 资源检查预览与动画编辑器的动态模型轨道。
- **公共 npm 首发**：QuaEngine、QuaUI、QuaAudio 与 QuaLix 首次在公共 npm 发布 61 个包版本（其中 `@quajs/store` 当时为 `0.2.0`），并使用公开版 CLI 与 SDK 验证了两套模板的安装、构建与生产预览（见 [create-qua-game](https://www.npmjs.com/package/create-qua-game) 与 [QuaJS npm 组织](https://www.npmjs.com/org/quajs)）。
- **文档站升级至 svedocs 0.5.0**：启用客户端页面过渡（`pageTransition`），适配 `SearchPopup`、单层滚动表格与侧边栏渐隐遮罩，并通过四套浏览器冒烟测试。

## 2026-11-30 里程碑

- **独立 QuaUI 子模块**：`packages/quaui`（`@quajs/quaui`）已独立为 Git 子模块并随编辑器 SDK 归档打包，承载 TSX/QUI 与 QSS 的共享布局与绘制；Engine 侧继续持有管线、覆盖层注册、QPK 资源解析与剧情状态。
- **Native 移动端、媒体与显示升级**：新增 iOS（15.4+）与 Android（API 28+ / Vulkan 1.1）独立构建路径、应用私有目录持久化存档与 wgpu Surface 恢复；支持 MP4 背景视频、完整画面交叉淡化、着色器图层合成、动画时间轴作用域着色器、`startupAssets` 按需加载验证包、HDR/EDR 与 Follow Display（最高 240 Hz）以及手柄导航，并完成了移动端模糊与图集性能评估（见 [2026-11-21 性能评审](/docs/reviews/native-renderer-mobile-performance-2026-11-21)）。
- **启动编排与编辑器预演**：`@quajs/plugin-asset-loading`（`defineBootstrap`）与 QuaScript 可恢复场景导航（`@PushScene` / `@PopScene` / `@GotoScene`）已接入 Demo 可选开场影片（`VITE_QUA_OPENING=1`）和循环视频标题画面；Editor 支持「预演启动流程」、故事大纲「启动与场景」索引，以及在语句属性中可视化编辑场景切换与视频背景。
- **文档与 API Reference**：文档站已升级至 **svedocs 0.4.0** 与 SvelteKit 3，新增覆盖各包的 [API Reference](/docs/reference/api)，并将手册、参考页与设计文档补齐为中英文双语。

## 嵌入模块与 Unity 实测边界

可以通过 `quack project build --target <target> --embedded --all` 导出面向父工程的剧情子模块，配合 `@quajs/plugin-embedded` 接收外部参数、等待存档落盘并返回完成、取消或错误终态：

- Web（`qua-embedded` v1 + iframe SDK）、Godot（`module.tscn` + `open_story()`）与 Creator（`start()` + 作用域输入）均已在对应宿主跑通模块会话流程。
- Native 目标支持在 macOS 导出 C ABI 1 动态库和静态库，由父应用提供 `CAMetalLayer` 并驱动 `tick`/`poll`。
- Unity 提供 6.3 LTS 桌面初始适配与本地 UPM 包（`com.quajs.unity-host`），共享 `@quajs/renderer-scene` 和 `@quajs/scene-runtime`；但目前构建环境尚未接入真实 Unity Editor，C# 编译、Play Mode、Player 及 IL2CPP 仍有待实测。详细兼容性声明见 [宿主版本与兼容性](/docs/platforms/compatibility) 与 [模块导出指南](/docs/guides/exported-module)。

## Godot 实测边界

Quack 可以从同一份 Demo 源码直接生成独立的 Godot 4.7 项目。剧情 JS 在 Rust GDExtension 内以 Hermes 字节码执行，Godot 节点通过共享 scene renderer 绘制 QuaUI（QUI/TSX、QSS）、角色、对白、选择与媒体，运行时不依赖 Node 服务、WebView 或源码目录。配置和启动方式见 [Godot 独立项目](/docs/platforms/godot)。

目前 macOS 已作为首批平台完成实测；Windows 与 Linux 的原生构建路径已经就绪，但还需要在对应系统上实际验证。仓库里的媒体夹具和独立打包测试能验证基础解码和篡改拒绝，不过不能代替全剧情流程测试和主观听音。Godot 目前仅支持构建时静态 QPK，且参数化音频 EQ、非 `normal` 混合与图片阴影和 Web 端仍有差异，详见 [Godot Host 参考](/docs/reference/godot-host)。

## Native 实测边界

Native 开发、打包应用、嵌入库、已签名的运行时包、Godot 与 Unity 都运行在同一个固定版本的 Hermes 上。macOS 实测覆盖 Demo 的开发窗口与打包应用、嵌入库、Godot，以及签名包的加载、升级和移除，详见[原生字节码运行时](/docs/design/native-aot-runtime)。

报告里的桥接基准数据只反映固定测试负载下的调用开销，不能直接推算实际游戏的帧率。CI 已在 `macos-15`、`ubuntu-latest` 与 `windows-latest` 上编译并运行无头 Hermes 宿主与桥接测试，但无头 CI 检查不能替代 Windows 与 Linux 交互式桌面窗口实机游玩验收，移动端 iOS/Android 发布包同样需要真机实测。

## Cocos 实测边界

Quack 直接基于公开包的构建产物生成独立的 Creator 3.8.8 工作区，目前已经在本机完成了 Creator Web 预览与 macOS 应用运行验证。媒体夹具覆盖了音频增益、八段 EQ、变速播放、全屏静音 SDR H.264 视频和图片数值动画，存档和设置也做了真实重启恢复测试。接入方法见 [Cocos 与 Creator 工作区](/docs/platforms/cocos)，具体差异见 [媒体一致性](/docs/platforms/cocos-media)，审计记录见 [集成审查](/docs/design/cocos-integration-audit)。

需要注意，三端对比的范围是生产 Web、Creator Web 与 Cocos macOS；目前 Demo 图库和成就目录为空，这部分解锁流程尚未覆盖。手机真机、非静音音画同步、HDR、骨骼/粒子系统以及系统级输入自动化测试仍待验证。

## 后续方向

接下来重点推进几项工作：缩小各平台间的渲染与排版差异、补充 React/Svelte 内置模板、完成 Unity、Windows/Linux 与移动真机验收、完善第三方插件的发布与审核流程，以及继续补完 Demo 的剧本与演出内容。

公开 API 在 `0.x` 阶段仍可能变化。实际项目请锁定所有依赖版本，并在目标设备上回归验证阅读、分支与存读档流程。
