# 背景合成与动画

本设计规范定义了 QuaEngine 如何将固定比例的逻辑舞台适配到不同尺寸的容器中，以及如何投影多层背景。

## 职责归属

- 引擎视图投影持有布局和背景状态。
- `@quajs/plugin-background` 通过引擎 API 写入背景投影状态。
- `@quajs/plugin-animation` 持有时间轴播放和当前活跃的动画投影。
- 渲染器只读取投影状态与活跃动画并执行绘制，本地仅保留平台相关的瞬态实现资源（例如 Web 端的 DOM 引用、object URL、`ResizeObserver` 与 `requestAnimationFrame` 句柄，或 Native 与场景宿主侧的 GPU 纹理缓存和节点租约）。

## 自适应舞台

`view.layout` 是舞台布局的唯一权威状态。`layout.aspectRatio` 固定场景宽高比；渲染器在实测宿主容器内按该比例完整容纳画面并居中视口，未匹配的空间填充黑边。`layout.minAspectRatio` 与 `layout.maxAspectRatio` 仅用于描述支持的内容边距，不会改变场景比例或逻辑宽度。

默认预设：

- `landscape`：固定 1920x1080（16:9）场景，居中保留 16:10 的内容安全宽度。
- `portrait`：固定 1080x2340（9:19.5）场景，居中保留 9:21 的内容安全宽度。

基础逻辑高度为 `layout.height`，逻辑宽度为 `layout.height * layout.aspectRatio`。缩放比例为 `min(containerWidth / logicalWidth, containerHeight / layout.height)`。关键 UI 应放置在安全区域内，背景和特效则可使用完整的固定舞台区域。尺寸变化不得裁剪场景、拓宽逻辑坐标系或改变叙事状态。

渲染器向主题作者暴露 `--qua-layout-width`、`--qua-layout-height` 以及安全区域相关的 CSS 变量。结构定位内置在官方渲染器中，不依赖可选的主题样式。官方 Web 渲染器将满幅背景放在 `.qua-stage-scene-content`，将受镜头变换影响的前景主体放在 `.qua-stage-subject`，将全屏特效放在 `.qua-stage-plane`，并将需要保证可读性与可交互性的 UI 放在 `.qua-stage-safe`。完整的坐标系与安全区域规范见 [移动端渲染适配](mobile-rendering-adaptation.zh-CN.md)。

## 背景投影

单图、视频和多层背景共用同一套投影描述：

- `fit`：CSS object-fit 适配行为。
- `origin`：变换原点（transform origin）。
- `width` / `height`：传数值时在所有目标平台上均表示逻辑舞台像素（logical px）；传原始 CSS 长度字符串仅适用于 Web DOM 渲染器。
- `x` / `y` / `scale` / `rotation` / `opacity`：逻辑舞台空间下的变换属性。
- `composition.blendMode`：对应 CSS `mix-blend-mode`。
- `composition.filter`：CSS 滤镜投影。
- `composition.mask`：CSS 遮罩投影；指定资源名时通过资源运行时解析。

多层背景中，每个图层默认占满整个舞台区域。图片层和视频层的尺寸计算与变换行为一致。背景切换时的切入/切出过渡轨道与自定义 GLSL/WGSL 转场着色器约定见 [背景转场](background-transitions.zh-CN.md)。

## 动画目标

背景动态效果仅通过 `@quajs/plugin-animation` 表达：

- `background:main`：整个背景投影。
- `backgroundLayer:<layerId>`：单个背景图层。

常用数值属性路径：

- `x`
- `y`
- `width`
- `height`
- `scale`
- `rotation`
- `opacity`
- `composition.filter.blur`
- `composition.filter.brightness`
- `composition.filter.contrast`
- `composition.filter.saturate`
- `composition.filter.hueRotate`
- `composition.filter.grayscale`
- `composition.filter.sepia`
- `composition.filter.invert`

`fit`、`origin`、`composition.blendMode` 和 `composition.mask.*` 等离散属性路径应使用 `step` 或 `discrete` 插值模式。

## 编写示例

```ts
await setLayeredBackgroundWithEngine(engine, [{
  id: 'sky',
  assetName: 'sky.png',
  fit: 'cover',
  zIndex: 0,
}, {
  id: 'fog',
  assetName: 'fog.png',
  zIndex: 10,
  opacity: 0.6,
  composition: {
    blendMode: 'screen',
    filter: { blur: 4 },
    mask: { assetName: 'fog-mask.png', mode: 'alpha' },
  },
}])
```

```ts
await playTimelineWithEngine(engine, {
  duration: 3000,
  tracks: [{
    target: 'background:main',
    property: 'scale',
    keyframes: [{ at: 0, value: 1 }, { at: 3000, value: 1.12 }],
  }, {
    target: 'backgroundLayer:fog',
    property: 'x',
    keyframes: [{ at: 0, value: 0 }, { at: 3000, value: 80 }],
  }],
})
```

QuaScript 装饰器使用对象形式的参数选项：

```qs
@SetBackground('room.png', { fit: 'cover', origin: 'center center' })
@BackgroundLayer('fog', 'fog.png', {
  zIndex: 20,
  opacity: 0.6,
  composition: { blendMode: 'screen', filter: { blur: 4 } }
})
```
