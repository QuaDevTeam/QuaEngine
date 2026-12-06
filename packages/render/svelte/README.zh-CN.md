# @quajs/renderer-svelte

QuaEngine 的无状态 Svelte 渲染器适配器。它通过 Svelte action 挂载共享的 `@quajs/renderer-web` DOM 宿主，用 Svelte store 暴露渲染器快照，并通过 `@quajs/pipeline` 发送用户意图。

Svelte 代码可以持有 DOM action、store、组件 ref 和清理句柄，但不得持有剧情、存读档、背包、设置、音频或推进状态。

## 基本用法

```svelte
<script lang="ts">
  import { quaRenderer } from '@quajs/renderer-svelte'
  import { createVisualNovelRendererPlugins } from '@quajs/renderer-svelte/plugins/preset'

  export let engine
  export let assets

  const options = {
    pipeline: engine.getPipeline(),
    assets,
    initialView: engine.getViewState(),
    plugins: createVisualNovelRendererPlugins(),
  }
</script>

<div use:quaRenderer={options}></div>
```

## 宿主与 Store

```ts
import {
  createQuaRendererHost,
  createQuaRendererStore,
} from '@quajs/renderer-svelte'

const host = createQuaRendererHost(container, {
  pipeline,
  assets,
  plugins: createVisualNovelRendererPlugins(),
})

await host.mount()

const snapshot = createQuaRendererStore(host)
```

该 store 暴露的是框架无关的 `@quajs/renderer-web` 快照。请将其用于只读 UI 投影，所有状态变更请求均应通过渲染器动作或管线意图发出。

## 功能插件子入口

Svelte 功能子入口是 `@quajs/renderer-web/plugins/*` 的薄封装，会将插件 ID 重命名为 `@quajs/renderer-svelte/<feature>`，并重新导出 Web 投影模型辅助工具。

可用入口：

- `@quajs/renderer-svelte/plugins/achievement`
- `@quajs/renderer-svelte/plugins/audio`
- `@quajs/renderer-svelte/plugins/background`
- `@quajs/renderer-svelte/plugins/backlog`
- `@quajs/renderer-svelte/plugins/character`
- `@quajs/renderer-svelte/plugins/choices`
- `@quajs/renderer-svelte/plugins/core`
- `@quajs/renderer-svelte/plugins/dialogue`
- `@quajs/renderer-svelte/plugins/effects`
- `@quajs/renderer-svelte/plugins/fonts`
- `@quajs/renderer-svelte/plugins/gallery`
- `@quajs/renderer-svelte/plugins/input`
- `@quajs/renderer-svelte/plugins/shared`
- `@quajs/renderer-svelte/plugins/preset`
- `@quajs/renderer-svelte/plugins/scene`
- `@quajs/renderer-svelte/plugins/settings`
- `@quajs/renderer-svelte/plugins/sprite`
- `@quajs/renderer-svelte/plugins/ui`
- `@quajs/renderer-svelte/save-preview`

`plugins/shared` 与 `save-preview` 以 Svelte 包名重新导出共享的 Web 辅助 API。DOM 宿主已自动安装 Web 存档预览截图能力。

## 预设顺序

`createVisualNovelRendererPlugins()` 组合的功能顺序与 Vue 和 Web 一致：

`input`、`fonts`、`background`、`sprite`、`character`、`effects`、`dialogue`、`choices`、`audio`、`scene`、`ui`、`settings`、`backlog`、`gallery`、`achievement`。

禁用输入：

```ts
const plugins = createVisualNovelRendererPlugins({ input: false })
```

自定义输入：

```ts
const plugins = createVisualNovelRendererPlugins({
  input: {
    gamepad: false,
    bindings: [
      { source: 'keyboard', code: 'KeyN', command: 'advance', preventDefault: true },
    ],
  },
})
```

纯渲染（render-only）UI 浮层与 UI 场景可通过 `ui.renderOnlySurfaces` 预设选项注册 Svelte 风格的工厂函数。引擎在浮层配置或 `scene` 上指定 `renderMode: 'render-only'` 以及可序列化的 `surface.key`，再调用 `showUI()` 将其打开；工厂函数会收到根 `HTMLElement` 以及投影上下文（含可选的 `scene`），并可返回 `destroy` 清理函数。

## 运行时边界

- 共享的 DOM 布局、Object URL 管理、动画投影和 WebAudio 逻辑保留在 `@quajs/renderer-web` 中。
- Svelte 子入口不应重复实现 Web 运行时行为。
- 渲染器插件可以管理瞬态 DOM 资源，但不得成为权威状态的持有者。
