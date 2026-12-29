# @quajs/plugin-animation

面向引擎侧视觉投影的跨插件时间轴动画 API。该插件可驱动角色、背景、分层背景、UI 及特效目标的动画，同时保持游戏状态归属引擎，不把状态控制权交给渲染器。

各渲染器只读取动画投影数据；涉及位置与尺寸的属性统一在逻辑舞台坐标系内插值。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { AnimationPlugin } from '@quajs/plugin-animation'

const engine = new QuaEngine()
const animation = new AnimationPlugin()

engine.use(animation)
await engine.init()
```

如果同时安装了 `@quajs/plugin-settings`，`ANIMATION_SETTINGS_SCOPE`（`'@quajs/plugin-animation'`）会注册开发者校验开关 `strictAdapters`（默认 `false`，目标或目标适配器缺失时仅告警一次而不抛错）。

## 时间轴模型

```ts
await animation.playTimeline({
  id: 'bg-push',
  duration: 1200,
  tracks: [
    {
      target: 'background:main',
      property: 'scale',
      keyframes: [
        { at: 0, value: 1 },
        { at: 1200, value: 1.08, easing: 'easeOutCubic' },
      ],
    },
    {
      target: 'character:unit7',
      property: 'opacity',
      keyframes: [
        { at: 0, value: 0 },
        { at: 300, value: 1 },
      ],
    },
  ],
})
```

内置目标选择器包括 `background:main`、`backgroundLayer:<layerId>`、`character:<id>`、`stage:main`、`camera:main`、`dialogue:main`、`choices:main`、`choice:<id>`、`ui:<id>`、`effect:<id>`、`audioBus:<bus>` 与 `audioTrack:<trackId>`（以及 `richText:*` 选择器）。

对于 `fit`、`origin`、`composition.blendMode` 这类离散字段，应使用 `step` 或 `discrete` 插值方式。

## WGSL 图层着色器动画

可直接调用 `animation.playLayerShader(shader, timing)`，也可通过 `defineLayerShaderAnimation` 创建可复用的着色器时间轴并交给 `playTimeline` / `playTimelineWithEngine` 执行。在 Native wgpu 渲染器上，着色器会在目标子树绘制完成后采样其像素，并由时间轴统一控制延迟、缓动、播放方向、循环次数、进度跳转、暂停与恢复。（若外部 Runtime QPK 模块需在 Native 宿主调用 `playLayerShaderWithEngine`，请在宿主的 `jsHelperModules['@quajs/plugin-animation']` 中导出该函数。）

```ts
import { defineLayerShaderAnimation, playTimelineWithEngine } from '@quajs/plugin-animation'

const desaturate = defineLayerShaderAnimation({
  target: { kind: 'node', overlay: 'menu', id: 'card' },
  wgsl: `fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = sampleLayer(uv);
    let gray = dot(c.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    return vec4(mix(c.rgb, vec3<f32>(gray), progress), c.a);
  }`,
}, { duration: 600, easing: 'ease-in-out' })
await playTimelineWithEngine(engine, desaturate, { wait: true })
```

| 目标类型  | 作用范围                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `plane`   | 完整的 `scene`、`subject`、`stage`、`safe`、`overlay` 或 `screen` 渲染通道。QuaUI 绘制在 `screen` 通道上。 |
| `group`   | 按 ID 指定的现有合成组，例如分层背景对应的 `background:root`。                                             |
| `element` | 按 ID 指定的单个绘制元素，例如 `background:layer:fog`。                                                    |
| `node`    | 通过 overlay 和节点 ID 定位的 QuaUI 元素及其全部已绘制子节点。                                             |

着色器会接收到以左上角为原点的归一化 UV、`sampleLayer(uv)` 返回的预乘 RGBA、归一化进度 `progress`，以及最多四个可选数值参数 `params`。作用于同一目标的多个效果按声明顺序执行。默认填充模式会在播放结束时释放效果；设置 `fill: 'forwards'` 可保留终帧状态，之后调用 `stopAnimationWithEngine(engine, playback.id)` 手动释放。QuaUI 的 TSX 与 Rust 节点也支持静态 `shaders` 配置。DOM 渲染器仅支持现有的双图 GLSL 背景过渡，通用 WGSL 图层效果需要原生 wgpu 后端。

## 可复用动画

```ts
import {
  defineAnimation,
} from '@quajs/plugin-animation'

await animation.registerAnimation(defineAnimation({
  id: 'fade-in',
  duration: 300,
  tracks: [{
    target: 'self',
    property: 'opacity',
    keyframes: [{ at: 0, value: 0 }, { at: 300, value: 1 }],
  }],
}))

const playback = await animation.playAnimation('fade-in', {
  bindings: { self: 'character:heroine' },
})
```

运行时包与宿主可以注册相同的动画 id。调用时优先播放调用方自己的定义，其次是宿主的定义，最后是其他包中最新注册的定义。当运行时包停用（`onRuntimePackageDeactivate`）或卸载（`onRuntimePackageUnload`）时，插件会自动停止并清理归属或依赖该包的活跃播放实例与动画定义。

本包同时导出视觉小说常用动作集 `visualNovelMotionPresets`（`characterEnter`、`characterExit`、`characterHop`、`characterBreath`、`characterBlink`、`stageShake`、`stageFlash`、`stageFade`、`dialogueTransition`、`choicesStagger`、`backgroundCrossfade`）。

## 播放控制 API

```ts
await animation.pause(playback.id)
await animation.resume(playback.id)
await animation.seek(playback.id, 180)
await animation.wait(playback.id)
await animation.stop(playback.id)
// 也可按目标选择器或动画定义 ID 停止/等待：
// await animation.stop('character:heroine', 'fade-in')
```

## QuaScript 装饰器

本包通过 `@quajs/plugin-animation/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@AnimationTimeline(600)
@Key('character:unit7', 'opacity', 0, 0)
@Key('character:unit7', 'opacity', 600, 1)
Narrator: Unit-7 steps out of the noise.
```

包含的装饰器有 `@DefineAnimation`、`@AnimationTimeline`、`@Key` 和 `@PlayAnimation`。

## 背景运动辅助函数

`@quajs/plugin-background/animation` 提供了如 `kenBurns()` 等预设，返回标准的动画时间轴。这些辅助函数同样经由本插件执行，不会另建第二套动画系统。

详见[背景合成与动画](../../../docs/design/background-composition-animation.zh-CN.md)。
