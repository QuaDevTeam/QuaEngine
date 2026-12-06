# @quajs/renderer-unity

基于 `@quajs/renderer-scene` 的 Unity 薄适配层，使用来自 `@quajs/unity-host` 的 `SceneHost`。`QuaUnityRendererController`、视觉小说预设、QUI 以及对齐的 `./plugins/*` 入口均直接重导出共享的投影行为，包内不维护独立的叙事状态、布局计算、事件总线或媒体策略。

通过 `QuaUnityRendererController({ host, assets, pipeline, initialView, plugins })` 构造控制器，调用 `await start()` 启动，并在结束时调用 `destroy()`。生成的启动引导代码通常会通过唯一的 `unity-core-resolver` 完成装配；未激活的 Web、Cocos、Godot 和 Native 目标核心会被拒绝。

可选子入口涵盖输入、字体、背景、精灵、角色、特效、对话、选项、音频、场景、UI、设置、回看、画廊、成就和存档预览。入口存在并不代表所有可选原生能力均已实现；关于初期 uGUI 限制、宿主嵌入方式及尚未验证的 SDK 范围，请参阅 [Unity Host](../../platform/unity-host/README.md)。现有引擎与插件装饰器可直接复用，无需 Unity 专属语法；视图投影会保留 QPK 资源包来源信息（provenance）。

验证时请运行本包的 test、typecheck、build 以及共享 `renderer-scene` 回归测试。适配层测试仅校验标识与插件映射关系；真实 Unity Editor/Player 中的输入、媒体播放与视觉验收需单独进行。
