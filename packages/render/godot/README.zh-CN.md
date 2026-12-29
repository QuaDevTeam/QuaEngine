# @quajs/renderer-godot

基于 [`@quajs/renderer-scene`](../scene/README.zh-CN.md) 的薄适配层，导出 `QuaGodotRendererController`、`createVisualNovelGodotRendererPlugins`、各功能子入口以及 `createQuiGodotRendererPlugin`。需配合 [`@quajs/godot-host`](../../platform/godot-host/README.zh-CN.md) 使用，项目生成方式见其 README；环境搭建、示例启动及当前平台限制请参阅 [Godot 项目指南](../../../docs/content/docs/platforms/godot.md)。

本包只应出现在激活状态的 `godot-core-resolver` 依赖图中，不得放入普通插件列表、共享预设或 Runtime QPK 的可执行依赖中。各功能插件仅投影由引擎持有的状态，并通过管线通信。

Godot 目标使用 Rust GDExtension，默认以 Hermes 运行脚本，也可通过 `build.jsEngine: quickjs` 改用 QuickJS。目前仅接受构建期静态 QPK 资源包，与基于 wgpu 的 Native 目标相互独立。可选的 `plugins/*` 和 `qui` 入口复用共享场景行为与 `context.scene`，不会引入平台专属的 QuaScript 语法或游戏状态。
