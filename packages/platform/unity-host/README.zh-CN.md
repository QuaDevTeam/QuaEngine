# @quajs/unity-host

面向 Unity **6.3 LTS** 的初期宿主实现，提供组件级隔离的 JavaScript 虚拟机（默认使用 Hermes 字节码，也可通过 `build.jsEngine: 'quickjs'` 选用 QuickJS）、限定作用域的 uGUI 投影、静态 QPK 资源包以及按命名空间隔离的文件持久化。`@quajs/renderer-unity` 复用 `@quajs/renderer-scene`，`@quajs/scene-runtime` 则与 Godot 共享虚拟机适配器、资源租约、有序输入及强类型文件存储。

## 构建与兼容性

环境要求：Node.js 22.x（≥22.22.2）、pnpm 12.30.1、Rust/Cargo 与 C 编译器。除非设置 `build.jsEngine: quickjs`，否则还需要构建一次 Hermes SDK，参见[选择 JavaScript 引擎](../../../docs/content/docs/platforms/godot.md#选择-javascript-引擎)。在项目配置中设置 `targets.unity.build.entry`（导出 `async bootstrap(services)`），按需配置 `build.jsEngine`、`build.viteConfig`、`build.profile`、`layout`、`projectDir` 及精确的 `editorVersion`（默认为 **6000.3.28f1**；支持其他 `6000.3` 正式补丁版本，拒绝其他大版本及预览版）。

```sh
pnpm exec quack project build --target unity --all
```

生成产物包含 `ProjectSettings/ProjectVersion.txt`、`Packages/manifest.json`、`qua-host-compatibility.json`、激活目标与保留模块清单，以及 `Packages/com.quajs.unity-host`。发布的 `@quajs/unity-host` npm 包在 `dist/runtime` 下内置了自包含的 Rust 桥接与依赖 crate 源码（含 `Cargo.lock`），生成时会写入 `Packages/com.quajs.unity-host/Native~`，无需单仓源码即可独立编译。除 `Native~` 外，生成的 UPM 包还包含带稳定 GUID 的 C# `Runtime`/`Editor` 脚本、当前构建平台的原生插件、许可证声明、静态 JS/HBC 与 QPK TextAsset 以及从 QPK 派生的导入媒体文件。首次在 Unity 中打开项目时会生成真实的 `Packages/packages-lock.json`，请在核对后提交到版本库。

内置的 Editor 辅助脚本仅在存在匹配的 `.qua-generated.json` 标记文件时才会创建 `Assets/QuaEngine/Main.unity`。生成的项目目录属于一次性产物并在构建成功时原子替换，切勿将 `projectDir` 指向现有的源码工程目录。

## 嵌入现有 Unity 应用

在 Unity Package Manager 中选择本地包方式，仅引入生成的 `Packages/com.quajs.unity-host` 目录。将 `QuaEngine.Unity.QuaEngineHost` 挂载到 Canvas 下的 `RectTransform` 上，并在启动前配置 `autoStart = false`、生成的 `contentPrefix` 以及按账号区分的 `storageNamespace`：

```csharp
module.autoStart = false;
module.contentPrefix = "QuaContent/<generated-id>";
module.storageNamespace = "account-42";
module.Ready += OnStoryReady;
module.Closed += OnStoryClosed;
module.Failed += OnStoryFailed;
module.StartModule();
// 切换页面或销毁父节点前：
module.StopModule();
```

宿主应用继续掌控 Canvas、相机、全局设置与页面导航；模块仅管理自身子树下的投影节点、媒体句柄与 JS 虚拟机。停止模块绝不会调用 `Application.Quit`，应用级帧率控制也默认关闭。点击模块内部时激活键盘焦点，点击外部或失焦时清除；指针坐标先以容器局部空间传入，再换算回逻辑舞台坐标。每个 `QuaEngineHost` 组件都运行在独立的 JS 领域（realm）中，不同的 `storageNamespace` 可按账号或模块隔离存档。生命周期事件在原生 tick 之外派发，所有生命周期 API 必须在 Unity 主线程上调用。

## 公开运行时与状态边界

- `createUnityHost(bridge?)`：将节点、资源、音频和输入适配为 `SceneHost`。
- `./globals`：`installUnityGlobals` 与 `onUnityTick`，提供 UTF-8、取消信号、定时器和日志能力，不做 DOM 或网络模拟。
- `./assets`：`createUnityAssetsAdapter` 与 `createUnityAssets`，用于精确字节哈希校验和静态 QPK 资源包访问。
- `./store`：`UnityFileStoreBackend` 与 `createUnityStoreStorage`，提供强类型快照、存档槽及事务回滚。
- `./security`：仅允许静态内容的信任策略，明确拒绝动态运行时模块。

叙事状态与音频意图归引擎/store 所有，`@quajs/pipeline` 仍是唯一的游戏事件通道，C ABI 仅作为底层实现传输层。本包不新增 Unity 专属的 QuaScript 装饰器，也不提供松散的运行时内容推送路径。导入的字体、音频与视频均是从 QPK 字节流构建期派生的内容寻址副本（默认的 PNG/WAV/MP4 转换会保留原始资源 ID，原生字体须为 TTF/OTF）。动态 Runtime QPK、可执行模块及运行时插件一律拒绝加载。

## 能力现状与验证边界

初期 C# 宿主已实现变换与透明度、固定逻辑舞台适配、文本与字体、图像区域与平铺精灵（tiled sprites）、QuaLix（`.qlx`）RGBA 解码、纯色矩形与分边边框、指针（鼠标按键、滚轮增量、修饰键与拖拽跟踪）和键盘输入、`AudioSource` 总线/音量/循环/跳转/倍速、`VideoPlayer`、共享 QuaUI 控件（`@quajs/renderer-scene/qui`）、预留的 `<Embed>`/Live2D/Spine 桥接钩子以及原子文件存储。带有空间定位、房间声学或实时音效的音轨经由 `QuaAudioFilter` 处理：它在音频线程上运行共享的 Rust 音频 crate，并在实时音效链之后再应用轨道与总线音量（回声与房间混响尾音随音频片段一同结束）。

部分能力已完成代码实现但尚待 Unity 实机运行验收：`QuaAudioFilter` 的 Rust DSP 与 C# 互操作已在 Unity 外部测试通过；UI 节点的 QSS `filter` 与旋转节点内的裁剪已针对 Unity 6000.3 程序集编译通过，尚未在 Editor 或 Player 中运行；粗体、斜体与混合样式文本尚未针对 Unity 编译或运行。原生 uGUI `InputField` 集成、系统输入法（OS IME）组字、截图捕获、字间距、场景与背景模糊、遮罩、混合模式、渐变、阴影、圆角以及完整文本塑形仍未实现或尚未与其他宿主对齐（不支持的效果会输出告警）。

原生插件针对构建宿主机的桌面操作系统与 CPU 架构编译。当前基于记录型绘制桥接的 C ABI 测试在两种 JavaScript 引擎上验证了生成项目的启动、对话投影与关闭流程，但并未覆盖 C# 编译或 Unity 实际渲染。由于当前测试环境未安装 Unity Editor，Editor/Player/IL2CPP 构建、实时画面渲染、真实输入及物理音频播放均尚待验收；Android、iOS、WebGL 与 Unity-as-a-Library 也尚未完成适配验证。

在 QuaEngine 源码仓库中执行下列校验命令（在生成的独立 Unity 工作区中，自包含的 Rust crate 位于 `Packages/com.quajs.unity-host/Native~/Cargo.toml`）：

```sh
pnpm exec turbo run build typecheck test --filter=@quajs/unity-host --filter=@quajs/renderer-unity --filter=@quajs/scene-runtime --filter=@quajs/native-contracts --filter=@quajs/quack
cargo test --locked --manifest-path packages/platform/unity-host/runtime/Cargo.toml
cargo clippy --locked --manifest-path packages/platform/unity-host/runtime/Cargo.toml --all-targets -- -D warnings
pnpm --dir demo build:unity
```

在对应版本的 Unity Editor 中验收时，请依次验证：包导入与 C# 编译、Play Mode 运行、标题/剧情/选项流程、跨重启存读档、字体与媒体播放以及停止/重启循环。在宿主工程测试样本中，还应验证较小的父容器区域、同级控件输入隔离、多账号存储隔离、模块退出时不退出宿主应用、资源清理及 Player 构建，并记录确切的 Editor 版本、操作系统、CPU 与图形后端信息。
