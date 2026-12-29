# @quajs/renderer-svelte

Stateless Svelte renderer adapter for QuaEngine. It mounts the shared `@quajs/renderer-web` DOM host through a Svelte action, exposes Svelte stores for renderer snapshots, and emits user intents through `@quajs/pipeline`.

Svelte code may own DOM actions, stores, component refs, and cleanup handles. It must not own narrative, save/load, inventory, settings, audio, or progression state.

## Basic Usage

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

## Host And Stores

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

`createQuaRendererStore(host)` (aliased as `createQuaRendererSnapshotStore(host)`) exposes framework-neutral `@quajs/renderer-web` snapshots. Use it for readonly UI projection and route mutations through renderer actions or pipeline intents.

## Feature Plugin Subentries

Svelte feature subentries are thin wrappers over `@quajs/renderer-web/plugins/*`. They rename plugin ids to `@quajs/renderer-svelte/<feature>` and re-export Web projection model helpers.

Available subentries under `@quajs/renderer-svelte`:

- `./plugins/core`, `./plugins/shared`, `./plugins/preset`: plugin contracts, re-exported Web helper APIs, and the visual-novel preset (`input`, `fonts`, `background`, `sprite`, `character`, `effects`, `dialogue`, `choices`, `audio`, `scene`, `ui`, `settings`, `backlog`, `gallery`, `achievement`).
- `./plugins/<feature>`: `achievement`, `asset-loading`, `audio`, `background`, `backlog`, `character`, `choices`, `dialogue`, `effects`, `embed`, `fonts`, `gallery`, `input`, `live2d`, `scene`, `settings`, `spine`, `sprite`, `ui`.
- `./save-preview`: re-exports the shared Web save-slot preview cache and data-source types under the Svelte package name (the DOM host installs Web save-preview capture automatically).

## Preset Order

`createVisualNovelRendererPlugins()` composes the visual-novel preset in the feature order listed above (matching Vue and Web).

Disable input with:

```ts
const plugins = createVisualNovelRendererPlugins({ input: false })
```

Or customize it:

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

Render-only UI overlays and UI scenes can register Svelte-style factories through the `ui.renderOnlySurfaces` preset option. The engine opens them with `showUI()` using `renderMode: 'render-only'` plus a serializable `surface.key` on either the overlay config or `scene`; the factory receives the root `HTMLElement` plus projection context, including optional `scene`, and can return a `destroy` cleanup.

## Runtime Boundaries

- Shared DOM layout, object URL handling, animation projection, and WebAudio behavior stay in `@quajs/renderer-web`.
- Svelte subentries should not duplicate Web runtime behavior.
- Renderer plugins may manage transient DOM resources but must not become authoritative state owners.
