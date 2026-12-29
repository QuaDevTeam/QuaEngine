# @quajs/plugin-gallery

Gallery plugin for QuaEngine. It provides gallery catalog/entry definitions, profile-persistent unlock state, filtering, and a reserved gallery scene shell.

The plugin owns unlock state and scene projection. Renderer plugins render the gallery surface and emit selection/filter/close requests through pipeline events.

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { GalleryPlugin } from '@quajs/plugin-gallery'

const engine = new QuaEngine()
const gallery = new GalleryPlugin({
  profileId: 'default',
})

engine.use(gallery)
await engine.init()
```

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/gallery` (Web DOM & framework adapters), `@quajs/renderer-{cocos,godot,unity}/plugins/gallery` (scene hosts), and `@quajs/plugin-gallery/surface` (`createGalleryUiSurfaceFeature` for Native and shared QuaUI surfaces, supporting `'grid' | 'split'` layouts).

## Register Catalogs And Entries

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

Locked entries hide title, summary, description, thumbnail, tags, metadata, and contents by default in projection to avoid spoilers. Use `lockedPresentation` only for deliberate non-spoiler placeholders or explicit reveal flags. Renderer projections expose only the resolved entry fields; `lockedPresentation` remains definition-only. If `lockedPresentation` projects safe thumbnails or contents, renderers may show detail/lightbox from those projected fields even while `unlocked` is false.

## Unlock And Open

```ts
await gallery.unlockEntry('cg/unit7-arrival', {
  source: 'story',
})

await gallery.openScene({
  catalogId: 'main-cg',
  entryId: 'cg/unit7-arrival',
})

const profile = gallery.getProfile()
const projection = gallery.getProjection()
```

## State Model

- Definitions live in plugin runtime state.
- Unlock state lives in `QuaStore` profile snapshots using `@quajs/plugin-gallery:profile:<profileId>`.
- Profile unlocks are independent from story save/load and rollback.
- If a saved profile cannot be read, the plugin reports the error, retries loading, and blocks writes until the profile loads or `resetProfile()` is called.
- Runtime package unload removes definitions owned by the package and rebuilds projection. Definitions stay registered while the package is disabled or dormant, and are replaced when it is upgraded.
- A catalog or entry id has one owner, because unlocks are saved under the entry id. A package that registers an id owned by the host or another package gets an error, and nothing in that call is registered. To add entries to a host catalog, reference its `catalogId` without registering the catalog again. The host may redefine any id.

## QuaScript Decorators

The package publishes decorator metadata and compiler lowering through `@quajs/plugin-gallery/script-compiler`.

```qs
@UnlockGallery('cg/unit7-arrival')
Narrator: The recovered image is added to the archive.

@OpenGalleryScene({ catalogId: 'main-cg' })
Narrator: The gallery opens.
```

## Settings

When `@quajs/plugin-settings` is installed, `GALLERY_SETTINGS_SCOPE` (`'@quajs/plugin-gallery'`) registers the developer setting `defaultProfileId`. It does not register player UI settings.

## Renderer Boundary

Renderer components do not decide unlock state. They receive `GalleryProjection`, render locked/unlocked entries, and emit selection or filter intents. Lightbox/detail browsing is renderer-local and transient across Web, Vue, React, Svelte, Cocos, Godot, Unity, and Native surfaces, and it must use only projected entry fields.
