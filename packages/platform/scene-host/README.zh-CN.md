# @quajs/scene-host

面向 `@quajs/renderer-scene` 的平台中立原生场景宿主接口。`SceneHost`（`SceneRuntimeHostBundle`）共组合 13 个子宿主域：7 个必选域（`runtime`、含容器尺寸/安全区监听与 `measureText` 宽度及基线度量的 `nodes`、`assets`、含 3D/HRTF 听者与音轨空间定位、房间声学及实时音效链的 `audio`、`storage`、含鼠标按键、双向滚轮与键盘修饰键元数据的 `input`，以及 `scheduler`）和 6 个可选域（`fonts`、`capture`、`live2d`、`spine`、`embed` 与 `capabilities`）。本包仅包含 TypeScript 类型定义，不包含启动引导逻辑或游戏状态。

`@quajs/cocos-host` 以 Cocos 命名重新导出同一套接口，`@quajs/godot-host` 基于 Godot 原生节点实现，`@quajs/unity-host` 面向 Unity uGUI 实现。请准确声明可选能力，以便共享功能插件在能力缺失时输出告警或回退处理。
