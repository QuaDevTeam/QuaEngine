---
title: "Custom save, load, and rollback"
description: "Customize scope persistence, scene hooks, and plugin hooks for Save, Load, and Rollback across both regular development and Runtime QPK packages."
order: 4
---

## Why custom lifecycle hooks matter

Linear dialogue and standard choices work with QuaEngine's default snapshots and rollback journal, but real projects often include gameplay systems that need tailored rules:

- Irreversible minigame outcomes, gacha rolls, or timed encounters where rollback must be blocked or redirected to an entry anchor;
- Persistent progression or high-score counters that should be preserved or merged rather than overwritten on rollback or load;
- Custom scenes that need compatibility checks, derived-state reconstruction, or external subsystem rebinding when restoring a save slot.

QuaEngine exposes the same first-class lifecycle hooks for both **regular project development** and **dynamic Runtime QPK packages** across four layers: **Scope policies**, **Scene hooks**, **Plugin hooks**, and **Engine-level hooks**.

## 1. Declarative scope policies (`defineScope`)

When declaring gameplay data with `engine.defineScope`, configure `lifecycle.onSave`, `lifecycle.onLoad`, and `lifecycle.onRollback` directly:

```ts
engine.defineScope('combat:session', {
  initialState: { turn: 0, hp: 100, bestScore: 0 },
  version: 1,
  externalAccess: 'read-only',
  lifecycle: {
    // 'include' | 'exclude' | (current, ctx) => JsonSerializableRecord | undefined
    onSave: (current) => ({ ...current }),
    // 'restore' | 'preserve' | 'merge' | (current, saved, ctx) => T
    onLoad: (current, saved) => ({
      ...saved,
      bestScore: Math.max(current.bestScore, saved.bestScore),
    }),
    // 'restore' | 'preserve' | 'reset' | (prev, target, ctx) => T
    onRollback: (prev, target) => ({
      ...target,
      bestScore: Math.max(prev.bestScore, target.bestScore),
    }),
  },
})
```

- `onSave: 'exclude'` skips transient caches during save serialization.
- `onRollback: 'preserve'` keeps unlocked tips or cross-rollback counters; `'reset'` restores `initialState`.
- `onLoad: 'merge'` shallow-merges saved fields into the current scope.

## 2. Scene-level hooks (`Scene`)

Custom `Scene` subclasses can set `rollbackPolicy` (`'allow'`, `'block'`, or `'custom'`) and override lifecycle methods:

```ts
import { Scene } from '@quajs/engine'

export class MiniGameScene extends Scene {
  readonly name = 'harbor-dice'
  readonly rollbackPolicy = 'custom'

  async init() {}
  async run() {}

  async onRollback(ctx) {
    // Redirect rollback to the story node reached before entering the minigame
    if (ctx.direction === 'rollback') {
      return { mode: 'redirect', target: { point: { sceneId: 'harbor', nodeId: 'before-dice' } } }
    }
    return 'default'
  }

  async onBeforeSave(ctx) {
    return {
      mode: 'custom',
      metadataPatch: { subtitle: 'Harbor Dice Minigame' },
      extraData: { diceRound: 3 },
    }
  }

  async onAfterSave(ctx) {
    // Post-save notification or cleanup
  }

  async onBeforeLoad(ctx) {
    // Return 'default', { mode: 'block', reason }, or { mode: 'custom', handler }
    return 'default'
  }

  async onRestore(ctx) {
    // Rebuild derived scene runtime state after slot restoration
  }
}
```

### Resolution contracts

| Hook | Return value | Behavior |
| --- | --- | --- |
| `onRollback` / `onResolveRollback` | `'default'` \| `{ mode: 'block', reason? }` \| `{ mode: 'redirect', target }` \| `{ mode: 'custom', handler }` | Run default rollback, block it, redirect to another target, or execute a custom `handler(ctx)` that may optionally call `ctx.runDefault(...)` |
| `onBeforeSave` | `'allow'` \| `{ mode: 'block', reason? }` \| `{ mode: 'custom', metadataPatch?, extraData? }` | Allow saving, block saving (e.g., during locked cutscenes), or attach extra slot metadata and custom data |
| `onBeforeLoad` | `'default'` \| `{ mode: 'block', reason? }` \| `{ mode: 'custom', handler }` | Run default load, block it, or orchestrate restoration inside `handler(ctx)` and optionally call `ctx.runDefault()` |

## 3. Plugin-level and engine-level hooks

For cross-scene rules (combat systems, economy rules, ironman modes):

- **Engine plugins (`EnginePlugin` / `BaseEnginePlugin`)**: Implement `onResolveRollback`, `onBeforeRollback`, `onAfterRollback`, `onBeforeSave`, `onAfterSave`, `onBeforeLoad`, and `onAfterLoad`.
- **Engine-level registration**: Pass `lifecycle` to `new QuaEngine({ lifecycle })`, or register dynamically with `const dispose = engine.registerLifecycleHooks({ ... })`.

```ts
const dispose = engine.registerLifecycleHooks({
  async onBeforeSave(ctx) {
    if (engine.getScopeValue<boolean>('battle', 'inCutscene')) {
      return { mode: 'block', reason: 'Saving is disabled during settlement' }
    }
    return 'allow'
  },
  async onResolveRollback(ctx) {
    if (ctx.currentSceneName === 'ironman-trial') {
      return { mode: 'block', reason: 'Rollback is disabled in ironman mode' }
    }
    return 'default'
  },
})
```

### Evaluation order and fault isolation

- **Rollback resolution**: Evaluates the active scene's `rollbackPolicy` and `Scene.onRollback`, followed by engine-level `lifecycle.onResolveRollback` and registered plugins' `onResolveRollback`. The first `block`, `redirect`, or `custom` resolution wins; custom handlers can still call `ctx.runDefault()`.
- **Save and load**: `onBeforeSave` and `onBeforeLoad` run in the same scene → engine → plugin order. Any `block` aborts the operation, while multiple `custom` save results merge their `metadataPatch` and `extraData` into the slot.
- **Runtime package isolation**: If a scene or plugin owned by a Runtime QPK throws inside a save/load/rollback hook, the Fault Boundary catches the error and quarantines that package without breaking the host game's save or load flow.

## 4. Deterministic RNG and managed timers

Avoid raw `Math.random()` and global `setTimeout` inside gameplay logic and runtime packages:

- Use `engine.createScopedRandom(scopeId, seed?)`: stream state is stored in `state.engine.runtime.randomStreams`, staying synchronized across saves and rollbacks for reproducible results.
- Use `engine.timers.setTimeout` / `engine.timers.setInterval`: timers are owned by the engine/package, can be deterministically advanced in tests with `engine.timers.advance(ms)`, and clear automatically on package disable, quarantine, or unload.
