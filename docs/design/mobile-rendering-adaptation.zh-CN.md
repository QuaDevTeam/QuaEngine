# 移动端渲染适配

本文档定义了项目级的移动端及跨设备舞台适配规则。

## 职责归属

- `QuaViewProjection.layout` 属于引擎维护的状态，保存屏幕方向、基准逻辑尺寸、固定场景宽高比、内容安全区域边界以及缩放模式。
- 渲染器根据 `layout` 以及自身的瞬态容器尺寸和浏览器环境，计算当前视口、缩放比例、DPR、安全区域和坐标换算。
- 计算得到的视口尺寸、缩放比例、DPR、DOM 测量值、安全区域、CSS `env` 内边距和指针位置都属于渲染器投影细节，绝不能回写到引擎/store 状态中。
- 通用的舞台布局计算与坐标换算（`resolveStageLayout`、`clientPointToStageLogical`、`stageLogicalToClientPoint`）位于 `@quajs/render-core`，由 `@quajs/renderer-web`（含 Vue、React、Svelte 适配层）与 `@quajs/renderer-scene`（Cocos、Godot、Unity）共用，`quajs_wgpu_renderer` 则在 Rust 侧实现相同的算法。

## 默认预设

| 预设 | 固定逻辑场景 | 内容安全区域 | 制作规范 |
| --- | --- | --- | --- |
| `landscape` | `1920x1080`（`16:9`） | 居中的 `16:10` 宽度 | 重要 UI 和默认站位保持在安全区域内；全舞台背景/特效可以使用完整场景。 |
| `portrait` | `1080x2340`（`9:19.5`） | 居中的 `9:21` 宽度 | 默认以手机作为竖屏目标，将重要 UI 保持在较窄的安全区域内。 |

场景始终完整包含在测量得到的渲染器父容器内。容器比例不匹配时，场景居中显示，多余空间以黑色上下留边（letterboxing）或左右留边（pillarboxing）填充，不会改变原始创作坐标，也不会裁剪画面内容。

## 布局解析

给定尺寸为 `containerWidth x containerHeight` 的容器：

```ts
sceneAspect = layout.aspectRatio
logicalHeight = layout.height
logicalWidth = logicalHeight * sceneAspect
viewport = fitAspectRatio(containerWidth, containerHeight, sceneAspect)
scale = viewport.height / layout.height
safeWidth = min(logicalWidth, layout.height * layout.minAspectRatio)
aspectSafeArea = {
  x: (logicalWidth - safeWidth) / 2,
  y: 0,
  width: safeWidth,
  height: logicalHeight,
}
```

`layout.aspectRatio` 是固定的场景比例。因此 `ResolvedStageLayout.aspectRatio` 保持稳定，而 `viewportWidth`、`viewportHeight`、`viewportX`、`viewportY` 和 `scale` 会随渲染器父容器变化而更新。

## 设备安全区域与 DPR

舞台安全区域有两个输入来源：

- 宽高比安全区域（aspect safe area）：在固定逻辑舞台内居中配置的内容安全宽度；
- 设备安全区域（device safe area）：在视口适配后，将 CSS `env(safe-area-inset-*)` 从 CSS 像素换算为逻辑舞台像素得到的值。

最终的 `ResolvedStageLayout.safeArea` 是这两个矩形的交集。如果上下或左右黑边已经吸收了某侧的 CSS 安全区域内边距，该内边距就不会继续压缩逻辑舞台的安全区域。
Web 渲染器从元素读取 CSS 安全区域值时，会先在布局解析前将其归一化到当前渲染器容器。因此，完全嵌入在设备安全矩形内的渲染器拿到的设备内边距为 0，而全屏渲染器则会收到正常的视口内边距。

设备安全区域换算：

```ts
effectiveLeftCss = max(0, cssSafeArea.left - viewportX)
effectiveRightCss = max(0, cssSafeArea.right - (containerWidth - viewportX - viewportWidth))
effectiveTopCss = max(0, cssSafeArea.top - viewportY)
effectiveBottomCss = max(0, cssSafeArea.bottom - (containerHeight - viewportY - viewportHeight))

logicalInsets = {
  left: effectiveLeftCss / scale,
  right: effectiveRightCss / scale,
  top: effectiveTopCss / scale,
  bottom: effectiveBottomCss / scale,
}
```

DPR 不会影响 DOM 布局，因为 DOM 投影使用 CSS 像素。渲染器会暴露 `devicePixelRatio`、`physicalScale` 以及物理视口尺寸，供需要物理像素的 Canvas/WebGL/视频处理与截图流程使用。

移动端浏览器工具栏、软键盘、屏幕旋转和显示缩放都可能改变有效视口，但不会改变游戏状态。除了 `ResizeObserver` 之外，Web 渲染器还必须订阅共享的 `observeStageViewportEnvironment()` 辅助函数；它会监听 `window.resize`、`orientationchange` 和 `visualViewport.resize/scroll`，并重新执行同一套布局解析流程。

UI 布局和自定义渲染器可以使用以下 CSS 变量：

- `--qua-layout-safe-x`、`--qua-layout-safe-y`、`--qua-layout-safe-width`、`--qua-layout-safe-height`：最终逻辑安全矩形。
- `--qua-layout-safe-center-x`、`--qua-layout-safe-center-y` 及其 `*-px` 变体：用于默认主体站位的安全区域中心点。
- `--qua-layout-safe-inset-top/right/bottom/left`：以逻辑舞台像素表示的有效设备安全区域内边距。
- `--qua-layout-css-safe-inset-top/right/bottom/left`：以 CSS 像素表示的原始 CSS 安全区域内边距。
- `--qua-layout-device-pixel-ratio` 和 `--qua-layout-physical-scale`：物理像素元数据。

## 舞台平面

官方 Web 渲染器将缩放后的逻辑舞台划分为稳定的投影平面：

- `.qua-stage-scene`：完整逻辑舞台，受舞台/镜头运动和舞台不透明度影响。
- `.qua-stage-scene-content`：位于 `.qua-stage-scene` 内的全舞台场景内容；背景和出血美术渲染在此层。
- `.qua-stage-subject`：位于 `.qua-stage-scene` 内的全舞台前景主体内容；默认角色站位使用解析后的安全区域中心，而显式指定的角色 `x/y` 仍为逻辑舞台坐标，显式百分比字段则保持基于百分比的制作值。
- `.qua-stage-plane`：完整逻辑舞台，不受镜头运动影响；用于屏幕特效、场景转场以及需要覆盖整个视口的实现节点。
- `.qua-stage-safe`：定位到 `ResolvedStageLayout.safeArea`；对话框、选项、菜单、回看和重要 UI 默认渲染在此层。
- `.qua-stage-overlay`：位于 `.qua-stage-safe` 之上的完整逻辑舞台，不受镜头运动影响；用于超出安全区域边界的全舞台 UI 浮层与页面过渡。
- `.qua-screen-plane`：拟合逻辑舞台之外的外层渲染器容器平面；用于视口级外壳、黑边背景、运行环境守卫与预挂载加载层。

这意味着背景可以铺满整个固定舞台，而主要的可读与可交互内容默认落在安全区域内。已注册的共享 QUI 浮层在完整逻辑舞台上排版，也可按需设置 `surface.safeAreaAnchor`（在 `aspectSafeArea` 内取归一化坐标 `[x, y]`，范围 `[0, 1]`），使该锚点跟随 `ResolvedStageLayout.safeArea` 的设备安全区内边距平移，在 Web、各场景宿主与 Native 上表现一致。CSS `env(safe-area-inset-*)` 仍只由渲染器辅助函数读取；游戏投影代码应当使用解析后的逻辑安全区域变量或平面结构，而不是直接读取设备 CSS。

## 坐标空间

逻辑舞台坐标系是唯一面向游戏的默认坐标系：

- 原点在 `.qua-stage` 的左上角。
- `x` 轴向右为正，`y` 轴向下为正。
- `layout.height` 为基准逻辑高度。
- 逻辑宽度由固定的 `layout.aspectRatio` 推导得出。
- 除非 API 明确指定其他单位，否则背景、角色、特效、镜头和动画的数值位置均为逻辑舞台像素。
- CSS 像素、设备像素、`clientX/clientY`、`vw/vh` 和 DOM 矩形都属于渲染器本地值，在进入管线负载或引擎维护的投影前，必须在渲染器边界完成换算。

客户端坐标到逻辑坐标换算：

```ts
containerX = clientX - containerRect.left
containerY = clientY - containerRect.top
viewportX = containerX - resolved.viewportX
viewportY = containerY - resolved.viewportY
logicalX = viewportX / resolved.scale
logicalY = viewportY / resolved.scale
```

逻辑坐标到客户端坐标换算：

```ts
clientX = containerRect.left + resolved.viewportX + logicalX * resolved.scale
clientY = containerRect.top + resolved.viewportY + logicalY * resolved.scale
```

请使用 `@quajs/render-core` 提供的 `clientPointToStageLogical()` 和 `stageLogicalToClientPoint()`（由 `@quajs/renderer-web` 重新导出供 Web 渲染器与插件使用，由 `@quajs/renderer-scene` 在 Cocos/Godot/Unity 上复用，并由 `quajs_wgpu_renderer` 在 Rust 侧对应实现）。

## 设备示例

| 容器尺寸 | 预设 | 固定比例 | 视口 | 逻辑舞台 | 缩放 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `1600x1000` | landscape | `16:9` | `1600x900`，居中于 `y=50` | `1920x1080` | `0.8333` | 完整场景，上下留黑边。 |
| `2560x1080` | landscape | `16:9` | `1920x1080`，居中于 `x=320` | `1920x1080` | `1` | 超宽容器采用左右留黑边。 |
| `360x780` | portrait | `9:19.5` | `360x780` | `1080x2340` | `0.3333` | 常见手机参考比例，刚好铺满容器。 |
| `360x840` | portrait | `9:19.5` | `360x780`，居中于 `y=30` | `1080x2340` | `0.3333` | 修长屏幕手机采用上下留黑边。 |
| `375x667` | portrait | `9:19.5` | 约 `307.85x667`，居中于 `x=33.58` | `1080x2340` | `0.2850` | 较短屏幕手机采用左右留黑边，不裁剪画面。 |
| `360x780`，DPR `3`，CSS 安全内边距上/下 `30/15` | portrait | `9:19.5` | `360x780` | `1080x2340` | `0.3333`，物理缩放 `1` | 最终安全区域为宽高比安全区域与逻辑上/下内边距 `90/45` 的交集。 |

## 包边界规则

- `@quajs/render-core` 负责通用的布局投影契约、`resolveStageLayout`、`clientPointToStageLogical`、`stageLogicalToClientPoint` 以及事件负载单位。
- `@quajs/engine` 负责维护选定的布局投影，不得依赖 Web API 或测量得到的屏幕尺寸。
- `@quajs/plugin-*` 包必须将数值形式的位置/尺寸/动画值视为逻辑舞台像素，除非其 API 明确指定了其他单位。
- `@quajs/script-compiler` 应将脚本坐标降级为相同的逻辑单位，不应推断 CSS 或设备像素。
- `@quajs/renderer-web` 在 `@quajs/render-core` 布局辅助函数之上负责 Web 视口环境监听、CSS 安全区域读取、DOM 平面投影以及 CSS 变量输出。
- `@quajs/renderer-vue`、`@quajs/renderer-react` 和 `@quajs/renderer-svelte` 复用 `@quajs/renderer-web` 的辅助函数，且只暴露只读投影与用户意图动作。
- `@quajs/renderer-scene`（Cocos、Godot、Unity）复用 `@quajs/render-core` 的布局与命中测试辅助函数，`quajs_wgpu_renderer` 则在 Rust 侧实现一致的固定宽高比适配与安全区域交集计算。

## 测试要求

对坐标敏感的功能应覆盖以下测试场景：

- 固定的横屏和竖屏场景比例；
- 上下和左右黑边（letterboxing）场景；
- 仅由渲染器父容器尺寸变化触发的 resize，而非浏览器视口变化；
- 至少一个竖屏手机参考尺寸（例如 `360x780`）；
- 至少一个 CSS 安全区域与 DPR 组合用例；
- 当渲染器布局依赖容器尺寸时的移动端视口环境变化；
- 当功能会发出坐标事件时的指针或命中测试换算；
- 重要 UI 在跨设备保持稳定时的安全区域行为。
