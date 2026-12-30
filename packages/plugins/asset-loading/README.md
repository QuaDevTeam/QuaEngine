# @quajs/plugin-asset-loading

**English** · [简体中文](./README.zh-CN.md)

Engine-owned asset loading scenes, retry lifecycle, GPU image prewarming, and standalone Native cold-start timing for QuaEngine. See the [Asset loading scene guide](../../../docs/content/docs/en/plugins/asset-loading.md) for full startup, opening-video, and scene-navigation patterns.

## Subpath Exports And Renderer Entries

| Subpath                                 | Purpose                                                                                                  |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@quajs/plugin-asset-loading`           | `AssetLoadingPlugin` (alias `Plugin`), `defineBootstrap`, and contract re-exports                        |
| `@quajs/plugin-asset-loading/contracts` | `AssetLoadingProjection`, `NativeStartupOptions`, and pipeline event constants                           |
| `@quajs/plugin-asset-loading/surface`   | `createAssetLoadingUiSurfaceFeature(options?)` shared QuaUI surface for Web QUI, Native, and scene hosts |

Renderer wiring: `@quajs/renderer-{web,vue,react,svelte}/plugins/asset-loading` for Web DOM/framework adapters, or `createAssetLoadingUiSurfaceFeature()` (`@quajs/plugin-asset-loading/surface`) for Web QUI, Native wgpu, and scene hosts (`@quajs/renderer-{cocos,godot,unity}/qui`).

## Core API

```ts
import { QuaEngine } from '@quajs/engine'
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const engine = new QuaEngine()
const loading = new AssetLoadingPlugin({
  nativeStartup: {
    revealAfterMs: 400,
    minVisibleMs: 450,
    handoffGraceMs: 450,
  },
})

engine.use(loading)
await engine.init()

await loading.run('Preparing chapter 2', async (report) => {
  report({ phase: 'downloading', progress: 0.4 })
  await mountChapterBundle(report)
})

await loading.prepareRenderer('Warming chapter textures', [
  { assetType: 'images', assetName: 'bg/station-dawn.webp' },
  { assetType: 'characters', assetName: 'alice/base.png' },
], async ({ presented }) => {
  if (presented) {
    // Run an optional transition when the loading screen actually reached the display.
  }
})
```

- `loading.run<T>(title, task, beforeReveal?)`: projects `view.plugins['asset-loading']` (`AssetLoadingProjection`) while `task(report)` executes. While `visible` is `true`, pipeline middleware blocks `user/*`, `choice/select`, and `ui/intent` (except `action === 'asset-loading-retry'`). Failures move to `state: 'error'` and wait for `asset-loading/retry` before re-running the idempotent task. The optional `beforeReveal(result)` callback runs outside the retry boundary and may return a `() => void` release callback invoked right after the loading overlay hides.
- `loading.prepareRenderer(title, images, onPrepared?)`: prewarms up to 12 unique local QPK images (`assetType: 'images' | 'characters'`) into GPU residency via `asset-loading/renderer-progress`, then invokes `onPrepared({ presented: boolean })`. Call it after the renderer bridge is active rather than inside a synchronous Native bootstrap export.
- `defineBootstrap({ entry, title?, loadingSurface?, prepare? })`: returns `{ surface, start(engine) }` to run optional startup preparation on the `asset-loading` system overlay layer before entering the resolved root scene.

## Native Cold Start And Cancellation

- `nativeStartup`: configures standalone Native desktop cold-start reveal policy. Pass `'skip'` to wait silently until content or an error is ready, or pass `NativeStartupOptions` (`revealAfterMs`, `minVisibleMs`, `handoffGraceMs`, and synchronous `strategy(context)` returning `'show' | 'skip' | { waitMs }`).
- In-flight loading tasks and renderer preparations are cancelled automatically on `onBeforeJump()`, `onBeforeRollback()`, `onBeforeLoad()`, and `destroy()`, preventing late completions from writing stale projection updates into a new or restored scene.
