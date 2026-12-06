# @quajs/renderer-vue

QuaEngine 的无状态 Vue 渲染器。渲染器负责将通过 `@quajs/pipeline` 接收到的视图状态投影到界面；它不持有游戏状态，也不要求在浏览器本地运行引擎实例。

## 运行时结构

`QuaRenderer` 需要接入以下属性：

- `pipeline`：逻辑层与渲染层之间唯一的通信通道。
- `assets`：浏览器侧资源运行时，用于将投影中的资源名解析为 Object URL。
- `initialView`：可选的首帧投影。后续投影更新应通过 `LogicToRenderEvents.VIEW_UPDATE` 到达。
- `plugins`：可选的渲染器功能插件，例如输入、字体、背景、立绘、角色、特效、对白、选项、音频、场景、UI、设置、回看、画廊与成就。

```vue
<template>
  <QuaRenderer
    :pipeline="pipeline"
    :assets="assets"
    :initial-view="initialView"
    :plugins="rendererPlugins"
  />
</template>
```

## 完整浏览器初始化

下面的示例展示了浏览器渲染器如何通过管线通信，同时从 CDN 或独立资源服务器域名加载资源。

```ts
// src/main.ts
import type { QuaViewProjection } from '@quajs/render-core'
import { createWebAssetRuntime } from '@quajs/assets-web'
import { Pipeline } from '@quajs/pipeline'
import { createFlowControlProjection } from '@quajs/render-core'
import { QuaRenderer } from '@quajs/renderer-vue'
import { createVisualNovelRendererPlugins } from '@quajs/renderer-vue/plugins/preset'
import { createApp, h } from 'vue'

const ASSET_ORIGIN = import.meta.env.VITE_QUA_ASSET_ORIGIN || 'https://assets.example.com/my-game'
let bootProgress = 0

const assets = await createWebAssetRuntime({
  // loadBundle('main.qpk') 会解析为：
  // https://assets.example.com/my-game/bundles/main.qpk
  endpoint: `${ASSET_ORIGIN}/bundles`,
  locale: 'default',
  enableCache: true,
  web: {
    databaseName: 'MyGameAssets',
  },
  initialBundles: ['main.qpk', 'shared.qpk'],
  onProgress: ({ bundleIndex, bundleCount, progress }) => {
    bootProgress = (bundleIndex + progress) / bundleCount
  },
})

const pipeline = new Pipeline({
  // 当引擎运行在远端时，在此安装传输插件，
  // 例如用于转发管线事件的 WebSocket/SSE 桥接插件。
  plugins: [],
})

const initialView: QuaViewProjection = {
  characters: [],
  dialogue: { visible: false, text: '' },
  choices: [],
  ui: { visible: true },
  flowControl: createFlowControlProjection(),
  effects: [],
  animations: [],
  plugins: {
    audio: {
      revision: 0,
      unlocked: false,
      buses: {
        master: { gainDb: 0 },
        bgm: { gainDb: 0 },
        voice: { gainDb: 0 },
        sfx: { gainDb: 0 },
        ambient: { gainDb: 0 },
      },
      voices: [],
      sfx: [],
      ambients: [],
    },
  },
}

createApp({
  render: () => h(QuaRenderer, {
    pipeline,
    assets,
    initialView,
    plugins: createVisualNovelRendererPlugins(),
  }),
}).mount('#app')
```

完成上述配置后，投影里的资源名会从已加载的资源包中查找：

```ts
const projectedView = {
  background: { mode: 'image', assetName: 'classroom.png' },
  characters: [{ id: 'Alice', name: 'Alice', visible: true, sprite: 'alice.png' }]
}
```

Vue 渲染器会调用 `assets.getAsset('images', 'classroom.png')` 或 `assets.getAsset('characters', 'alice.png')`，创建浏览器 Object URL，并在清理时释放它们。

## 功能插件子入口

Vue 功能子入口适配自共享的 `@quajs/renderer-web/plugins/*` 投影层，并在需要的位置补充 Vue 组件与组合式函数封装。

可用入口：

- `@quajs/renderer-vue/plugins/achievement`
- `@quajs/renderer-vue/plugins/audio`
- `@quajs/renderer-vue/plugins/background`
- `@quajs/renderer-vue/plugins/backlog`
- `@quajs/renderer-vue/plugins/character`
- `@quajs/renderer-vue/plugins/choices`
- `@quajs/renderer-vue/plugins/core`
- `@quajs/renderer-vue/plugins/dialogue`
- `@quajs/renderer-vue/plugins/effects`
- `@quajs/renderer-vue/plugins/fonts`
- `@quajs/renderer-vue/plugins/gallery`
- `@quajs/renderer-vue/plugins/input`
- `@quajs/renderer-vue/plugins/shared`
- `@quajs/renderer-vue/plugins/preset`
- `@quajs/renderer-vue/plugins/scene`
- `@quajs/renderer-vue/plugins/settings`
- `@quajs/renderer-vue/plugins/sprite`
- `@quajs/renderer-vue/plugins/ui`
- `@quajs/renderer-vue/save-preview`

`plugins/shared` 暴露了 Vue 渲染器的意图、浮层与动画辅助函数，`save-preview` 则以 Vue 包名重新导出共享的 Web 存档槽预览缓存与数据源类型。`QuaRenderer` 会自动安装 Web 存档预览截图能力。

视觉小说预设的插件顺序为：

`input`、`fonts`、`background`、`sprite`、`character`、`effects`、`dialogue`、`choices`、`audio`、`scene`、`ui`、`settings`、`backlog`、`gallery`、`achievement`。

## 输入

默认视觉小说预设包含 `@quajs/renderer-vue/plugins/input`，它是 `@quajs/renderer-web/plugins/input` 的薄适配层。它负责将键盘、指针和手柄输入映射为语义化渲染器命令，先发出 `RenderToLogicEvents.USER_INPUT_COMMAND`，再调用 `USER_ADVANCE` 或流程控制请求等既有意图动作。它不存储游戏状态，也不决定剧情推进。

可通过预设选项禁用或自定义输入：

```ts
const plugins = createVisualNovelRendererPlugins({
  input: {
    gamepad: false,
    bindings: [
      { source: 'keyboard', code: 'KeyN', command: 'advance', preventDefault: true },
    ],
  },
})

const pluginsWithoutInput = createVisualNovelRendererPlugins({ input: false })
```

指针点击推进会自动过滤按钮、表单控件、选项、浮层、设置、回看以及带有 `data-qua-input-ignore` 标记的元素。指针载荷元数据由共享的 Web 渲染器辅助函数换算为逻辑舞台坐标。

## 纯渲染 UI Surface

Vue 应用可以通过 UI 预设选项注册纯渲染（render-only）浮层或 UI 场景组件。引擎侧投影保持可序列化，具体组件代码归属宿主渲染器：

```ts
const RainCanvasOverlay = defineComponent({
  props: ['elementId', 'overlay', 'scene', 'surface', 'view'],
  setup(props) {
    return () => h('canvas', {
      'class': 'rain-canvas',
      'data-overlay': props.elementId,
    })
  },
})

const plugins = createVisualNovelRendererPlugins({
  ui: {
    renderOnlySurfaces: {
      'fx/rain-canvas': RainCanvasOverlay,
    },
  },
})
```

通过 `engine.showUI('rain', { renderMode: 'render-only', interactive: false, surface: { key: 'fx/rain-canvas' } })` 可打开浮层，通过 `engine.showUI('rainScene', { scene: { id: 'system:rain', presentation: 'scene', renderMode: 'render-only', interactive: false, surface: { key: 'fx/rain-canvas' } } })` 可打开完整 UI 场景。未注册的 key 会输出告警并渲染空根节点，而不会显示默认面板外壳。

## 设置表单

`@quajs/renderer-vue/plugins/settings` 将 `@quajs/plugin-settings` 的投影渲染为 Schema 驱动的设置面板。它消费 `view.plugins.settings`，依据投影中的 JSON Schema 与 UI 提示生成控件，并通过共享管线发出 `settings/update_request`、`settings/reset_scope_request` 和 `settings/reset_all_request`。默认视觉小说预设已包含该插件；通过 UI 浮层流程打开通用的 `settings` 浮层即可显示。

默认表单使用浏览器原生控件，并提供稳定的语义化钩子：`.qua-settings-field-main`、`.qua-settings-field-copy`、`.qua-settings-field-control`、`.qua-settings-control`，以及字段上的 `data-settings-control/type/readonly/invalid` 属性。Vue 应用可以通过 `QuaSettingsLayer` 或 `QuaSettingsForm` 上的插槽替换任意局部区域：`form-header`、`form-actions`、`scope`、`scope-header`、`group`、`group-header`、`field`、`field-label`、`field-description`、`field-control`、`field-errors` 和 `control`。插槽参数暴露投影数据以及 `update`、`resetScope`、`resetAll`、`close` 等意图辅助方法；渲染器仍只发送意图，不持有设置状态。Reka UI、Radix Vue 或项目内设计系统控件等框架组件库应通过这些插槽或 `customControls` 接入，而不要成为渲染器包的硬依赖。

## 舞台与背景投影

`QuaRenderer` 和 `QuaStage` 内置了自适应宽高比区间的舞台功能结构。可选的 SCSS 入口只负责视觉样式，舞台的定位、缩放和裁剪并不依赖它们。

`QuaStage` 复用了 Web 渲染器的平面辅助工具：

- `.qua-stage-scene`：包裹受镜头变换影响的场景投影。
- `.qua-stage-scene-content`：渲染铺满舞台的背景与场景美术。
- `.qua-stage-subject`：渲染角色等前景主体内容。默认角色站位以解析后的安全区域中心为基准；显式 `x/y` 仍表示逻辑舞台坐标，显式百分比字段仍按百分比创作值处理。
- `.qua-stage-plane`：渲染不受镜头运动影响的全舞台特效与转场。
- `.qua-stage-safe`：在 `ResolvedStageLayout.safeArea` 内渲染对白、选项、回看与 UI 浮层。

默认横屏布局在 16:10 到 16:9 之间自适应。默认竖屏布局以 9:19.5 手机屏幕为基准，在 9:21 到 9:16 之间自适应，使常见移动屏幕可以无黑边铺满。

背景组件复用了 `@quajs/renderer-web` 的投影辅助工具，因此图片、视频和分层背景的适应模式（fit）、原点（origin）、变换（transform）、透明度、混合模式（blend）、滤镜（filter）和遮罩（mask）语义与原生 DOM 渲染器完全一致。

Vue 渲染器代码应通过 `QuaStage` 和共享组合式函数复用 `@quajs/renderer-web` 的布局、坐标与视口环境工具，而不要重复编写视口或指针坐标计算。

`QuaStage` 还会将移动端 CSS 安全区域内边距和 `devicePixelRatio` 传递给共享的 Web 布局解析器。这些值仅影响导出的安全区域变量和物理像素元数据，DOM 投影依然使用 CSS 像素。

跨包完整设计见 `docs/design/mobile-rendering-adaptation.md` 与 `docs/design/background-composition-animation.md`。

## 渐进式资源包加载

启动阶段可以先加载必需的首批资源包，后续章节资源包再通过同一个 `loadBundle()` API 按需拉取：

```ts
let chapterProgress = 0

await assets.loadBundle('chapter-2.qpk', {
  onProgress: (loaded, total) => {
    chapterProgress = total > 0 ? loaded / total : 0
  },
})
```

## 配合 Vite 的开发模式

本地开发时，推荐直接使用 Vite 资源 VFS 辅助函数：

```ts
import { createViteDevAssetRuntime } from '@quajs/assets-web'

const assets = await createViteDevAssetRuntime({
  hmr: import.meta.hot,
  web: {
    databaseName: 'MyGameAssets',
  },
})
```

`@quajs/vite-plugin` 会挂载开发期资源路由，并将文件变更转发为 `qua-assets:update`。`QuaRenderer` 会监听本地 `assets` 运行时的 `asset:changed` 事件，修改图片或音频后无需刷新浏览器即可热重载。

## 音频自动播放

Vue 音频插件将实际播放委托给 `@quajs/renderer-web/audio`。当 `view.plugins.audio` 中包含正在播放的 BGM、语音、音效或环境音投影时，它会自动尝试解锁 WebAudio。如果浏览器拦截了自动播放，播放会保持挂起，不会上报引擎音频错误，并在下一次触发已配置的用户交互事件后恢复播放。

可通过 `createAudioRendererPlugin({ autoUnlock: false })` 关闭自动尝试，或传入 `unlockEvents` 自定义触发解锁的手势事件。

在 `vite.config.ts` 中：

```ts
import { quaEngine } from '@quajs/vite-plugin'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    ...quaEngine({
      assetBundling: {
        source: 'assets',
        devVfs: true,
        devVfsBase: '/@qua-assets',
      },
    }),
  ],
})
```

## 清单与散文件资源域名

如果浏览器渲染器需要通过资源清单加载散文件，而非打包好的 `.qpk`，可以配置对应的提供者域名：

```ts
import { createDevVfsProvider, createWebAssetRuntime } from '@quajs/assets-web'

const ASSET_ORIGIN = 'https://assets.example.com/my-game'

const assets = await createWebAssetRuntime({
  provider: createDevVfsProvider({
    // 必须返回 AssetManifest JSON 对象。
    manifestUrl: `${ASSET_ORIGIN}/manifest.json`,
    // 清单中的相对 record.path 会基于该基础 URL 解析。
    assetBaseUrl: `${ASSET_ORIGIN}/files/`,
  }),
  locale: 'default',
  web: {
    databaseName: 'MyGameAssets',
  },
})
```

清单示例：

```json
{
  "version": "1",
  "provider": "cdn",
  "assets": [
    {
      "id": "cdn:default:images:classroom.png",
      "bundleName": "cdn",
      "name": "classroom.png",
      "type": "images",
      "locale": "default",
      "path": "images/classroom.png",
      "mimeType": "image/png"
    },
    {
      "id": "cdn:default:characters:alice.png",
      "bundleName": "cdn",
      "name": "alice.png",
      "type": "characters",
      "locale": "default",
      "path": "characters/alice.png",
      "mimeType": "image/png"
    }
  ]
}
```

像 `https://cdn.example.com/assets/bg.png` 这样的绝对 `path` 会直接使用；相对 `path` 则会基于 `assetBaseUrl` 进行解析。

## 底层资源 API

如果需要手动控制生命周期，可以绕过 `createWebAssetRuntime()`，直接调用底层运行时接口：

```ts
import { createWebAssets } from '@quajs/assets-web'

let bootProgress = 0

const assets = createWebAssets({
  endpoint: 'https://assets.example.com/my-game/bundles',
  web: { databaseName: 'MyGameAssets' },
})

await assets.initialize()
await assets.loadBundle('main.qpk', {
  onProgress: (loaded, total) => {
    bootProgress = total > 0 ? loaded / total : 0
  },
})
```

`initialize()` 会打开浏览器存储、初始化当前提供者并启动提供者监听器。大多数应用代码直接选用 `createWebAssetRuntime()` 或 `createViteDevAssetRuntime()` 即可，不必自行管理初始化流程。

## 远端引擎流程

当引擎部署在服务端时，浏览器端只需运行渲染器侧服务：

```ts
const pipeline = new Pipeline({
  plugins: [
    // 你的管线传输插件负责转发：
    // - 逻辑 -> 渲染事件，特别是 LogicToRenderEvents.VIEW_UPDATE
    // - 渲染 -> 逻辑意图，例如 RenderToLogicEvents.USER_ADVANCE
  ],
})
```

浏览器渲染器通过管线事件接收完整的视图投影，从不直接读取或修改引擎与 store 的状态。

## CORS 注意事项

资源域名必须允许来自渲染器源站的浏览器拉取请求。资源服务器至少需要配置包含游戏站点源站的 `Access-Control-Allow-Origin` 策略。如果需要携带凭据，请同时配置 `Access-Control-Allow-Credentials`，并在 `createWebAssets({ web: { fetcher } })` 中传入自定义 `fetcher`。

```ts
const assets = createWebAssets({
  endpoint: 'https://assets.example.com/my-game/bundles',
  web: {
    fetcher: (url, init) => fetch(url, { ...init, credentials: 'include' }),
  },
})
```

## 样式

渲染器不会自动引入视觉 CSS，请按需显式导入可选样式：

```ts
import '@quajs/renderer-vue/styles/base.scss'
import '@quajs/renderer-vue/styles/default.scss'
```
