# @quajs/unity-host

面向 Unity **6.3 LTS** 的初期宿主实现，提供组件级隔离的 JavaScript 虚拟机（Hermes）、限定作用域的 uGUI 投影、静态 QPK 资源包以及按命名空间隔离的文件持久化。`@quajs/renderer-unity` 复用 `@quajs/renderer-scene`，`@quajs/scene-runtime` 则与 Godot 共享虚拟机适配器、资源租约、有序输入及强类型文件存储。

## 构建与兼容性

环境要求：Node.js 22.x（≥22.22.2）、pnpm 12.30.1、Rust/Cargo 与 C 编译器。还需要构建一次 Hermes SDK，参见[选择 JavaScript 引擎](https://quaengine.com/docs/platforms/godot/#选择-javascript-引擎)。在项目配置中设置 `targets.unity.build.entry`（导出 `async bootstrap(services)`），按需配置 `build.viteConfig`、`build.profile`、`layout`、`projectDir` 及精确的 `editorVersion`（默认为 **6000.3.28f1**；支持其他 `6000.3` 正式补丁版本，拒绝其他大版本及预览版）。

```sh
pnpm exec quack project build --target unity --all
```

生成产物包含 `ProjectSettings/ProjectVersion.txt`、`Packages/manifest.json`、`qua-host-compatibility.json`、激活目标与保留模块清单，以及 `Packages/com.quajs.unity-host`。生成的 UPM 包内含带稳定 GUID 的 C# Runtime/Editor 脚本、当前构建宿主平台的原生插件、Rust 源码与许可证声明、静态 JS/QPK TextAsset 以及从 QPK 派生的导入媒体文件。首次在 Unity 中打开项目时会生成真实的 `Packages/packages-lock.json`，请在核对后提交到版本库。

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

初期 C# 宿主已实现变换与透明度、固定逻辑舞台适配、文本与字体、图像区域、纯色矩形与分边边框、指针和键盘输入、`AudioSource` 总线/音量/循环/跳转/倍速、`VideoPlayer` 以及原子文件存储。带有方位、房间或实时音效的音轨经过 `QuaAudioFilter`：它在音频线程上运行共享的 Rust crate，并在效果之后设置音量。回声与房间混响随音频片段一起结束。其 Rust 部分和 C# 互操作已在 Unity 之外测试，但尚未在 Unity 中运行。UI 节点的 QSS `filter` 和旋转节点内的裁剪已经实现，并能针对 Unity 6000.3 程序集通过编译，但尚未在 Editor 或 Player 中运行。粗体、斜体与混排文本也已实现，但尚未针对 Unity 编译或运行。部分特性尚未与其他宿主对齐：字间距（letter spacing）、场景图像与背景的模糊、遮罩与混合模式、渐变、阴影、圆角、完整文本塑形，以及可编辑输入控件仍待后续完善。遇到不支持的效果会输出告警，截图捕获能力当前未声明支持。

原生插件针对构建宿主机的桌面操作系统与 CPU 架构编译。当前基于记录型绘制桥接的 C ABI 测试在两种 JavaScript 引擎上验证了生成项目的启动、对话投影与关闭流程，但并未覆盖 C# 编译或 Unity 实际渲染。由于当前测试环境未安装 Unity Editor，Editor/Player/IL2CPP 构建、实时画面渲染、真实输入及物理音频播放均尚待验收；Android、iOS、WebGL 与 Unity-as-a-Library 也尚未完成适配验证。

```sh
pnpm exec turbo run build typecheck test --filter=@quajs/unity-host --filter=@quajs/renderer-unity --filter=@quajs/scene-runtime --filter=@quajs/native-contracts --filter=@quajs/quack
cargo test --locked --manifest-path packages/platform/unity-host/runtime/Cargo.toml
cargo clippy --locked --manifest-path packages/platform/unity-host/runtime/Cargo.toml --all-targets -- -D warnings
pnpm --dir demo build:unity
```

在对应版本的 Unity Editor 中验收时，请依次验证：包导入与 C# 编译、Play Mode 运行、标题/剧情/选项流程、跨重启存读档、字体与媒体播放以及停止/重启循环。在宿主工程测试样本中，还应验证较小的父容器区域、同级控件输入隔离、多账号存储隔离、模块退出时不退出宿主应用、资源清理及 Player 构建，并记录确切的 Editor 版本、操作系统、CPU 与图形后端信息。
