# @quajs/plugin-background

QuaEngine 的背景投影插件，提供图片背景、视频背景、分层背景、背景过渡、CG 叠层及 QuaScript 装饰器。

本插件写入引擎持有的背景投影状态；渲染器包负责将该状态投影到 DOM、视频或图像图层，本身不持有背景状态。

跨包设计说明见 `docs/design/background-composition-animation.md`。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { BackgroundPlugin } from '@quajs/plugin-background'

const engine = new QuaEngine()
const background = new BackgroundPlugin()

engine.use(background)
await engine.init()
```

渲染器入口：

- `@quajs/renderer-web/plugins/background`
- `@quajs/renderer-vue/plugins/background`
- React / Svelte 渲染器包中对应的预设封装

## 在舞台任意位置放置图片

```ts
await background.setBackground('backgrounds/room.webp')
await background.addLayer({
  id: 'letter',
  assetName: 'inserts/letter.png',
  x: 320,
  y: 180,
  width: 480,
  height: 320,
  fit: 'contain',
  rotation: -6,
  opacity: 0.9,
  zIndex: 10,
})
await background.updateLayer('letter', { x: 700 })
await background.removeLayer('letter')
```

坐标与尺寸均使用逻辑舞台单位，以左上角为原点（横屏预设为 1920 × 1080）。使用不同 ID 可叠加多张图片，复用已有 ID 则会替换对应图片。这些图片属于背景合成层，位于角色层之后，图层顺序由 `zIndex` 决定。新增或清空图层不会影响原有的图片/视频底图；调用 `clearBackground()` 则会一并清除全部背景内容。在截图模式下，这些场景图片仍保持可见。

QuaScript 支持相同的配置项：

```qs
@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', zIndex: 10 })
Narrator: A letter rests on the desk.

@RemoveBackgroundLayer('letter')
Narrator: She puts it away.
```

## 为放置的图片添加动画

在调用 `engine.init()` 之前先注册 `@quajs/plugin-animation` 提供的 `AnimationPlugin`。每张放置的图片都对应一个名为 `backgroundLayer:<id>` 的动画目标：

```ts
import { createBackgroundMotionTimeline } from '@quajs/plugin-background/animation'

await background.addLayer({
  id: 'letter',
  assetName: 'inserts/letter.png',
  x: 320,
  y: 180,
  width: 480,
  height: 320,
  fit: 'contain',
})
const playback = await animation.playTimeline(createBackgroundMotionTimeline('backgroundLayer:letter', [
  { at: 0, x: 320, y: 180, width: 480, height: 320, scale: 1, rotation: -6, opacity: 0 },
  { at: 800, x: 700, y: 260, width: 600, height: 400, scale: 1.1, rotation: 0, opacity: 1, easing: 'easeOutCubic' },
], { duration: 800 }))
await animation.wait(playback.id)
```

位置与数值尺寸均采用逻辑舞台单位，旋转角度单位为度（deg），不透明度范围为 0–1。常规动画控制能力均适用，包括 `pause`、`resume`、`seek`、`stop`、播放倍速与循环。命名时间轴可将 `self` 绑定到 `backgroundLayer:letter`。默认的 `commit: 'final'` 会在动画结束时把终态值写回引擎状态，同时保留底图与其他图层。将 `{ wait: true }` 作为 `playTimeline` 的第二个参数可在当前步骤内等待动画结束；不传则可在动画播放期间继续推进对话。进入截图模式时 UI 会隐藏，而这些场景动画仍会继续播放。

同时启用背景与动画装饰器时的 QuaScript 写法：

```qs
@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', opacity: 0 })

@AnimationTimeline(800, true)
@Key('backgroundLayer:letter', 'x', 0, 320)
@Key('backgroundLayer:letter', 'x', 800, 700, 'easeOutCubic')
@Key('backgroundLayer:letter', 'opacity', 0, 0)
@Key('backgroundLayer:letter', 'opacity', 800, 1)
Narrator: The letter slides into view.
```

## 图片与视频背景

```ts
await background.setBackground('images/bg/station-night.jpg', {
  fit: 'cover',
  origin: 'center center',
  transition: { type: 'fade', duration: 400 },
})

await background.setVideoBackground('video/rain-loop.webm', {
  loop: true,
  muted: true,
  fit: 'cover',
})

await background.clearBackground()
```

## 分层背景

```ts
await background.setLayeredBackground([], {
  fit: 'cover',
  transition: { type: 'crossfade', duration: 500 },
})

await background.addLayer({
  id: 'fog',
  assetName: 'images/fog.png',
  opacity: 0.55,
  zIndex: 20,
  composition: {
    blendMode: 'screen',
    filter: { blur: 4 },
    mask: { assetName: 'images/fog-mask.png' },
  },
})

await background.transitionLayer('fog', {
  type: 'fade-out',
  duration: 300,
})
```

除非选项中显式声明了其他单位，否则图层坐标与动画数值一律使用逻辑舞台单位。

## CG 叠层

```ts
await background.showCgOverlay('images/cg/unit7-memory.jpg', {
  duration: 500,
  zIndex: 80,
})

await background.hideCgOverlay({ duration: 350 })
```

CG 叠层以投影图层建模，具体是遮盖角色层还是与角色层共存，由其 z-order（层级顺序）决定。

## 动画子入口

`@quajs/plugin-background/animation` 提供背景运动预设，返回标准的 `@quajs/plugin-animation` 时间轴。

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import {
  kenBurns,
} from '@quajs/plugin-background/animation'

const animation = new AnimationPlugin()
engine.use(animation)
await engine.init()

await animation.playTimeline(kenBurns({
  target: 'background:main',
  duration: 4000,
  to: 1.12,
  x: 40,
}))
```

## QuaScript 装饰器

本包通过 `@quajs/plugin-background/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@SetBackground('images/bg/station-night.jpg', { transition: { type: 'fade', duration: 400 } })
Narrator: The station returns as a blue outline.

@BackgroundLayer('fog', 'images/fog.png', { opacity: 0.5, zIndex: 20 })
Narrator: Static pools around the platform.
```

包含的装饰器有 `@SetBackground`、`@ClearBackground`、`@VideoBackground`、`@SetLayeredBackground`、`@BackgroundLayer`、`@RemoveBackgroundLayer`、`@ClearBackgroundLayers`、`@BackgroundTransition` 和 `@BackgroundLayerTransition`。

## 运行时包

当资源引用来自运行时包时，背景投影会保留包来源信息。卸载运行时包时会移除归属该包的背景与图层。如果该包只是修改了不归其所有的背景或为其添加了图层，则会撤销这些改动并保留背景。

## 默认与自定义背景过渡

替换图片时，默认在新资源准备就绪后执行 300 ms 的交叉淡入淡出，准备期间旧图片会保持显示。使用 `transition: { type: 'instant' }` 可立即切换；也可以导入 `defineBackgroundTransition` 编写可复用的切入/切出关键帧及自定义 GLSL/WGSL 着色器。QuaScript 同样可通过 `@SetBackground(asset, { transition })` 传入这些过渡定义与着色器参数。

关于数值属性、着色器采样与 uniform、取消机制、运行时包归属及校验规则，请参见[背景过渡设计](../../../docs/design/background-transitions.md)。
