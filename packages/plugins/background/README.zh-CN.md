# @quajs/plugin-background

QuaEngine 的背景投影插件，提供图片背景、视频背景、分层背景、背景过渡、CG 叠层及 QuaScript 装饰器。

本插件负责写入引擎持有的背景投影状态；Web、Native wgpu 与各场景宿主渲染器（Cocos、Godot 与 Unity）据此绘制背景、视频与合成图层，本身不维护背景状态。

跨包设计说明见[背景合成与动画](../../../docs/design/background-composition-animation.zh-CN.md)。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { BackgroundPlugin } from '@quajs/plugin-background'

const engine = new QuaEngine()
const background = new BackgroundPlugin()

engine.use(background)
await engine.init()
```

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/background`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/background`（场景宿主；Native wgpu 直接在 Rust 侧消费 `view.background`）。

## 图片与视频背景

```ts
await background.setBackground('bg/station-night.jpg', {
  fit: 'cover',
  origin: 'center center',
  transition: { type: 'fade', duration: 400 },
})

await background.setVideoBackground('rain-loop.webm', {
  loop: true,
  muted: true,
  fit: 'cover',
})

await background.clearBackground()
```

## 默认与自定义背景过渡

替换图片时，默认在新资源准备就绪后执行 300 ms 的交叉淡入淡出，准备期间旧图片会保持显示。使用 `transition: { type: 'instant' }` 可立即切换；也可以导入 `defineBackgroundTransition` 编写可复用的切入/切出关键帧及自定义 GLSL/WGSL 着色器。QuaScript 同样可通过 `@SetBackground(asset, { transition })` 传入这些过渡定义与着色器参数。

关于数值属性、着色器采样与 uniform、取消机制、运行时包归属及校验规则，请参见[背景转场](../../../docs/design/background-transitions.zh-CN.md)。

## 分层背景与舞台任意位置放置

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

await background.setLayeredBackground([], {
  fit: 'cover',
  transition: { type: 'crossfade', duration: 500 },
})
await background.addLayer({
  id: 'fog',
  assetName: 'fx/fog.png',
  opacity: 0.55,
  zIndex: 20,
  composition: {
    blendMode: 'screen',
    filter: { blur: 4 },
    mask: { assetName: 'fx/fog-mask.png' },
  },
})
await background.transitionLayer('fog', {
  type: 'fade-out',
  duration: 300,
})
```

除非选项显式声明了其他单位，否则图层坐标与尺寸一律使用逻辑舞台单位，以左上角为原点（横屏预设为 1920 × 1080）。使用不同 ID 可叠加多张图层，复用已有 ID 则会替换对应图层。这些图层属于背景合成层，位于角色层之后，绘制顺序由 `zIndex` 决定。新增或清空图层不会影响原有的图片/视频底图；调用 `clearBackground()` 则会一并清除全部背景内容。在截图模式下，这些场景图层仍保持可见。

QuaScript 支持相同的图层配置项：

```qs
@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', zIndex: 10 })
Narrator: A letter rests on the desk.

@RemoveBackgroundLayer('letter')
Narrator: She puts it away.
```

## CG 叠层

```ts
await background.showCgOverlay('cg/unit7-memory.jpg', {
  duration: 500,
  zIndex: 80,
})

await background.hideCgOverlay({ duration: 350 })
```

CG 叠层以投影图层建模，具体是遮盖角色层还是与角色层共存，由其 z-order（层级顺序）决定。

## 为背景与放置图层添加动画

在调用 `engine.init()` 之前先注册 `@quajs/plugin-animation` 提供的 `AnimationPlugin`。`@quajs/plugin-background/animation` 既提供作用于 `background:main` 的背景运动预设（如 `kenBurns()`），也提供针对单个放置图层 `backgroundLayer:<id>` 的 `createBackgroundMotionTimeline()`：

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import {
  createBackgroundMotionTimeline,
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

位置与数值尺寸均采用逻辑舞台单位，旋转角度单位为度（deg），不透明度范围为 0–1。常规动画控制能力均适用（包括 `pause`、`resume`、`seek`、`stop`、播放倍速与循环），命名时间轴也可将 `self` 绑定到 `backgroundLayer:letter`。默认的 `commit: 'final'` 会在动画结束时把终态值写回引擎状态，同时保留底图与其他图层。向 `playTimeline` 传入第二个参数 `{ wait: true }` 可在当前步骤内等待动画结束；不传则可在动画播放期间继续推进对话。进入截图模式时 UI 会隐藏，而这些场景动画仍会继续播放。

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

## QuaScript 装饰器

本包通过 `@quajs/plugin-background/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@SetBackground('bg/station-night.jpg', { transition: { type: 'fade', duration: 400 } })
Narrator: The station returns as a blue outline.

@BackgroundLayer('fog', 'fx/fog.png', { opacity: 0.5, zIndex: 20 })
Narrator: Static pools around the platform.

@ShowCgOverlay('cg/unit7-memory.jpg', { duration: 500 })
Narrator: A recovered frame fills the screen.

@HideCgOverlay({ duration: 350 })
```

包含的装饰器有 `@SetBackground`、`@ClearBackground`、`@VideoBackground`、`@SetLayeredBackground`、`@BackgroundLayer`、`@RemoveBackgroundLayer`、`@ClearBackgroundLayers`、`@BackgroundTransition`、`@BackgroundLayerTransition`、`@ShowCgOverlay` 和 `@HideCgOverlay`。

## 运行时包

当资源引用来自运行时包时，背景投影会保留包来源信息。卸载运行时包时会移除归属该包的背景与图层。如果该包只是修改了不归其所有的背景或为其添加了图层，则会撤销这些改动并保留背景。
