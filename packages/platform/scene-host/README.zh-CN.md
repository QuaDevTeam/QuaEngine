# @quajs/scene-host

面向 `@quajs/renderer-scene` 的平台中立原生场景宿主接口。各宿主负责实现临时节点、资源、逻辑投影、输入、音频、字体、存储以及可选的截图能力。本包仅包含类型定义，不包含启动引导逻辑或游戏状态。

`@quajs/cocos-host` 以 Cocos 命名重新导出同一套接口，`@quajs/godot-host` 基于 Godot 原生节点实现，`@quajs/unity-host` 面向 Unity uGUI 实现。请准确声明可选能力，以便共享功能插件在能力缺失时输出告警或回退处理。
