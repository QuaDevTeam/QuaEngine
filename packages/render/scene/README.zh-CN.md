# @quajs/renderer-scene

由 Cocos、Godot 与 Unity 适配器共用的宿主无关场景投影运行时。节点、资源、字体、音频、输入、截图与存储契约由 `@quajs/scene-host` 提供。叙事与渲染状态保留在 engine/store 中；渲染器读取投影并通过管线发送意图。

使用 `QuaSceneRendererController`、`defineSceneRendererPlugin`（`context.scene`）以及可选的 `plugins/*` 或 `qui` 入口。本包不得导入任何目标启动适配器，且必须保留包感知的资源标识与逻辑舞台坐标。
