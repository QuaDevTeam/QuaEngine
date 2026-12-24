---
name: quajs-plugin-gallery
description: Use, document, or modify @quajs/plugin-gallery. Covers gallery catalogs, entries, profile unlock state, reserved gallery scene, renderer intents, QuaScript gallery decorators, settings, runtime package provenance, and validation.
---

# @quajs/plugin-gallery

Use this skill for `packages/plugins/gallery`, gallery catalog/profile behavior, gallery renderer entries, gallery scene shell, or gallery QuaScript decorators.

## Responsibility

`@quajs/plugin-gallery` owns gallery catalog/entry definitions, profile-persistent unlock state, filtering, and the reserved gallery scene shell. Renderer plugins render projection and emit selection/filter/close intents.

Unlock state is profile-level and independent from story save/load and rollback. A saved profile that cannot be read is reported, retried and never overwritten until `resetProfile()`.

## Setup

```ts
import { QuaEngine } from '@quajs/engine'
import { GalleryPlugin } from '@quajs/plugin-gallery'

const engine = new QuaEngine()
const gallery = new GalleryPlugin({ profileId: 'default' })

engine.use(gallery)
await engine.init()
```

Renderer entries:

- `@quajs/renderer-web/plugins/gallery`
- `@quajs/renderer-vue/plugins/gallery`
- `@quajs/renderer-react/plugins/gallery`
- `@quajs/renderer-svelte/plugins/gallery`
- `@quajs/renderer-cocos/plugins/gallery`
- `@quajs/plugin-gallery/surface` through `createGalleryUiSurfaceFeature()`

Web, React, and Svelte use the shared `@quajs/renderer-web/plugins/gallery` DOM implementation through thin framework adapters. Vue provides framework components over the same projection helpers. Cocos projects the same gallery intents and transient browsing affordances, including lightbox preview, through native host nodes.

Compiler lowering exports such as `scriptCompiler` and `createGalleryDecoratorCompiler` belong only to `@quajs/plugin-gallery/script-compiler`. Do not re-export or import them from the runtime root, because apps that only need `GalleryPlugin` must not load Babel/compiler dependencies.

## Register Content

```ts
await gallery.registerCatalog({
  id: 'main-cg',
  title: 'Main CG',
  summary: 'Story illustrations',
})

await gallery.registerEntry({
  id: 'cg/unit7-arrival',
  catalogId: 'main-cg',
  title: 'Unit-7 Arrival',
  thumbnail: { type: 'images', name: 'cg/unit7-arrival-thumb.jpg' },
  contents: [{
    id: 'image',
    kind: 'image',
    asset: { type: 'images', name: 'cg/unit7-arrival.jpg' },
  }],
})
```

Content blocks can be `image`, `video`, `audio`, `text`, or custom kinds with serializable data.

Locked entries hide title, summary, description, thumbnail, tags, metadata, and contents by default in projection to avoid spoilers. Use `lockedPresentation` only for deliberate non-spoiler placeholders or opt-in reveals. Renderer projections expose only the resolved entry fields; `lockedPresentation` remains definition-only and must not be projected. If `lockedPresentation` projects safe thumbnails or contents, renderers may show detail/lightbox from those projected fields even while `unlocked` is false:

```ts
await gallery.registerEntry({
  id: 'cg/ending',
  catalogId: 'main-cg',
  title: 'True Ending',
  thumbnail: { type: 'images', name: 'cg/true-ending.jpg' },
  contents: [{ id: 'image', kind: 'image', asset: { type: 'images', name: 'cg/true-ending.jpg' } }],
  lockedPresentation: {
    title: 'Locked Record',
    summary: 'Clear the route to unlock.',
    tags: ['locked'],
  },
})
```

## Runtime API

```ts
await gallery.unlockEntry('cg/unit7-arrival', { source: 'story' })
await gallery.openScene({
  catalogId: 'main-cg',
  entryId: 'cg/unit7-arrival',
  overlayStack: 'overlay',
  zIndex: 70,
})

const profile = gallery.getProfile()
const projection = gallery.getProjection()
```

Runtime package unload removes definitions owned by the package and rebuilds projection while preserving profile records. Definitions stay registered while the package is disabled or dormant, and are replaced when it is upgraded.

A catalog or entry id has one owner, because unlocks are saved under the entry id. A package that registers an id owned by the host or another package gets an error, and nothing in that call is registered. To add entries to a host catalog, reference its `catalogId` without registering the catalog again. The host may redefine any id.

## QuaScript Decorators

The package exports mappings and compiler lowering from `@quajs/plugin-gallery/script-compiler`.

```qs
@UnlockGallery('cg/unit7-arrival')
Narrator: The recovered image is added to the archive.

@OpenGalleryScene({ catalogId: 'main-cg' })
Narrator: The gallery opens.
```

Decorators:

- `@UnlockGallery(entryIdOrIds, options?)`
- `@OpenGalleryScene(options?)`

## Renderer Boundary

Renderer components receive `GalleryProjection`, render locked/unlocked entries, and emit selection/filter/close intents. They must not decide unlock state. Lightbox/detail browsing state is renderer-local and transient only across Web/Vue/React/Svelte/Cocos; locked entries should render the projection they receive, including projected safe locked content, and must not reconstruct hidden definition details. Web-family renderers should expose lightbox as an overlay scene (`qua-gallery-lightbox--overlay-scene`, `data-gallery-lightbox-mode="overlay-scene"`) outside the gallery panel so app themes can size it near fullscreen without making renderer state authoritative. Gallery header counts should sit with the close action rather than under the title; product/demo themes may omit search/filter toolbars when the header count is the intended progress marker. Avoid duplicating locked state in both preview placeholders and entry badges. Lightbox captions and icon-only close controls should live inside the media region as renderer-local chrome, image clicks may toggle caption/control visibility, and blank lightbox/media clicks may hide that chrome.

Native products explicitly register `createGalleryUiSurfaceFeature()` in the same feature-surface list used for frame serialization and `NativeHostPlugin`. Its safe-area layout reads only the spoiler-safe `GalleryProjection`, preserves catalog/entry/content QPK provenance, and allowlists close, catalog/entry/content selection, and unlocked-filter actions to existing gallery events.

The official native gallery surface uses structured `boxShadow` and `textShadow` style IR for Web-aligned panel/title depth. This visual projection must not reveal hidden entry data or move selection/filter authority into the renderer.

Gallery scene placement is plugin projection metadata. `GalleryOpenOptions` and `GalleryProjection` accept `overlayStack`, `stackPriority`, and `zIndex`; the default placement is `overlay` stack with gallery zIndex `70`. Save/load back into the gallery scene must preserve those placement fields, and renderers must project them on the official gallery overlay root.

## Settings

When `@quajs/plugin-settings` is installed, gallery contributes developer/player settings used by profile and scene projection.

## Validation

```bash
pnpm --filter @quajs/plugin-gallery test -- --run
pnpm --filter @quajs/plugin-gallery typecheck
pnpm --filter @quajs/plugin-gallery build
```

Run achievement tests when gallery reward/condition integration changes.

## Review Checklist

- Are definitions separate from profile unlock records?
- Do locked entries avoid projecting spoiler details unless `lockedPresentation` explicitly reveals them?
- Does save/load avoid restoring profile unlock state?
- Are gallery asset refs package-aware?
- Does renderer emit intents rather than owning unlock/filter authority?
- If gallery API, decorator, settings, or projection behavior changed, was this skill updated?

## Native visual projection

`createGalleryUiSurfaceFeature({ maxWidth, maxHeight, layout })` accepts logical panel size limits (defaults 1180×760) and `split` (default) or `grid` presentation. Cards use separate thumbnail/title/summary nodes. Catalogs, entries, and all content tabs remain scrollable; do not truncate content tabs to a fixed count. Respect plugin-resolved locked placeholders and explicitly revealed content rather than reapplying unlock policy in the renderer.

For grid products, an explicitly open engine UI overlay named `gallery-preview` enables the selected entry's large image preview. The product session opens it after the gallery selection event and closes it with other feature panels. `gallery-close-preview` maps only to `UI_REQUEST_CLOSE` for this fixed element id. Browsing must not unlock content. Asset-level `runtimePackageId` takes lookup precedence and all inherited/content dependencies remain required. Video/audio data must not be submitted to the image decoder; show projected image posters where available. This image preview does not claim native audio/video preview or browser lightbox chrome animation parity.

## Shared surface consumers

The `/surface` export is a pure, optional Web/native UI factory backed by `UiFeatureSurfaceEntry` from `@quajs/render-core`. Register it with native frame serialization and native intent handling, or the Web `createQuiWebOverlayHost` plus logic-side `resolveUiFeatureIntent`. Use the same skin and registration list on both targets. It must not import `@quajs/engine-native`; target adapters supply resource and presentation behavior. Existing Web framework plugin UI remains available independently.

## Unity projection entry

Renderer metadata includes the matching @quajs/renderer-unity/plugins feature entry, reusing renderer-scene and engine/pipeline/QPK authority. Entry availability does not establish Unity host parity; consult qua-unity-renderer for uGUI limits and pending SDK/Player acceptance. Update mappings and adapter tests together.
