---
name: quajs-plugin-settings
description: Use, document, or modify @quajs/plugin-settings. Covers scoped developer/player settings, schemas, UI hints, storage, apply hooks, renderer settings projection, runtime package scopes, plugin integration rules, and validation.
---

# @quajs/plugin-settings

Use this skill for `packages/plugins/settings`, feature plugin settings integration, renderer settings UI projection, settings schemas/forms, or player preference persistence.

## Responsibility

`@quajs/plugin-settings` is the shared configuration bridge for feature plugins. It collects developer and player settings scopes, validates player patches, persists profile preferences, applies settings through feature hooks, and projects renderer-safe settings UI data.

Feature plugins should register settings scopes instead of inventing feature-specific renderer state.

## Setup

```ts
import { QuaEngine } from '@quajs/engine'
import { SettingsPlugin } from '@quajs/plugin-settings'

const engine = new QuaEngine()
const settings = new SettingsPlugin({
  profileId: 'default',
  builtin: true,
})

engine.use(settings)
await engine.init()
```

Renderer entries:

- `@quajs/renderer-web/plugins/settings`
- `@quajs/renderer-vue/plugins/settings`
- `@quajs/renderer-cocos/plugins/settings`
- `@quajs/plugin-settings/surface` through `createSettingsUiSurfaceFeature()`

## Scope Model

- Developer settings seed runtime behavior and policy.
- Player settings are profile-level preferences that can be projected to renderer UI.
- Player settings are not restored by story save/load.
- The signed native Demo persists the settings profile through its application-private product storage adapter. Test a visible preference across process termination and a fresh launch, separately from resuming a story slot.
- Apply hooks must update engine-owned projections or plugin state only.

The built-in `frameRateLimit` defaults to `auto`. Automatic mode clears the engine's projected frame-rate limit. Existing numeric 30, 60 and 120 preferences continue to set an explicit cap. Apply persisted caps during engine initialization so the initial view carries the preference. Publish live changes through the same engine setter. Display measurement belongs to the platform renderer.

## Register A Scope

```ts
const unregister = settings.registerScope({
  scope: '@example/plugin-camera',
  version: 1,
  title: 'Camera',
  developer: {
    defaults: {
      defaultShakeEnabled: true,
    },
  },
  player: {
    defaults: {
      shakeEnabled: true,
      motionScale: 1,
    },
    schema: {
      type: 'object',
      properties: {
        shakeEnabled: { type: 'boolean', title: 'Camera shake' },
        motionScale: { type: 'number', minimum: 0, maximum: 1 },
      },
      additionalProperties: false,
    },
    expose: true,
    ui: {
      label: 'Camera',
      controls: {
        shakeEnabled: { control: 'switch' },
        motionScale: { control: 'slider', step: 0.1 },
      },
    },
  },
  apply: async ({ player, engine }) => {
    await engine.setPluginProjection('camera', { shakeEnabled: player.shakeEnabled })
  },
})
```

## Read And Update Values

```ts
const developer = settings.getDeveloperValues('@example/plugin-camera')
const player = settings.getPlayerValues('@example/plugin-camera')
const projection = settings.getProjection()

await settings.updatePlayerSettings('@example/plugin-camera', {
  motionScale: 0.6,
})

await settings.resetPlayerSettings('@example/plugin-camera')
```

## Schema And UI Hints

Settings schemas are JSON-schema-like object schemas. Projection filters fields according to `player.expose` and UI hints before renderer consumption.

Use UI hints for preferred controls and layout metadata; renderer implementations can provide default controls and slots while developers replace field/scope/form rendering.

## Storage

`SettingsPlugin` accepts a storage adapter. If none is provided, it uses in-memory storage. Web projects should provide persistent storage when settings must survive reloads. A stored profile that cannot be read is reported, retried and never overwritten until the player resets all values.

## Runtime Packages

Runtime packages may register settings scopes. Package unload unregisters package-owned scopes and rebuilds projection. Scopes are also unregistered while the package is disabled, dormant or being upgraded. Player values are kept, and apply again when the package registers the scope.

## Renderer Boundary

Renderer settings UI emits update/reset intents. Validation, persistence, apply hooks, and final projection rebuilds happen in the settings bridge.

Native products explicitly register `createSettingsUiSurfaceFeature()` in the same feature-surface list used for frame serialization and `NativeHostPlugin`. It projects exposed form fields in logical safe-area coordinates, gives switch/select controls bounded semantic `settings-update` options, makes numeric fields sliders over their `min`, `max` and `step` (`patchJson` holds the current value and `pathJson` names the one the slider's `value` replaces), keeps unsupported text/complex controls read-only, preserves runtime scope provenance, and delegates validation/persistence/apply behavior to the settings bridge.

Native range, select, and switch projections include renderer-only control descriptors. Each descriptor contains the current option index, visual part ids, and bounded final options whose intents already contain the validated settings patch. Rust owns drag drafts and select popovers locally, then emits only the selected option intent on commit; the settings plugin remains the authority that validates, persists, applies, and reprojects the accepted value.

The official native settings surface uses the same compact centered panel hierarchy as Web: group headings and separators, label/description copy, slider track/progress/thumb geometry for ranges, framed option labels for selects, switch track/thumb geometry for booleans, readable option labels instead of stored tokens, and structured `boxShadow` / `textShadow` style IR. These are render-only nodes; the parent field row retains the allowlisted settings intent and the renderer must not persist field values locally.

Settings panel placement comes from the engine-owned generic UI overlay projection, not renderer-local state. `engine.showUI('settings', config)` and `config.scene.overlay` may include `overlayStack`, `stackPriority`, and `zIndex`; official renderers use `overlay` stack with settings zIndex `60` by default when no placement is projected.

The audio plugin must share the consumer's settings registry. Externalize `@quajs/plugin-settings` when bundling the plugin. Physical output routing belongs to the desktop adapter. Demo registers `native-audio.outputDevice`, hides the control until the host replies, and persists only the preferred key. Keep the effective fallback separate from that preference and from `spatialOutputProfile`. Check hot plug updates while the panel is open.

## Plugin Integration Rules

- Register `player` scope only for real user-facing persistent preferences.
- Register `developer` scope for tunable defaults and policy.
- Do not force content/catalog/asset/decorator definitions into settings.
- Optional settings integration must be additive; feature plugins should still work without settings installed.
- Constructor options may seed defaults but should not be the only configurable surface for reusable behavior.

## Validation

```bash
pnpm --filter @quajs/plugin-settings test -- --run
pnpm --filter @quajs/plugin-settings typecheck
pnpm --filter @quajs/plugin-settings build
```

Run affected feature plugin tests when their settings scopes change.

## Review Checklist

- Is the setting truly developer policy or player preference?
- Are player settings independent from story save/load?
- Does apply update only engine-owned/plugin state?
- Does renderer only emit intents and read projection?
- Are runtime package scopes unloaded cleanly?
- If settings schema, scope, projection, or renderer intent behavior changed, was this skill updated?

## Native panel sizing and ranges

Project complete QuaUI styles for hover and keyboard focus. Preserve the select field's bounds, border width, radius and fill when overriding colors so that the value and chevron stay aligned on Web and Native.

Native settings content scrolls within a centered logical-stage panel capped at 720 logical pixels and 84% of safe-area height. Demo Web settings use the logical overlay plane as well, so device/container scaling is consistent across targets. The backdrop remains translucent. Range option payloads stay bounded to 512 samples, distributed over the entire valid step lattice; never emit the first 511 values followed by a jump to max, and never force a max that violates step alignment. Readonly controls have no mutation intents. Generic text/color/object editing is not provided by the current native option-control projection.

`createSettingsUiSurfaceFeature({ resolvePanelBounds })` accepts a pure `(context, preferred) => NativeUiSurfaceRect` callback for product-level placement, including reserving dialogue/toolbar space in game. Child controls and scrolling are laid out after resolving the panel bounds. Values are logical-stage units, not device pixels; the callback must not mutate settings or engine projections. Test placement with engine-owned settings visibility and preserve existing control payload validation.


Native select controls use the Web closed-field fill, 4px radius, hover border/gradient, padded ellipsized value text and a dedicated up/down chevron. Opening the control appends a transient option list above/below the field; options are package-aware intents and must not become authoritative state. Keep Web select styling and native control geometry aligned, while documenting that browser OS-native popup chrome cannot be pixel-matched by CSS.

The shared scene renderer used by Godot/Cocos projects bounded select options into a transient popup, with mouse choice, arrow-key navigation, Enter commit and Escape/outside-click cancellation. Opening/hovering must not emit a preference mutation. Its key interceptor runs before game input translation so Escape closes only the popup. `frameRateLimit` projects `renderer.targetFrameRate`; Godot's optional host runtime setter applies the limit to the real render loop, subject to display vsync.

## Demo preference persistence

`demo/src/game/runtime-shared.ts` accepts an injected `SettingsStorageAdapter`. The Web entry supplies `settings-storage.ts`, storing the named profile separately from story slots. Without that injection, SettingsPlugin defaults to memory and preferences reset on browser reload. Browser regression must change a preference, refresh, load a story save, and verify the preference still applies; a same-page control change is insufficient.

## Shared surface consumers

The `/surface` export is a pure, optional Web/native UI factory backed by `UiFeatureSurfaceEntry` from `@quajs/render-core`. Register it with native frame serialization and native intent handling, or the Web `createQuiWebOverlayHost` plus logic-side `resolveUiFeatureIntent`. Use the same skin and registration list on both targets. It must not import `@quajs/engine-native`; target adapters supply resource and presentation behavior. Existing Web framework plugin UI remains available independently.

## Unity projection entry

Renderer metadata includes the matching @quajs/renderer-unity/plugins feature entry, reusing renderer-scene and engine/pipeline/QPK authority. Entry availability does not establish Unity host parity; consult qua-unity-renderer for uGUI limits and pending SDK/Player acceptance. Update mappings and adapter tests together.
