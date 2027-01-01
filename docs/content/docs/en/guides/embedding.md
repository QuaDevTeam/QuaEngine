---
title: "Embedding in existing apps"
description: "Separate lifecycle, input, storage, asset, and build responsibilities when integrating QuaEngine into an existing host app."
order: 5
---

## Choose the integration boundary

If you already have an exported story module artifact, start with [Embedding exported modules](/docs/en/guides/exported-module) for deliverables, parent project directories, and startup entry points. This page covers source-level integration along with shared lifecycle and security boundaries.

When embedded, QuaEngine owns narrative state, choices, progression, saves, and audio intent, and the renderer projects that state onto the UI. The host app owns page layout, accounts, business navigation, and permissions. Never drive story progression from the host by mutating DOM nodes, scene nodes, or renderer snapshots directly.

| Integration mode | Available entry | Boundary notes |
| --- | --- | --- |
| Region inside a Web page | `QuaWebDomRenderer` or Vue, React, Svelte adapters | Import public packages with your existing bundler and mount inside a dedicated container |
| Web game inside an iframe / WebView | Independently deployed Web build | Runs in its own JS realm; test WebView file protocols, media, storage, and host bridges on real targets |
| Existing Creator / Godot project | Creator `start()` options / Godot module lifecycle | Mount under a parent container with scoped input, account storage, and close callbacks; keep generated directories separate from authored projects |
| Library or subview inside a native app | Native C ABI 1 library export | macOS only today; isolated Hermes VM where the parent app supplies `CAMetalLayer` and drives `tick` and `poll` |
| Unity project | Exported UPM package and `QuaEngineHost` | Initial 6.3 LTS integration; isolated VM under a parent Canvas, still awaiting Unity Editor and Player verification |

**`QuaEngine.getInstance()` and the global shortcut helpers (`initEngine`, `loadScene`, `dialogue`, etc.) share a singleton entry point.** Multiple renderers can subscribe to that singleton session, whereas global shortcut helpers cannot drive independent stories in parallel inside the same JS realm, and calling `resetInstance()` only clears the global reference without destroying an active session. When you need multiple independent sessions in one JS realm—or an embedded session that never touches global singleton state—construct `new QuaEngine({ isolated: true, assets: { adapter }, store: { storage }, ... })` with per-instance storage namespaces and call instance methods directly (or isolate sessions across separate iframes or host JS realms rather than bundling duplicate engine copies).

## Integrate into an existing Web build

Keep the host app's Vite config, routing, and entry files, and add `@quajs/vite-plugin` only where you need QuaScript compilation and QPK assets. Do not overwrite the host's `index.html`, build output folder, or service worker for an embedded story region, and verify Vite plugin ordering and HTML injection inside the host project.

Import from public package entry points and pin a matching `@quajs/*` release set (currently `0.4.0` for engine, renderers, and plugins, `0.3.0` for QuaUI, and `0.2.0` for QuaAudio and QuaLix; if testing unreleased changes from source, build all packages from the same commit). Pull in only the framework adapter you use instead of bundling Vue, React, Svelte, or other target cores together.

In SSR apps, instantiate Web asset adapters, the engine, and the renderer strictly after client mount. Do not touch `document`, IndexedDB, `AudioContext`, or browser storage APIs on the server. If you recreate sessions during React effect cleanup or route transitions, await full teardown of the previous session before creating the next one so development double-mounting never spawns parallel sessions.

The example below mounts the renderer **after the engine has already initialized**; business setup, asset loading, and story start stay in your own session factory:

```ts
import type { QuaEngine } from '@quajs/engine'
import { QuaWebDomRenderer } from '@quajs/renderer-web/dom'
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'

export async function mountStory(container: HTMLElement, engine: QuaEngine) {
  // The host gives container concrete dimensions; tabIndex allows keyboard focus inside this region
  container.tabIndex = 0
  let active = true
  const renderer = new QuaWebDomRenderer({
    container,
    pipeline: engine.getPipeline(),
    assets: engine.getAssets(),
    initialView: engine.getViewState(),
    plugins: createVisualNovelWebRendererPlugins({
      input: {
        target: container,
        pointerTarget: container,
        keyboardTarget: container,
        gamepad: false,
        enabled: () => active && container.contains(container.ownerDocument.activeElement),
      },
    }),
  })
  try {
    await renderer.mount()
  } catch (error) {
    await renderer.unmount()
    throw error
  }
  return async () => {
    active = false
    await renderer.unmount()
  }
}
```

This cleanup function releases only the `renderer` it created. If the route also owns `engine`, cancel host async tasks and subscriptions first, unmount the renderer, and then call `await engine.destroy()`. A singleton created via `getInstance` clears its reference once fully destroyed so a new session can be configured afterward; if the engine is shared, the host must own destruction rather than letting child components reset it. Report teardown errors and block overlapping sessions from starting; reclaim allocated resources on startup errors as well.

The mount container can live inside a split pane or modal instead of filling the viewport, as long as it has non-zero width and height. The renderer scales the fixed logical stage inside the container with letterbox bars—do not derive story coordinates from viewport `vw`/`vh`. Import styles explicitly and scope them so global resets do not leak onto host controls, and use Web layout helpers for coordinate conversion.

## Input, visibility, and media control

In standalone mode, the Web input plugin listens on the entire `document`. When embedded, narrow its scope: configure pointer and keyboard targets, focus guards, shortcut precedence, and gamepad ownership explicitly. Mark host buttons and toolbars with `data-qua-input-ignore` so clicks there do not advance dialogue. Let players move focus into the story via Tab or an explicit button so shortcuts never steal keystrokes from host text inputs.

Hiding the container with CSS, closing a modal, or calling `pausePlaytime()` **does not automatically pause story progression, auto-read, skip/fast-forward, animations, or audio**. Decide whether backgrounding keeps the session running or exits cleanly. When you need a real pause, control input, auto-advance, and audio through engine/plugin state and pipeline intents rather than merely stopping the renderer or mutating media DOM nodes directly. There is no single pause API that freezes every feature plugin at once. Also release any held skip or fast-forward keys when focus leaves the story region so dialogue does not keep advancing while hidden.

Browser audio unlock requires a real user gesture; iframes, WebViews, and host media policies can all block autoplay. Scope unlock listeners appropriately, define mixing or ducking rules between story audio and host BGM, and test phone call interruptions, backgrounding, and resume. On session unmount, release `AudioContext`, media handles, object URLs, timers, and observers—hiding the view does not stop sound.

## Asset, account, and save isolation

The Web adapters default to IndexedDB databases named `QuaAssetsDB` and `QuaStore`. Multiple products or player accounts under the same origin must never share default database names: pass stable namespaces to `createWebAssetsAdapter({ databaseName })` and `createWebStoreStorage({ dbName })` (for example, combining product ID, environment, and account ID). Share asset cache databases only when version identity, trust policy, and licensing match exactly. Clear private account data on sign-out, but never wipe player saves during normal route navigation.

Resolve asset manifests, QPK files, and media URLs relative to the module's deployed base path rather than assuming the site root. Never ship the development VFS in production builds. Plan for network timeouts, request cancellation, retry prompts, storage quotas, and missing Runtime QPK notices. Keep hash and signature checks enabled in production, preserve runtime package dependencies in saves, and never bypass the QPK lifecycle by pushing loose scripts or assets over a host bridge.

When a player switches accounts in the host app, save or explicitly discard the active session first, destroy the engine, switch storage namespaces, and re-initialize. Pass host business state into the engine through logic APIs or plugins only. External side effects such as granting rewards or confirming purchases must be idempotent host transactions that never fire twice on re-render, replay, or rollback.

## Host messaging and security boundaries

Inside the same JS realm, communicate directly through engine and plugin APIs; internal game notifications and player intents stay on `@quajs/pipeline`. A host bridge serves only external system boundaries—never turn it into a second event bus between renderers and engine logic.

For exported modules, the SDK implements the `qua-embedded` v1 protocol with `open` and `cancel` requests plus `ready`, `result`, `error`, and `closed` messages, including `sessionId`, timeouts, and terminal-outcome deduplication; see [Embedding exported modules](/docs/en/guides/exported-module). Any custom protocol extension should also carry a version and correlation ID. Validate `event.origin`, `event.source`, message schema, and an action allowlist on receive, and pass an exact `targetOrigin` on send. Never expose arbitrary script evaluation, local file paths, raw store writes, or unvalidated jump commands. Apply the same rules to WebView native message handlers and test permissions, CSP, iframe `sandbox` flags, cross-origin storage rules, and user-gesture limits in your real deployment environment.

Confirm that saves and business callbacks have settled before reporting a result to the host. Do not report player cancellation or errors as normal completion. Once the host navigates away, late async asset callbacks must never touch a destroyed session.

## Embedding in existing Creator and Godot projects

**Never point `projectDir` directly at your authored parent project.** Current project generators own the entire output directory and replace it on rebuild. Output into a dedicated generated directory first, then organize adapters, assets, and startup wiring on an integration branch with a clear split between generated and host-maintained files so nobody edits generated files by hand.

Godot host scripts expose `auto_start`, `standalone`, `content_root`, `storage_namespace`, `start_module()`, `stop_module()`, and `ready` / `closed` / `failed` signals. Set `standalone` to `false` when embedding so the module respects the parent `Control`'s bounds and focus, uses isolated storage and audio buses, and does not quit the parent app on close. Creator's exported runtime exposes `start(rootNode, options)` with `embedded`, `input`, `layout`, `storageNamespace`, and `onClose`. Pass scoped input and layout bridges when embedding; teardown cleans up the renderer, app instance, and resources before notifying the host. See [Godot standalone projects](/docs/en/platforms/godot) and [Cocos and Creator workspaces](/docs/en/platforms/cocos).

Generators produce standalone workspace layouts; the parent project remains responsible for wiring its own scenes, Canvas, Camera, asset imports, and native SDKs. Unity mounts `QuaEngineHost` from the exported local UPM package under a parent Canvas; see [Unity integration and embedding](/docs/en/platforms/unity).

Every release artifact still allows only one active target core family. Cross-platform logic can share `@quajs/renderer-scene` and `@quajs/scene-host`, never another platform's bootstrap code. Embedding does not lift Godot's or Unity's build-time static-QPK constraints. A passing standalone build does not mean parent-project integration is done—check version ranges and verification limits in [Host compatibility](/docs/en/platforms/compatibility).

## Integration acceptance checklist

Before shipping, test directly in the real host environment: opening and closing the story repeatedly, closing before initialization finishes, retrying after load failure, split-pane resizing and safe-area layout, keeping shortcuts out of host text inputs, window blur while holding skip/fast-forward, media behavior when hidden, save/load across consecutive opens, multi-account storage isolation, offline and missing-QPK handling, late async callbacks, and memory/resource cleanup on unmount. For iframe integrations, also test cross-origin message rejection, page reload, and browser Back navigation. Record the host version, OS, engine commit hash, and asset version in your sign-off notes—unit tests and mocks do not replace real-environment verification.
