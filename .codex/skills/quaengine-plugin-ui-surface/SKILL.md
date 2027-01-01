---
name: quaengine-plugin-ui-surface
description: Use when building, opening, composing, or debugging logic-layer QuaUI TSX surfaces (`@quajs/plugin-ui-surface`) in QuaEngine or dynamic runtime QPK packages.
---

# QuaEngine UI Surface Plugin (`@quajs/plugin-ui-surface`)

## Responsibility
- Compiles full QuaUI TSX (`@quajs/quaui`) + QSS on the **logic layer** into pure JSON `NativeUiSurfaceProjection` payloads published via `@quajs/engine` (`showUI` / `updateUI` / `hideUI`) and `@quajs/pipeline`.
- Lowers direct TSX callbacks (`onClick`, `onChange`, `onCancel`, `onCommit`, `onSubmit`, `onPointerMove`, `onWheel`, `onContextMenu`, `onDoubleClick`, `onDrag`, `onDrop`, `onKeyDown`, `onFocus`, `onBlur`, `onMount`, etc.; every callback prop must be listed in `QUI_ACTION_PROP_KEYS`) via `createQuiActions()` from `@quajs/quaui/runtime` so callbacks NEVER cross the pipeline boundary.
- Reactively re-projects open surfaces when watched `state.engine.scopes` change (microtask-batched), on rollback, load, jump, or locale change, and when the logical stage size differs from the one a surface was compiled for. QSS percentages, viewport units and `@media` see that logical stage (`ctx.viewport`), never the device size.
- Supports cross-package UI composition via `<UiSlot id="..." />` / `registerSlotContribution`, automatically merging `requiredRuntimePackages` provenance and wrapping each slot contribution and intent callback in a per-package Fault Boundary.

## Setup
```ts
import { QuaEngine, UiOverlayPlugin } from '@quajs/engine'
import { UiSurfacePlugin } from '@quajs/plugin-ui-surface'

const engine = new QuaEngine({ /* ... */ })
engine.use(new UiOverlayPlugin())
engine.use(new UiSurfacePlugin())
await engine.init()
```

## Runtime API & QuaScript Decorators
- `uiSurface.registerSurface(definition)` / `defineUiSurface(...)`
- `uiSurface.openSurface(surfaceId, props?)` / `@OpenUiSurface`
- `uiSurface.updateSurface(surfaceId, propsPatch)` / `@UpdateUiSurface`
- `uiSurface.closeSurface(surfaceId)` / `@CloseUiSurface`
- `uiSurface.registerSlotContribution(slotId, contribution)` & `<UiSlot id="..." fallback={...} />`

## Renderer & State Boundary
- On Web, retain a QUI node's asset lease across unrelated QPK mounts. Use `isAssetAffectedByChange` on the node's type and name and refresh the affected handle in place. Verify a newly mounted destination pack does not clear an existing loading image, and that a replacement of that image still reaches the node.
- A Web overlay host that sets `surfaceKeys` also needs `surfaceKeyPrefixes: ['surface/']` to show host surfaces. `runtime/` surfaces show unless `allowRuntimeSurfaces` is `false`.
- Generated Cocos, Godot and Unity projects install the QUI plugin for `surface/` and `runtime/` keys in every game (`SCENE_QUI_SETUP` in Quack). The default UI skips those keys through `handledSurfaceKeyPrefixes`. Check changes with `pnpm --dir demo test:godot:surfaces` and `test:cocos:plugin-surfaces`.
- Publish the compiled tree at `overlay.surface.root`, the only field renderers read. Renderers receive pure JSON overlays with canonical slash keys (`runtime/<packageId>/<surfaceId>`, never colons so Rust wgpu validation passes).
- Non-modal HUD surfaces (`slot: 'hud'` or `modal: false` or `hostMode: 'none'`) do not hijack the active scene into `UiOverlayHostSceneShell`.
- For dialogs, put QuaUI's `modal` on the root element that contains the `Backdrop` and `autoFocus` on the starting control. The `modal` option of `defineUiSurface` only selects the host scene and does not hold focus. `native-ui/focus` (`elementId`, `nodeId`) moves focus later.
- A numeric `Slider` (`value`, `min`, `max`, `step`) sends a number in `metadata.value` through `onChange` for each step of a drag and `onCommit` at rest. Do expensive work, such as persistence, in `onCommit`. `TextField` takes `type`, `readOnly`, `min`, `max` and `step`; a number field still sends text.
- QuaUI's `Dialog`, `Drawer` and `Popup` need the stage size: pass `stage={ctx.viewport}`. `VirtualList` needs the last `metadata.scrollY` back as `scrollY`.
- `FilePicker` opens a chooser only on Web and reports names, not contents. Native and scene hosts draw an inert button, and `@quajs/generative` rejects it in generated surfaces.
- `drag` with `onDragStart`/`onDrag`/`onDragEnd` makes a node draggable and `onDrop` makes a target, also in another overlay. `drag.size` makes a splitter. On touch screens a draggable node drags instead of scrolling, so give list rows a small handle.
- Open surface records live in engine plugin projection (`state.engine.view.plugins['ui-surface']`) so save/load/rewind restore open surfaces automatically.
- Surface ids have one owner; packages cannot take another owner's id. Slot contributions may share ids. Disable, recovery and upgrade keep open records; only close and unload remove them.

### Page transitions

Web and Native can opt a projected surface into `pageTransition: { key, durationMs }`. Use stable page keys across value changes. Keep a shared painting in its own persistent layer. The QuaUI clocks in `@quajs/quaui/runtime` and `quaui::page` handle reversal. Hosts retain the outgoing tree for paint only, skip initial and loading-boundary fades and release its leases on completion. Verify rapid reversal, inert outgoing controls and backdrop blur. A panel that preserves the live scene and gates its own input can opt out of checkpoint restoration with `hostMode: 'none'`.

## Validation
```bash
pnpm --filter @quajs/plugin-ui-surface build
pnpm --filter @quajs/plugin-ui-surface typecheck
pnpm --filter @quajs/plugin-ui-surface exec vitest run
```

Before publishing, install the packed tarball in a clean consumer and compile an import of `UiSurfacePlugin` with TypeScript `NodeNext`. The packed QuaUI dependency must export `createQuiActions` from `@quajs/quaui/runtime`.
