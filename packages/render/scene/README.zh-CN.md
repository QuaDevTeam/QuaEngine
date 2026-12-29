# @quajs/renderer-scene

由 Cocos、Godot 与 Unity 适配器共用的宿主无关场景投影运行时。`@quajs/scene-host` 提供运行时、节点、资源（`assets`）、字体、音频、输入、截图、存储、调度器及可选的动态 2D / `<Embed>` 契约。叙事与渲染状态保留在 engine/store 中；渲染器只读取投影并通过管线发送意图。

使用 `QuaSceneRendererController`、`defineSceneRendererPlugin`（`context.scene`）以及可选的 `plugins/*` 或 `qui` 子入口。构建产物已内联无状态的插件契约、动画与设置表单辅助函数，应用无需安装未使用的 `@quajs/plugin-*` 包即可加载本渲染器（各插件运行时仍保持外部独立）。本包不导入任何目标启动适配器，并保留带资源包来源（package-aware）的资源标识与逻辑舞台坐标。

## 画面保留

背景、角色、角色的 Live2D/Spine/嵌入模型、对话头像、选项和 UI 浮层会在多次渲染之间保留节点；新图片加载完成前，旧图片会一直显示。仅移动或淡入淡出的帧调用 `syncSceneBackgroundMotion`、`syncSceneCharacterMotion`、`syncSceneChoicesMotion` 或 `syncSceneUiMotion`，不会加载任何资源。当有内容出现、消失或外观改变时，后三者返回 `false`，此时还需要调用对应的 `renderScene*`。自定义的选项 `render` 仅在选项本身变化时执行。

角色在场期间，`SceneCharacterVisualRenderer` 收到的始终是同一个 `node`。请更新已添加到其下的内容，不要重复添加。仅移动或淡入淡出角色的帧不会调用 `render`。`reconcile` 收到的是仍由该渲染器绘制的角色。

## 资源变更

通过 `createSceneProjectionTask` 创建的投影，只有在变更可能影响它读取过的资源时才会重新执行，因此挂载无关的资源包不会影响当前画面。请通过传给任务的 `scene` 读取资源：`scene.resolveAsset` 与 `scene.assets` 的读取会自动被跟踪。如果缓存了由资源生成的内容，请比较 `scene.trackAsset(type, name)`，它返回最近一次可能影响该资源的变更版本号。内容哈希不变时会复用已有的宿主资源；没有哈希时，只要没有变更可能影响该资源，也会复用。

在资源包激活之后才启动的渲染器，只需把当前视图作为 `initialView` 传入，并使用同一个 `QuaAssets`。此类目标不会加载运行时渲染器插件。

## 共享 QUI 界面

`@quajs/renderer-scene/qui` 在各场景宿主上投影预编译的 QuaUI 节点树，并维护共享的焦点、指针、模态层与表单控件会话（按钮、文本输入框、复选框、单选框、滑动条、开关与下拉选择）。含混合样式 `<Span>` 片段与行内链接的文本基于 `host.nodes.measureText` 返回的宽度与基线度量连续排版；吸顶容器（sticky）与表格在滚动容器内保持布局偏移。除非在 QUI 插件选项中显式开启 `allowRuntimeSurfaces`，来自运行时资源包的 UI 界面默认不予挂载。

`<Embed>` 插槽（`./qui` 与 `./plugins/embed`）以及 `./plugins/live2d`、`./plugins/spine` 提供的 `Live2DEmbed` 与 `SpineEmbed`，在宿主注册了 `host.embed`、`host.live2d` 或 `host.spine` 时会在 UI 树更新之间保留宿主挂载实例，切换绑定时无需重建外围节点。音频层 `@quajs/renderer-scene/plugins/audio` 会将 3D 空间定位、房间声学与实时音效链转发给 `host.audio`，并在当前语音停止或被替换时将旧句柄脱离主链平滑淡出，避免截断爆音。
