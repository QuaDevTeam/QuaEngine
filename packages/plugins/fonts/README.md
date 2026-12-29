# @quajs/plugin-fonts

Font face projection plugin for QuaEngine. It registers QPK font assets in engine-owned projection state so Web, Native, and scene-host renderers can load and apply typography without owning game state.

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { FontsPlugin } from '@quajs/plugin-fonts'

const engine = new QuaEngine()
const fonts = new FontsPlugin()

engine.use(fonts)
await engine.init()
```

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/fonts` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/fonts` (scene hosts).

## Register Fonts

```ts
await fonts.registerFont('Inter', 'inter.woff2', {
  id: 'inter-regular',
  weight: 400,
  style: 'normal',
  display: 'swap',
})

await fonts.registerFonts([
  {
    family: 'Noto Serif JP',
    assetName: 'noto-serif-jp.woff2',
    weight: 500,
    locale: 'ja-jp',
  },
])

const projection = fonts.getProjection()
await fonts.unregisterFont('inter-regular')
```

## Projection Model

`FontsProjection` contains:

- `revision`
- `requiredRuntimePackages`
- `faces`
- `shadowedFaces` (optional stack of overridden font definitions keyed by face identity)

Each face includes typography descriptors such as `family`, `assetName`, `weight`, `style`, `stretch`, `display`, `unicodeRange`, `featureSettings`, `variationSettings`, metric overrides, and `locale`.

## Runtime Packages

Font entries carry `contentPackageId`. When a runtime package registers a face whose identity (`id`, or normalized `family:style:weight:stretch:unicodeRange`) matches an existing host or earlier package face, the previous face is pushed onto `shadowedFaces` instead of being lost. Unloading, disabling, suspending, or upgrading that package removes its faces and automatically restores the shadowed face underneath.

## Renderer Boundary

The plugin only projects font definitions; each target loads transient font handles from QPK bytes:

- **Web / Vue / React / Svelte**: resolve asset URLs, register browser `FontFace` instances, and clean them up on removal.
- **Native wgpu**: feeds QPK font bytes into the Rust OpenType shaping and glyph atlas pipeline.
- **Godot**: constructs transient `FontFile` resources from QPK bytes.
- **Cocos / Unity scene hosts**: lease and register host font resources through `@quajs/renderer-scene` and `SceneHost`.
