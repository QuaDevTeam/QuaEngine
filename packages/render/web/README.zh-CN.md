# @quajs/renderer-web

QuaEngine 的框架无关 Web 渲染器运行时。

本包负责各 Web 渲染器共用的浏览器侧实现细节：

- 通过 `QuaWebRendererController` 接入管线生命周期
- 基于 `@quajs/pipeline` 的渲染器意图动作
- 面向 `@quajs/assets` 的 Object URL 加载与释放
- 动画投影辅助工具
- 键盘、指针和手柄设备的渲染器输入命令映射
- `@quajs/renderer-web/plugins/*` 下的可选原生 DOM 投影层
- `@quajs/renderer-web/audio` 下的 WebAudio 运行时原语与渲染器控制器
- 兼容 React `useSyncExternalStore` 的外部 store 适配器

`@quajs/renderer-vue`、`@quajs/renderer-react`、`@quajs/renderer-svelte` 等框架渲染器都应构建在本包之上，而不要重复实现 Web 运行时逻辑。控制器本身不持有任何游戏状态：它只消费引擎持有的视图投影，并向外发送用户意图事件。

## 子入口

| 入口                                                     | 职责                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@quajs/renderer-web`                                    | 框架无关控制器、意图动作、投影辅助函数、资源 URL 句柄、DOM 渲染器外壳及共享 Web 运行时工具                                                                                                                                                                                            |
| `./dom`、`./framework-host`                              | 原生 DOM 渲染器外壳（`QuaWebDomRenderer`），以及供 Vue、React、Svelte 适配层复用的生命周期宿主                                                                                                                                                                                        |
| `./input`                                                | 框架无关输入控制器及默认键盘、指针与手柄绑定                                                                                                                                                                                                                                          |
| `./audio`                                                | `WebAudioAudioRuntime`、`WebAudioRendererController`、`getWebAudioPlaybackEntries`、空间与房间声学辅助函数（`createRoomImpulse`、`createSpatialNodes`、`updateSpatialNodes`），并在当前语音停止或被替换时将旧音源脱离主链平滑淡出，避免截断爆音                                       |
| `./qui`                                                  | 可选的共享 QuaUI DOM surface 与浮层宿主（`createQuiWebSurface`、`createQuiWebOverlayHost`）                                                                                                                                                                                           |
| `./skin`、`./react`、`./devtools`                        | 九宫格 UI 皮肤样式辅助函数、无 React 依赖的 `useSyncExternalStore` 适配桥接，以及编辑器预览检查器钩子                                                                                                                                                                                 |
| `./save-preview`、`./save-preview-capture`               | 存档槽缩略图 URL 缓存辅助工具，以及由 DOM 宿主自动安装的舞台截图响应器                                                                                                                                                                                                                |
| `./plugins/core`、`./plugins/shared`、`./plugins/preset` | DOM 插件契约、共享样式与浮层定位工具，以及视觉小说 DOM 预设（`input`、`fonts`、`background`、`sprite`、`character`、`effects`、`dialogue`、`choices`、`audio`、`scene`、`ui`、`settings`、`backlog`、`gallery`、`achievement`）                                                       |
| `./plugins/<feature>`                                    | 独立 DOM 投影插件：`achievement`、`asset-loading`（`mountAssetLoadingScene`）、`audio`、`background`、`backlog`、`character`、`choices`、`dialogue`、`effects`、`embed`、`fonts`、`gallery`、`input`、`live2d`、`platform-guard`、`pwa`、`scene`、`settings`、`spine`、`sprite`、`ui` |

设置 DOM 插件默认渲染浏览器原生表单控件，并提供稳定的样式钩子：`.qua-settings-field-main`、`.qua-settings-field-copy`、`.qua-settings-field-control`、`.qua-settings-control`，以及字段级的 `data-settings-control/type/readonly/invalid` 属性。在框架无关的 DOM 宿主中，可通过 `renderCustomControl` 渲染自定义控件；各框架适配器可以在同一份投影之上叠加插槽，同时不会让渲染器成为设置状态的权威持有者。Radix、Reka UI 或项目内设计系统控件等组件库集成应放在应用代码或适配器包中，而不是作为 `@quajs/renderer-web` 的硬依赖。

## 渲染器输入

`createInputWebRendererPlugin()` 和 `createRendererInputController()` 将瞬态 Web 输入映射为语义化渲染器命令。输入层不持有游戏状态，也不决定剧情推进。它会先发出 `RenderToLogicEvents.USER_INPUT_COMMAND` 供审计或插件观察，再为内置命令调用既有的渲染器动作，例如 `USER_ADVANCE`、`FLOW_CONTROL_START_SKIP_REQUEST` 或 `FLOW_CONTROL_START_FAST_FORWARD_REQUEST`。

默认键盘绑定：

- `Enter`、`Space`、`ArrowLeft`、`ArrowRight`、`PageDown`：推进（advance）
- 按住 `ControlLeft` / `ControlRight`：开始/停止跳过（skip）
- 按住 `KeyF`：开始/停止快进（fast-forward）
- `KeyA`：切换自动播放（auto）
- `ArrowUp` / `ArrowDown`：瞬态选项导航命令
- `Escape`：UI 取消命令

默认指针绑定会将 `.qua-stage` 内的主按键点击映射为 `advance`。点击按钮、表单控件、链接、选项、浮层、设置、回看以及标记了 `data-qua-input-ignore` 的元素会被忽略，避免操作 UI 控件时误触剧情推进。已被 QuaUI 节点消费的滚轮事件或指针松开操作（例如 `onWheel` 或拖拽结束）同样不会触发输入绑定。指针元数据通过 `clientPointToStageLogical()` 计算，携带逻辑 `x/y` 坐标。

默认手柄绑定将 `A/Cross` 映射为确认选项或推进，`B/Circle` 映射为 UI 取消，方向键上/下映射为选项导航命令，按住右肩键映射为快进，按住右扳机键映射为跳过，Start/Menu 键映射为打开 UI 菜单。手柄轮询仅在渲染器本地运行，并在输入控制器销毁时停止。

可通过预设选项自定义或禁用输入：

```ts
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'

const plugins = createVisualNovelWebRendererPlugins({
  input: {
    gamepad: false,
    bindings: [
      { source: 'keyboard', code: 'KeyN', command: 'advance', preventDefault: true },
    ],
  },
})

const pluginsWithoutInput = createVisualNovelWebRendererPlugins({ input: false })
```

## 纯渲染 UI Surface

纯渲染（render-only）UI surface 复用引擎持有的通用 UI 投影，但不附带默认的面板、标题栏或关闭按钮外壳。通过 `engine.showUI()` 打开，并为 `surface.key` 注册对应的宿主渲染工厂：

```ts
const plugins = createVisualNovelWebRendererPlugins({
  ui: {
    renderOnlySurfaces: {
      'fx/rain-canvas': ({ document, surface }) => {
        const canvas = document.createElement('canvas')
        canvas.dataset.density = String(surface.props?.density)
        return canvas
      },
    },
  },
})

await engine.showUI('rain', {
  renderMode: 'render-only',
  interactive: false,
  surface: { key: 'fx/rain-canvas', props: { density: 0.7 } },
})
```

如果整个 UI 场景只用于挂载一个渲染器组件，可将同样的投影配置放在 `scene` 上：

```ts
await engine.showUI('rainScene', {
  scene: {
    id: 'system:rain',
    presentation: 'scene',
    renderMode: 'render-only',
    interactive: false,
    surface: { key: 'scene/rain-canvas', props: { density: 0.9 } },
  },
})
```

渲染器只接收可序列化的投影数据。Runtime QPK 可以指定 `surface.key` 和 `surface.props`，而实际的 DOM、前端框架或 Cocos 工厂仍由宿主应用预先注册。若未找到对应注册项，会输出告警并渲染空根节点，而不会回退到菜单或设置面板 UI。

## 来自 Runtime QPK 的渲染器插件

传入 `runtimePluginLoader` 即可加载 Runtime QPK 公布的渲染器插件。资源包激活时执行插件的 `setup()`，卸载时执行其清理函数。插件还可以声明 `layers`，在资源包激活期间与内置图层一同绘制。Vue 支持 DOM 图层和 Vue 组件图层，React 与 Svelte 支持 DOM 图层。

图层通过上下文绑定资源，绑定在下一次渲染之前有效：

- `bindAssetUrl(element, type, name, attribute?, targetPackageId?)` 直接设置元素属性。
- `watchAssetUrl(type, name, onChange, targetPackageId?)` 只回报 URL。

两者都只在对应资源变化时重新加载。挂载或卸载无关的资源包，不会影响当前的画面、音乐和已打出的文字。

`setPipeline()` 是异步方法，应等待其完成后再通过新管线发送事件。

## 舞台与背景投影

原生 DOM 渲染器内部会构建自适应宽高比区间的舞台结构。`.qua-renderer`、`.qua-stage-frame`、`.qua-stage-viewport` 和 `.qua-stage` 的功能性定位不依赖可选的主题 CSS。

舞台内容按投影平面分层：

- `.qua-stage-scene`：对全舞台场景内容应用舞台/镜头运动。
- `.qua-stage-scene-content`：承载铺满舞台的背景与场景美术。
- `.qua-stage-subject`：承载角色等前景主体内容。默认角色站位以解析后的安全区域中心为基准；显式 `x/y` 仍表示逻辑舞台坐标，显式百分比字段仍按百分比创作值处理。
- `.qua-stage-plane`：承载不随镜头变换的全舞台屏幕特效与转场。
- `.qua-stage-safe`：定位到 `ResolvedStageLayout.safeArea`，承载对白、选项、回看与 UI 浮层。
- `.qua-stage-overlay`：位于 `.qua-stage-safe` 之上并覆盖整个逻辑舞台，承载不受安全区域裁切限制的全舞台 UI 界面与页面过渡。
- `.qua-screen-plane`：覆盖等比缩放后的逻辑舞台外围视口容器，用于视口级外壳、黑边背景、运行环境守卫与加载层。

默认横屏布局在 16:10 到 16:9 之间自适应。默认竖屏布局以 9:19.5 手机屏幕为基准，在 9:21 到 9:16 之间自适应，使常见移动屏幕可以无黑边铺满。

共享布局计算、指针坐标换算与移动端视口变化监听请使用 `resolveStageLayout`、`clientPointToStageLogical`、`stageLogicalToClientPoint` 和 `observeStageViewportEnvironment`。除非字段明确声明为浏览器/客户端原始单位，管线载荷中的坐标均应使用逻辑舞台坐标。

移动端 CSS 安全区域内边距和 `devicePixelRatio` 是布局解析时的渲染器本地输入。安全区域内边距会从 CSS 像素换算为逻辑舞台像素，再与宽高比安全区域求交集。DPR 仅作为物理像素元数据暴露给 Canvas、WebGL 或截图路径，不会改变 DOM 的 CSS 尺寸。

Live2D 与 Spine 画布（包括 `<Embed>` 中的画布）的每个位图像素对应一个屏幕像素，挂载期间会跟随舞台缩放率与 DPR 更新。驱动收到的 `width` 与 `height` 是逻辑尺寸，`devicePixelRatio` 已包含舞台缩放率。渲染器先调整画布位图，再在同一帧内调用 `resize` 和 `render`。`createSpineCanvasDriver` 搭配 `SkeletonRenderer` 时，一个骨骼单位对应一个逻辑像素；自定义 `createRenderer` 需自行按 `devicePixelRatio` 缩放 2D 上下文。

背景投影辅助工具支持图片、视频及分层背景，并统一处理适应模式（fit）、原点（origin）、变换（transform）、透明度、混合模式（blend）、滤镜（filter）和遮罩（mask）语义。运行中的背景动画由渲染器瞬态动画帧驱动刷新，而资源 Object URL 仍绑定于完整投影更新。

跨包完整设计见 `docs/design/mobile-rendering-adaptation.zh-CN.md` 与 `docs/design/background-composition-animation.zh-CN.md`。

## 页面过渡

在已注册的 QUI 浮层上将 `surface.pageTransition` 设为 `{ key: 'settings', durationMs: 220 }`。更新数值时保持 `key` 不变，页面跳转时切换 `key`。退场页面在过渡结束前处于不可交互状态并保留绘制画面；若在退场中途重新打开同一页面，淡出动画会反向恢复。宿主在首次显示、跨越加载场景或开启减少动态效果（reduced motion）时会跳过过渡动画。请将共享美术放在各自稳定的 surface 上，并将遮罩背景与面板置于透明布局容器下。

## WebAudio 自动播放

当引擎持有的音频投影包含正在播放的 BGM、语音、音效或环境音轨道时，`WebAudioRendererController` 会自动尝试解锁音频。如果浏览器允许播放且 `AudioContext` 已处于运行状态，音源会立即开始播放，并通过管线发出 `audio/unlocked`。

浏览器自动播放策略拦截会被视为正常的 Web 运行时行为，而不会上报为引擎音频错误。被拦截时，音源会保持挂起，并在下一次触发已配置的用户交互事件后开始播放。默认解锁事件为 `pointerdown`、`keydown`、`touchstart` 和 `mousedown`；如有需要，可向 `createAudioWebRendererPlugin` 或 `WebAudioRendererController` 传入 `autoUnlock: false` 或自定义 `unlockEvents` 列表。

## 实时音效

音轨的[实时音效](../../plugins/audio/README.zh-CN.md#实时音效)在音频 worklet 中运行，首次有音轨需要时才加载。worklet 是不含任何导入的单个文件 `dist/audio-effects-worklet.js`。Vite 会识别其地址并把文件复制到游戏中；如果构建工具不支持，请自行托管该文件，并向 `createAudioWebRendererPlugin`、`WebAudioRendererController` 或 `WebAudioAudioRuntime` 传入 `effectsWorkletUrl`。

worklet 需要 HTTPS 或 localhost，处理器还需要在内容安全策略中加入 [`'wasm-unsafe-eval'`](../../../docs/security/web-security.zh-CN.md#实时音效)。无法运行时，音轨按原声播放，控制台提示一次。`getWebAudioPlaybackEntries()` 会返回每条音轨的音效及其当前参数值。

## 图片资源内存

`WebAssetUrlHandle` 会按 QuaAssets 资源及其修订版本共享进行中的读取请求与 Object URL。同时最多执行 4 个字节读取任务，已过期的排队任务会被直接跳过。空闲 URL 在 250 ms 内过期，上限为 16 条且估算体积（编码字节数加 RGBA 图像字节数）不超过 32 MiB；当前可见的引用会保持固定。调用 `revoke()` 会使挂起中的结果失效；资源替换失败时会释放先前的 URL。DOM 卸载时既会断开节点引用，也会释放资源句柄。

`getWebAssetMemoryStats(assets)` 用于报告活跃/空闲 URL 数量、估算字节数以及活跃/排队中的读取数。这些仅是渲染器的瞬态实现统计，既不是浏览器或 GPU 实测内存，也不是可见媒体的硬限制。大型资源包应配合持久化 Web 字节存储使用，并通过引擎生命周期 API 挂载或卸载 QPK 资源包内容。

### 创作期角色环境光

角色插件会将 `view.background.characterLighting` 投影为可选的逐角色 SVG 材质效果。`ambient` 表示 sRGB 通道乘数；`shade.color` 表示在归一化立绘包围盒坐标下，从 `shade.from` 过渡到 `shade.to` 的渐变远端乘数。该效果会对合成后的立绘做调色，并统一还原源 alpha。配置缺失或为单位参数时不会挂载滤镜。整个过程不产生 PNG 副本、Object URL、法线贴图或渲染循环；浏览器/GPU 的滤镜离屏表面属于额外的瞬态内存，不计入资源 URL 缓存预算。

该配置应通过 `@quajs/plugin-background` 的选项进行编写，不要在渲染器里根据资源名或场景 ID 自行推断。`./plugins/character` 导出的 `characterLightingSvg` 与 `createCharacterLightingSvgElement` 同时供 Vue 适配器复用，React/Svelte 的 DOM 插件也直接复用 Web 实现。Native、Cocos、Godot 和 Unity 当前按原始色彩渲染。这属于 2D 色彩/明暗分级调色，而非深度光照或环境光遮蔽（AO）。经评审的参数档位与边界说明见 `demo/.agents/environment-lighting.md`。

## 可选的共享 QUI Surface

若需要在框架挂载前展示加载场景，可在应用根节点之外调用 `@quajs/renderer-web/plugins/asset-loading` 的 `mountAssetLoadingScene({ container, pipeline, getViewState, surface, assets })`。当共享界面包含来自独立挂载启动包的美术资源时，请传入 `assets`；在该资源包尚未就绪时保持进度与重试操作可用。挂载无关资源包不会重置已有图片 URL。隐藏加载场景时会释放其资源租约并恢复输入与焦点；销毁时请调用返回句柄的清理方法。

使用可选 QUI 入口时需安装 `@quajs/quaui`，它提供 DOM 渲染器与 surface 类型。`@quajs/renderer-web/qui` 投影的逻辑舞台 TSX/QSS 解析树与原生 WGPU 所消费的完全一致。该入口需显式按需启用，默认的 Web 插件以及自定义 Vue/React/Svelte 组件仍可正常使用。

```ts
import { createQuiWebOverlayHost } from '@quajs/renderer-web/qui'

const ui = createQuiWebOverlayHost({
  container: logicalStageOverlayElement,
  pipeline: engine.getPipeline(),
  assets: engine.getAssets(),
  surfaceKeys: ['my-game/app'],
  features: sharedFeatureSurfaces,
})
ui.update(engine.getViewState())
// 通过渲染器或管线订阅更新，卸载时调用 ui.dispose()。
```

使用 `@quajs/quaui` 编写纯组件，结合浏览器安全的 `@quajs/quaui/runtime` 和构建期 QSS 进行编译，再通过引擎持有的 UI 浮层发布解析后的根节点。设置、回看、画廊与成就的纯工厂函数从各自插件的 `/surface` 子入口导出；白名单意图解析由逻辑会话负责。完整应用示例见 `demo/src/game/ui`。

DOM 适配器支持面板、含混合样式 `<Span>` 片段与行内链接的文本、按钮、资源包图片、`<Embed>` 宿主插槽、裁剪、滚动区域、吸顶容器（sticky）与表格、文本输入框、复选框、单选框组、滑动条/下拉选择/开关控件，以及解析后的 QSS 绘制与状态样式。它会保留节点标识、共享模态与键盘焦点会话、瞬态滚动偏移、滚轮/右键菜单/双击/拖拽/尺寸变化事件转发、规范的管线载荷字段，以及带资源包来源（package-aware）的资源租约。在适配窗口的舞台中，`<Canvas>` 位图会匹配舞台缩放率与窗口 DPR，调整窗口大小或移到另一块屏幕后也会更新。请为节点使用稳定且唯一的 ID。

对于 `<Embed>`（`@quajs/quaui` 的 `Embed` / `defineQuiEmbed`，以及 `@quajs/renderer-web/plugins/live2d` 的 `Live2DEmbed` 和 `@quajs/renderer-web/plugins/spine` 的 `SpineEmbed`），可提供静态 `embeds` 映射或 `resolveEmbed` 回调（按 `src -> id -> type` 顺序解析），并在 `createQuiWebSurface`、`createQuiWebOverlayHost` 或 `createEmbedWebRendererPlugin`（`@quajs/renderer-web/plugins/embed`）上调用 `setEmbed(key, binding)` / `clearEmbeds()`，从而在不重新投影 UI 树的情况下动态切换屏幕上已绑定的元素。以上构成受支持的共享 UI 子集，而非任意完整的 CSS/HTML 或全部原生媒体原语：视频、Canvas/自定义绘制、九宫格边框与自定义着色器 surface 仍需使用各自目标平台对应的插件。浏览器的下拉选择弹窗采用系统/浏览器原生样式。本入口不会打包任何原生宿主或目标引导代码。
