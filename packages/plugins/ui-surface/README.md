# @quajs/plugin-ui-surface

Logic-layer QuaUI TSX surface plugin for QuaEngine. It compiles TSX and QSS in the logic layer into an immutable node tree at `view.ui.overlays[overlayId].surface.root`, allowing Web, Native (wgpu), Cocos, Godot, and Unity renderers to draw from the same pipeline-driven projection without owning game state.

## Installation and setup

```ts
import { QuaEngine, UiOverlayPlugin } from '@quajs/engine'
import { UiSurfacePlugin } from '@quajs/plugin-ui-surface'

const engine = new QuaEngine()
const uiSurfaces = new UiSurfacePlugin()

// Register UiOverlayPlugin when opening modal surfaces (`hostMode: 'overlay'`),
// so the engine creates a return checkpoint and hosts them on `@quajs/engine/ui-overlay-host`.
engine.use(new UiOverlayPlugin()).use(uiSurfaces)
await engine.init()
```

On the Web, surfaces are drawn by `createQuiWebOverlayHost` from `@quajs/renderer-web/qui`. With no key filter it shows them all. A host that sets `surfaceKeys` also needs `surfaceKeyPrefixes: ['surface/']` to show the surfaces your game registers. Surfaces from runtime packages (`runtime/...`) show either way unless `allowRuntimeSurfaces` is `false`.

Projects that Quack generates for Cocos, Godot and Unity draw these surfaces automatically. If you create the renderer yourself, add its QUI plugin with `surfaceKeyPrefixes: ['surface/']` (for example `createQuiCocosRendererPlugin`) and pass `ui: { handledSurfaceKeyPrefixes: ['surface/', 'runtime/'] }` to the visual novel preset, so the built-in UI doesn't draw them too.

The plugin ID is `ui-surface` (`UI_SURFACE_PLUGIN_ID`). Retrieve the instance with `engine.getPluginById<UiSurfacePlugin>(UI_SURFACE_PLUGIN_ID)`. For persistent HUDs, toasts, or floating panels that should overlay the running scene without entering the overlay host scene or taking a return checkpoint, set `hostMode: 'none'` (or `modal: false` / `slot: 'hud'`).

## Defining and opening surfaces

Use `defineUiSurface` for host or runtime-package UI surfaces. Callback props (`onClick`, `onChange`, `onFocus`, `onKeyDown`, etc.) are bound through QuaUI's `createQuiActions` into `ui/intent` events and dispatched back in the logic layer:

```tsx
import { defineUiSurface, UiSlot } from '@quajs/plugin-ui-surface'
import { Button, Column, Text } from '@quajs/quaui'

const statusPanel = defineUiSurface({
  id: 'status-panel',
  slot: 'panel',
  modal: true,
  watchScopes: ['player:stats'],
  qss: `
    .panel { padding: 24px; gap: 12px; background-color: #1c1f26; border-radius: 12px; }
    .title { font-size: 28px; color: #f5f2eb; }
  `,
  render(ctx) {
    const hp = ctx.getScopeValue<number>('player:stats', 'hp') ?? 100
    return (
      <Column id="status-root" class="panel">
        <Text class="title">{`HP: ${hp}`}</Text>
        <UiSlot id="status:badges" fallback={<Text>No active effects</Text>} />
        <Button onClick={() => ctx.close()}>Close</Button>
      </Column>
    )
  },
})

uiSurfaces.registerSurface(statusPanel)
await uiSurfaces.openSurface('status-panel')
```

### Reactive scope subscriptions

- Surfaces can declare scope dependencies via `watchScopes`, or automatically track scopes read through `ctx.getScope(scopeId)` and `ctx.getScopeValue(scopeId, path)` during `render(ctx)`.
- Whenever a watched scope mutates, locale assets change, slot contributions change, the logical stage size changes (`setLayoutProjection`), or load/rollback completes, the plugin re-compiles the projection and swaps the callback table atomically only after compilation succeeds.

### Mixed styles and links in text

A `Span` styles part of a `Text`. With `onClick` it becomes a link that pointer, Tab and controller can reach. Variables can stand directly in the text:

```tsx
<Text>
  Saved
  {' '}
  <Span class="strong">
    {count}
    {' '}
    files
  </Span>
  {' '}
  to
  {' '}
  <Span onClick={openFolder}>the save folder</Span>
  .
</Text>
```

Every renderer breaks these lines with the same rules. The native renderer and the Cocos, Godot and Unity hosts measure words with their own fonts. A `Text` without a size still gets its box from the shared estimate, so give long mixed text a width.

### Sticky headers and tables

`Table`, `TableRow` and `TableCell` share column widths across rows. Inside a `Scroll`, a `position: sticky` header stays in view and paints above the rows:

```tsx
<Scroll width={640} height={320}>
  <Table columns="auto 1fr 96px">
    <TableRow header style={{ position: 'sticky', top: 0, backgroundColor: '#1b2030' }}>
      <TableCell>Slot</TableCell>
      <TableCell>Scene</TableCell>
      <TableCell>Played</TableCell>
    </TableRow>
    {saves.map(save => (
      <TableRow id={`save-${save.id}`} onClick={() => load(save.id)}>
        <TableCell>{save.slot}</TableCell>
        <TableCell>{save.scene}</TableCell>
        <TableCell>{save.played}</TableCell>
      </TableRow>
    ))}
  </Table>
</Scroll>
```

Rows take backgrounds, borders and clicks on every renderer. Give a sticky header an opaque background, because the rows scroll underneath it. A sticky box also takes the pointer, so a click on the header never reaches the row below.

### Wheel, menus and dragging

`onWheel`, `onContextMenu`, `onDoubleClick` and drag and drop work on every renderer:

```tsx
<Column>
  <Box id="map" onWheel={zoom} onContextMenu={openMenu}>
    {items.map(item => (
      <Row id={`item-${item.id}`} drag={{ data: item.id }} onDrag={carry} onDragEnd={putDown}>
        <Text>{item.name}</Text>
      </Row>
    ))}
  </Box>
  <Box id="weapon-slot" onDrop={({ metadata }) => equip(metadata.data)} />
</Column>
```

- An item can be dropped on another overlay, for example from a bag onto a character sheet. `metadata.source` is the dragged node's ID and `metadata.data` its `drag.data`.
- Pointer events carry `metadata.stageX` and `metadata.stageY`, so a menu can open under the pointer.
- The UI comes before the game's input bindings. A wheel turn, right click or press that a node used does not reach them, and Escape ends a drag before it means `ui:cancel`.
- Outside the Web, a node with any pointer event, or one that can be dragged, also keeps a click on it from advancing the story.
- For resizable pane splitters, configure `drag={{ axis: 'x', size: { value, min, max } }}` and read `metadata.size` in `onDrag` (table column headers have a built-in `onResize` + `resize` shorthand on `<TableCell>`). On touch screens, put drag props on a dedicated drag handle rather than an entire scrollable row or card so vertical scrolling and dragging do not compete.

### Form controls and page transitions

QuaUI form controls stay logic-owned across Web, Native, and scene hosts:

- **`Slider`**: `onChange` fires continuously during pointer drag or keyboard stepping for live feedback, while `onCommit` fires once when the interaction ends (use `onCommit` for expensive persistence, preview sounds, or network work).
- **`TextField`** and **`TextArea`**: project controlled `value` / `placeholder` state from the logic layer and report edits via `onChange` (`metadata.value`); single-line `TextField` also fires `onSubmit` on Enter (whereas Enter inserts a newline in `TextArea`).
- **`Select`**: takes controlled `selectedIndex` and `options`. Options are `{ label, intent }`, or plain strings with one `onChange` that reads `metadata.selectedIndex`. Give it a size: without children it draws the current label and an arrow itself. Web mounts a semantic `<select>`, while Native wgpu and scene hosts open QuaUI's transient `SelectPopup` dropdown (up to 8 visible rows, scrollable inside the safe area).
- **`List`**, **`ListItem`** and **`VirtualList`**: scrolling lists. `VirtualList` only builds the visible rows, so use it for long logs and inventories. Keep the offset from `onScroll` (`metadata.scrollY`) and pass it back as `scrollY`.
- **`Dialog`**, **`Drawer`** and **`Popup`**: modal layers with a backdrop that hold the focus. Pass `stage={ctx.viewport}` so they follow the logical stage, and close them in `onDismiss`.
- **`FilePicker`**: browsers only. `onChange` gets the first file's `metadata.name` and the `metadata.count`, never the contents, and `onCancel` reports a closed chooser. On Native, Cocos, Godot and Unity it looks like a button and does nothing, so offer another way there.
- **Overlay `pageTransition`**: custom QUI feature-surface overlays (`UiFeatureSurfaceOverlay`) can attach `surface.pageTransition: { key, durationMs }` so Web QUI and Native wgpu crossfade page switches and smoothly reverse from the current opacity if `key` flips back mid-flight.

### Keyboard and controller focus

Put QuaUI's `modal` on the root element of a dialog, and `autoFocus` on the control to start from. Focus then stays inside the dialog on every renderer and returns to the previous control when it closes, even when that control is in another overlay:

```tsx
import type { UiSurfaceRenderContext } from '@quajs/plugin-ui-surface'

function render(ctx: UiSurfaceRenderContext) {
  return (
    <Stack id="quit" modal role="dialog" ariaLabel="Quit?" onKeyDown={onKey}>
      <Backdrop onDismiss={() => ctx.close()} />
      <Panel>
        <Button autoFocus onClick={() => ctx.close()}>Cancel</Button>
        <Button onClick={quit}>Quit</Button>
      </Panel>
    </Stack>
  )
}
```

The `modal` option of `defineUiSurface` only sets which scene hosts the overlay. It does not hold focus.

To move focus later, emit `native-ui/focus` on the engine pipeline with `{ elementId, nodeId }`, plus the `windowId` of a Web surface that has one. `elementId` is the overlay ID. Leaving out `nodeId` clears focus.

## Cross-package slot composition (`<UiSlot>`)

Host surfaces and upstream runtime packages can expose extension points with `<UiSlot id="..." />` (alias `name="..."`). Downstream packages either call `registerSlotContribution(slotId, contribution)` or declare `slotTarget` and `order` in `runtimePackage.uiSurfaces[]`:

```tsx
uiSurfaces.registerSlotContribution('status:badges', {
  id: 'buff-badge',
  ownerPackageId: 'dlc-alchemy',
  priority: 10,
  watchScopes: ['pkg:dlc-alchemy:buffs'],
  render(ctx) {
    const active = ctx.getScopeValue<boolean>('pkg:dlc-alchemy:buffs', 'shield')
    return active ? <Text>Shield active</Text> : null
  },
})
```

- Contributions are ordered by descending `priority` / `order`. Contributions from different packages may use the same `id`.
- Compiling the tree merges contributor QSS documents and `requiredRuntimePackages`, and tags nodes with `data-qua-surface-key`, `data-qua-package-id`, `data-qua-slot`, and `data-qua-action` provenance metadata.
- When `compatibilityShims.slotAliases` is configured on the engine, legacy slot IDs resolve to the canonical slot ID.

## Runtime QPK integration and Fault Boundary

- Runtime package surface keys must use slash format `runtime/<packageId>/<surfaceId>` without colons (`createRuntimeSurfaceKey` from `@quajs/assets`).
- `RuntimeContentManager` invokes `activatePackageSurfaces` during package activation.
- A surface `id` has one owner. A package that registers an `id` owned by the host or another package fails to activate with an error that names the owner, whatever its content policy. Use an id that is unique to the package, contribute to a `<UiSlot>`, or replace the surface with `disables` and `replacedBy`. The host may take over a package's `id`.
- Packages that call `registerSurface` or `registerSlotContribution` in code must pass `packageId` or `ownerPackageId`. Without it, the registration belongs to the host.
- If a runtime package surface throws during `render` or an action callback, the plugin catches the failure and calls `engine.quarantineRuntimePackage(packageId, 'ui-render' | 'ui-intent', error)` instead of crashing the frame. A failing slot contributor is quarantined in isolation while the host surface and remaining contributors stay visible.
- Disabling a package, surface, or slot contribution via `disableRuntimeTarget` hides it without unloading the package. Its open record and `props` are kept, so `enableRuntimeTarget`, recovery and an upgrade bring it back. Only `closeSurface` and unloading the package remove the record.

## Save, load, and rollback

Open surface IDs and serializable `props` live in `view.plugins['ui-surface']` (`UiSurfacePluginProjection`). `UiSurfacePlugin` implements `onAfterLoad`, `onAfterRollback`, and `onAfterJump` so active surface runtimes stay aligned with restored state. Host surfaces stay owned by the host when a package's story opens or updates them, so they keep running after that package stops.

## QuaScript decorators and engine helpers

| Decorator          | Helper                      | Arguments                 | Purpose                                         |
| ------------------ | --------------------------- | ------------------------- | ----------------------------------------------- |
| `@OpenUiSurface`   | `openUiSurfaceWithEngine`   | `(surfaceId, props?)`     | Open a registered surface with initial `props`  |
| `@UpdateUiSurface` | `updateUiSurfaceWithEngine` | `(surfaceId, propsPatch)` | Patch `props` on an open surface and re-project |
| `@CloseUiSurface`  | `closeUiSurfaceWithEngine`  | `(surfaceId)`             | Close the surface and clean up subscriptions    |

```qs
@OpenUiSurface("status-panel", { tab: "overview" })
@UpdateUiSurface("status-panel", { tab: "buffs" })
@CloseUiSurface("status-panel")
```
