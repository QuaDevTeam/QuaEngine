# 背景过渡效果

`@quajs/plugin-background` 在替换已有背景时默认执行 300 ms 交叉淡入淡出（crossfade）。如需立即切换可传入 `transition: { type: 'instant' }`；首个背景只执行准备并直接显示，不触发替换动画。

- **合成规则**：Web 与原生端都会先按各自编排的不透明度将整幅画面合成完整，再按时间轴进度混合预乘 RGBA，既保持不透明画面的遮盖度，也保留镂空透明素材原有的透明度。其他渲染器可直接消费数值图层轨道。
- **抢占打断与图层变更**：当整幅背景的淡入淡出被新过渡接替时，系统会先将当前采样到的不透明度转移给退场画面再启动下一段计时；反向切回同一张 CG 时也会从当前采样不透明度起步。整幅背景替换期间请求的图层修改，会在目标背景正式生效时一并应用。
- **存读档结算**：通过背景插件的跳转钩子，从存档恢复进行中的淡入淡出或 CG 隐藏时会直接落定到引擎持有的目标状态，并释放内部过渡播放实例。
- **分组着色器叠加**：在常规叠化（dissolve）过渡期间，作用于多层背景组（`background:root`）的原生着色器会全程作用在合成后的整体结果上。

在准备阶段，引擎会发布准备令牌（preparation token）与目标状态，同时保持旧画面可见：

- **资源准备与 `background/ready`**：Web 端会按包作用域解析并锁定进场图片的 object URL（防止准备期间被提前回收）并完成解码；交互式原生宿主则在受限工作线程中解码、预乘、生成 mipmap 并上传纹理。准备就绪后渲染器通过管线返回 `background/ready`，引擎随即启动常规动画时间轴，时间轴最后一帧的采样状态会一直保留到目标背景正式写回投影为止。每次准备流程独立维护自己的进度轨道，并在交接完成后移除。
- **视频与封面就绪约定**：原生视频解码器需为每个参与过渡的背景视频发布首帧纹理；配置为仅渲染封面图（poster-only）的宿主则在封面图上传就绪后返回确认。
- **中断与异常处理**：打断准备阶段会保留原画面，打断播放阶段则会以已准备好的目标画面为起点开始下一次替换。资源缺失、着色器报错或准备超时都会使 API 返回失败（reject）并保留旧背景；清空背景、新请求接替或资源包驱逐均会取消过期的在途任务。

## 可复用的数值过渡定义

```ts
import { defineBackgroundTransition } from '@quajs/plugin-background'

export const drift = defineBackgroundTransition({
  type: 'custom',
  duration: 600,
  easing: 'ease-in-out',
  incoming: {
    opacity: [{ offset: 0, value: 0 }, { offset: 1, value: 1 }],
    x: [{ offset: 0, value: 80 }, { offset: 1, value: 0 }],
    scale: [{ offset: 0, value: 1.04 }, { offset: 1, value: 1 }],
    'composition.filter.blur': [{ offset: 0, value: 6 }, { offset: 1, value: 0 }],
  },
  outgoing: {
    opacity: [{ offset: 0, value: 1 }, { offset: 1, value: 0 }],
  },
})
```

`offset` 为归一化时间（0–1）。轨道支持 opacity、x/y、scale、rotation、blur、brightness、contrast、saturate、grayscale、sepia、hueRotate 和 invert。rotation 与 hueRotate 单位为度，几何属性与 blur 使用逻辑舞台单位。opacity 数值会与画面原本编排的不透明度相乘，其余属性均为绝对值。单个关键帧上的缓动会覆盖定义级别的默认缓动。省略的一侧默认使用不透明度渐变；显式提供的一侧仅包含所指定的轨道。

## 自定义着色器

一个定义中需要同时提供面向 WebGL 2 的 GLSL ES 3.0 与面向原生 wgpu 的 WGSL。这样既能保持单一可序列化的编排定义，又能在各平台使用对应的着色器语言。两份源码各自只需定义 `transition(uv)`，不要包含版本声明、顶点/片元入口点或绑定声明。

```ts
export const wipe = defineBackgroundTransition({
  type: 'shader',
  duration: 650,
  shader: {
    params: [0.04, 0, 0, 0],
    glsl: `vec4 transition(vec2 uv) {
      float amount = smoothstep(uv.x - params.x, uv.x + params.x, progress);
      return mix(sampleFrom(uv), sampleTo(uv), amount);
    }`,
    wgsl: `fn transition(uv: vec2<f32>) -> vec4<f32> {
      let amount = smoothstep(uv.x - params.x, uv.x + params.x, progress);
      return mix(sampleFrom(uv), sampleTo(uv), amount);
    }`,
  },
})
```

两种语言都会暴露 `sampleFrom(uv)`、`sampleTo(uv)`、`progress` 和 `params`（四个有限浮点数）。UV 归一化到逻辑舞台空间，原点在左上角。采样值和返回颜色均为预乘 RGBA。着色器源码可以实现 UV 偏移、噪声/溶解、翻页形变或任意其他片元计算。需确保起止端点分别返回退场和进场画面。着色器定义和数值轨道是二选一的过渡模式，使用着色器时逐像素变换完全由着色器自身负责。

Web 端使用着色器需要 WebGL 2；若上下文不支持或编译报错，准备阶段会直接失败，不会静默替换为其他效果。当 `KHR_parallel_shader_compile` 可用时，Web 端会轮询异步编译；缺少该扩展的驱动在编译着色器期间可能会阻塞。默认淡入淡出和数值过渡走常规渲染器，不依赖 WebGL。原生端的着色器编译在交互渲染帧线程之外执行，并缓存一份已编译完成的定义；离屏截图与固定帧比对模式则同步完成编译准备。原生子树合成器负责提供已合成好的进场与退场画面，使角色、UI 等其余场景图层不受转场着色器影响；Web 端则将准备好的背景图层渲染到输入纹理中。原生视频图层在整个准备、动画与结算期间，都会依据原始播放槽、资源和资源包标识保留其解码器实例。

着色器接收到的每幅画面，都是在各图层按其 CSS 包含块（containing box）完成布局后的结果。百分比尺寸跟随父容器计算；缩放和旋转遵循编排的变换原点，默认 object position 将媒体居中放置在自身盒模型内。滤镜先于遮罩生效。光栅遮罩支持 alpha 与 luminance 模式、定位、固有或显式尺寸，以及双轴独立平铺。静态输入画面只准备一次。Web DOM 和 Vue 渲染器会在视图刷新、临时过渡图层 ID 切换以及最终交接过程中保留对应的视频元素，WebGL 直接从这些播放器中采样当前已解码帧。当两个图层使用同一文件时，通过播放槽和资源源区分独立播放器。默认交叉淡入淡出在 Web 端使用带 `plus-lighter` 的隔离 DOM 分组，在原生端使用双图混合器。自定义数值过渡则遵循各独立图层轨道。

运行 `node scripts/native-render-audit/background-transitions.mjs --web-only` 可将着色器起止帧与 Chromium CSS 像素做对比。运行 `node scripts/native-render-audit/background.mjs --offscreen` 可针对同一套 Demo 资源获取 Chromium 与 wgpu 的成对离屏截图。离屏报告附带对比滑块和分场景容差。

## QuaScript

可将复用的定义写在 TypeScript 模块中，然后在脚本块内导入：

```qs
<script setup lang="ts">
import { drift, wipe } from './background-transitions'
</script>

@SetBackground('backgrounds/room.webp', { transition: drift })
Narrator: The room comes into focus.

@SetBackground('backgrounds/street.webp', {
  transition: { ...wipe, duration: 800, shader: { ...wipe.shader, params: [0.08, 0, 0, 0] } }
})
Narrator: A line of light moves across the street.
```

`@BackgroundTransition(definition)` 可将自定义定义应用到当前画面。原有的位置参数显隐写法（`'fade-in'`/`'fade-out'`、时长、缓动）仍然保留。该机制不涉及语法扩展，也不会在渲染器侧修改游戏状态。

动态内容中的过渡定义随受信任的 QPK 脚本模块分发。资源引用保留其包来源信息；临时投影在过渡完成前会同时保护两个背景的包依赖。不要加载散落的着色器文件，也不要引入独立的渲染器事件总线。

## 验证

运行 background、animation、render-core、Web/Vue 和原生桥接的测试与类型检查。原生测试覆盖排队图片的取消、着色器编译失败和背景合成。`node scripts/native-render-audit/background-transitions.mjs` 会通过 Web 插件检查真实 Chrome WebGL 像素、延迟资源准备与回滚，再在三个进度点抓取原生 GPU 截图。原生二进制必须启用 `native-window,native-audio-rodio,hermes-aot` 特性构建；`--web-only` 参数会跳过原生截图。GPU 回读证据与操作系统可见窗口验收、宏观帧耗时测量相互独立。
