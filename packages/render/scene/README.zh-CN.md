# @quajs/renderer-scene

由 Cocos、Godot 与 Unity 适配器共用的宿主无关场景投影运行时。节点、资源、字体、音频、输入、截图与存储契约由 `@quajs/scene-host` 提供。叙事与渲染状态保留在 engine/store 中；渲染器读取投影并通过管线发送意图。

使用 `QuaSceneRendererController`、`defineSceneRendererPlugin`（`context.scene`）以及可选的 `plugins/*` 或 `qui` 入口。本包不得导入任何目标启动适配器，且必须保留包感知的资源标识与逻辑舞台坐标。

## 画面保留

背景、角色、角色的 Live2D/Spine/嵌入模型、对话头像、选项和 UI 浮层会在多次渲染之间保留节点；新图片加载完成前，旧图片会一直显示。仅移动或淡入淡出的帧调用 `syncSceneBackgroundMotion`、`syncSceneCharacterMotion`、`syncSceneChoicesMotion` 或 `syncSceneUiMotion`，不会加载任何资源。当有内容出现、消失或外观改变时，后三者返回 `false`，此时还需要调用对应的 `renderScene*`。自定义的选项 `render` 仅在选项本身变化时执行。

角色在场期间，`SceneCharacterVisualRenderer` 收到的始终是同一个 `node`。请更新已添加到其下的内容，不要重复添加。仅移动或淡入淡出角色的帧不会调用 `render`。`reconcile` 收到的是仍由该渲染器绘制的角色。

## 资源变更

通过 `createSceneProjectionTask` 创建的投影，只有在变更可能影响它读取过的资源时才会重新执行，因此挂载无关的资源包不会影响当前画面。请通过传给任务的 `scene` 读取资源：`scene.resolveAsset` 与 `scene.assets` 的读取会自动被跟踪。如果缓存了由资源生成的内容，请比较 `scene.trackAsset(type, name)`，它返回最近一次可能影响该资源的变更版本号。内容哈希不变时会复用已有的宿主资源；没有哈希时，只要没有变更可能影响该资源，也会复用。

在资源包激活之后才启动的渲染器，只需把当前视图作为 `initialView` 传入，并使用同一个 `QuaAssets`。此类目标不会加载运行时渲染器插件。
