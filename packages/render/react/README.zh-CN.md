# @quajs/renderer-react

QuaEngine 的无状态 React 渲染器适配器。它负责挂载共享的 `@quajs/renderer-web` DOM 宿主，将引擎持有的视图快照投影到 React Context 与 Hooks 中，并通过 `@quajs/pipeline` 发送用户意图。

React 代码可以持有 ref、Portal、Hook 局部状态和清理句柄，但不得持有剧情、存读档、背包、设置、音频或推进状态。

## 基本用法

```tsx
import { QuaRenderer } from '@quajs/renderer-react'
import { createVisualNovelRendererPlugins } from '@quajs/renderer-react/plugins/preset'

export function App({ engine, assets }) {
  return (
    <QuaRenderer
      pipeline={engine.getPipeline()}
      assets={assets}
      initialView={engine.getViewState()}
      plugins={createVisualNovelRendererPlugins()}
    />
  )
}
```

## Hooks

```tsx
import {
  useQuaRenderer,
  useQuaRendererSnapshot,
  useQuaView,
  useRendererActions,
} from '@quajs/renderer-react'

function Overlay() {
  const view = useQuaView()
  const actions = useRendererActions()
  const snapshot = useQuaRendererSnapshot()
  const context = useQuaRenderer()

  return <button onClick={() => actions?.advance()}>Advance</button>
}
```

这些 Hook 仅暴露只读投影与渲染器意图动作。

## 子节点插槽

`QuaRenderer` 可以通过 Portal 将 React 子节点挂载到 Web 渲染器的舞台平面中，默认平面为 `safe`。

```tsx
<QuaRenderer
  pipeline={pipeline}
  assets={assets}
  plugins={createVisualNovelRendererPlugins()}
>
  {({ view, actions }) => (
    <button data-qua-input-ignore onClick={() => actions.requestUiOpen('menu')}>
      Menu
    </button>
  )}
</QuaRenderer>
```

需要将子节点挂载到特定舞台平面时，可设置 `childrenPlane="scene" | "subject" | "plane" | "safe"`。

## 功能插件子入口

React 功能子入口是 `@quajs/renderer-web/plugins/*` 的薄封装，会将插件 ID 重命名为 `@quajs/renderer-react/<feature>`，并重新导出 Web 投影模型辅助工具。

可用入口：

- `@quajs/renderer-react/plugins/achievement`
- `@quajs/renderer-react/plugins/audio`
- `@quajs/renderer-react/plugins/background`
- `@quajs/renderer-react/plugins/backlog`
- `@quajs/renderer-react/plugins/character`
- `@quajs/renderer-react/plugins/choices`
- `@quajs/renderer-react/plugins/core`
- `@quajs/renderer-react/plugins/dialogue`
- `@quajs/renderer-react/plugins/effects`
- `@quajs/renderer-react/plugins/fonts`
- `@quajs/renderer-react/plugins/gallery`
- `@quajs/renderer-react/plugins/input`
- `@quajs/renderer-react/plugins/shared`
- `@quajs/renderer-react/plugins/preset`
- `@quajs/renderer-react/plugins/scene`
- `@quajs/renderer-react/plugins/settings`
- `@quajs/renderer-react/plugins/sprite`
- `@quajs/renderer-react/plugins/ui`
- `@quajs/renderer-react/save-preview`

`plugins/shared` 与 `save-preview` 以 React 包名重新导出共享的 Web 辅助 API。DOM 宿主已自动安装 Web 存档预览截图能力。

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

纯渲染（render-only）UI 浮层与 UI 场景可通过 `ui.renderOnlySurfaces` 预设选项注册 React 组件。引擎在浮层配置或 `scene` 上指定 `renderMode: 'render-only'` 以及可序列化的 `surface.key`，再调用 `showUI()` 将其打开；对应的 React 组件会收到 `elementId`、`overlay`、可选的 `scene`、`surface`、`view` 和 `actions`。

## 运行时边界

- 共享的 DOM 布局、Object URL 管理、动画投影和 WebAudio 逻辑保留在 `@quajs/renderer-web` 中。
- React 子入口不应重复实现 Web 运行时行为。
- 渲染器插件可以管理瞬态 DOM 资源，但不得成为权威状态的持有者。
