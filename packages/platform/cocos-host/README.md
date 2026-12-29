# @quajs/cocos-host

Platform contracts for Cocos projections, imported resources and persistent files.
Game state and progression remain in QuaEngine; input returns through pipeline
events. `./testing` supplies a recordable fake host.

Generated Creator 3.8.8 workspaces use the concrete `./creator-runtime` entry.
Creator supplies `cc`; QuaEngine packages do not bundle the SDK. In generated
projects Quack's target resolver performs this wiring; the business entry receives
the host through `bootstrap(services)`. The following is the host factory seam
for custom Creator integration, with an existing Canvas node/imported effect:

```ts
import { createCreatorPreviewFileBridge } from '@quajs/cocos-host/creator-preview-storage'
import { createCocosCreatorRuntimeHost } from '@quajs/cocos-host/creator-runtime'
import * as cc from 'cc'

const host = createCocosCreatorRuntimeHost({
  cc,
  rootNode: canvasNode,
  namespace: 'dev.example.game',
  native: cc.native,
  projectionEffect: importedEffect,
  audioProcessor: cc.sys.isNative ? globalThis.__quaCreatorAudio : undefined,
  videoDecoder: cc.sys.isNative ? globalThis.__quaCreatorVideo : undefined,
  previewFiles: cc.sys.isNative
    ? undefined
    : createCreatorPreviewFileBridge({
        indexedDB: globalThis.indexedDB,
        namespace: 'dev.example.game',
      }),
})
```

`projectionEffect` is the Creator-imported effect emitted by Quack from the
`./creator-effect` export. It projects lighting, tone, backdrop blur and QSS
`filter` on actual sprites. A UI node with `blur()` is drawn off screen with its
children and shown as one picture; blur always comes last, so a colour filter that
clips after it can differ slightly from CSS. Layers `1 << 18` and `1 << 19` are
reserved for these passes. Image frames preserve the original transparent canvas; render textures
use their captured rectangle. Fonts are imported Creator Font assets. Font IDs,
logical asset names and package provenance remain distinct from physical files.

The native globals above are registered by the static products copied from
`./creator-native-products` and compiled into the generated macOS project.
Supplying the names without compiling those products does not provide audio
processing or video decoding. The generated project supplies the wiring;
custom hosts may instead inject compatible optional bridge implementations.

Native files use `native.fileUtils.getWritablePath()` beneath the namespace.
Preview files use a separate IndexedDB database of byte arrays, avoiding the
small quota and JSON expansion of localStorage. The file bridge stores bytes;
QuaEngine store and settings adapters retain ownership of their data. A custom
host may inject its own bridges through `./creator`.

Canvas resize notifications are measured after Creator updates its camera.
The generated standalone web-desktop shell sets `screen.exactFitScreen` before
subsystem initialization so browser resize reaches Creator's screen adapter.
Input is converted from Creator UI coordinates to logical stage coordinates and
forwards mouse buttons, two-axis wheel deltas, and keyboard modifiers;
letterbox clicks do not advance the story.

## Rendering, text, and dynamic 2D

Concrete Creator box projection preserves rounded borders using an inset rounded stroke instead of rectangular edge strips. QUI select decoration roles map to the optional `CocosHostBoxStyle.shape: "chevron-down"`; unsupported hosts retain a plain-box fallback. Host text measurement (`measureText`) reports styled width, line height, and baseline metrics for mixed-style QuaUI runs. QuaLix (`.qlx`) static and animated textures decode into transient Cocos sprite frames alongside standard PNG/WebP/JPEG assets, and optional `embed`, `live2d`, and `spine` sub-hosts can be registered on the Creator runtime host so `<Embed>` slots and dynamic 2D models mount native Creator nodes in place.

Capture uses an actual `RenderTexture` and returns PNG bytes; native and Web GPU row origins are handled separately. Native JSB receives a minimal cancellation implementation only when its runtime lacks `AbortController`.

## QPK assets and video

Opaque QPKs are Creator `.binary` resources imported as generic `cc.Asset`; the runtime accepts `ArrayBuffer` and typed-array `nativeAsset` values while preserving byte offsets (`.bin` is reserved for CCON, and a `BufferAsset` type filter does not match this generic importer). On native JSB, generic assets may expose only `nativeUrl`; the injected `native.fileUtils` reads the Creator-resolved packaged file. This path must be verified in the actual app and covered separately from Web typed-array fixtures.

Video transport options remain optional. The concrete runtime uses SDK `VideoPlayer` on supported Creator Web and an injected AVFoundation decoder on macOS. Generated Creator Web shells enable transparent Canvas before graphics initialization and isolate the game container stacking context; SDK `VideoPlayer` uses a negative `z-index` (both are required for visible backgrounds beneath UI), sits below Canvas UI outside GPU-only screenshots, and requires HTTP Range for seekable imported video. QSS `filter` applies to every video: because SDK `VideoPlayer` is a DOM element, `creator-dom-video.ts` sets CSS filters and opacity on it (including ancestor blur and opacity) rather than drawing the ancestor off screen, keeping surrounding content sharp.

On macOS, Quack copies the static decoder from the public `./creator-native-products` build entry into the standalone workspace without modifying the installed Creator SDK. Decoded RGBA frames are bounded to 4096 per dimension / 8M pixels, with at most eight video handles, and uploaded into transient Cocos textures. Missing native decoding retains the authored poster fallback, and both implementations release native handles, listeners, and textures at node teardown. Arbitrary video/image layer ordering and non-muted video/audio synchronization have not been accepted by the full-screen muted H.264 fixture.

## Creator 3.8.8 audio processing

The concrete runtime uses Creator's existing SDK audio player/context in preview and an injected static `AVAudioEngine` PCM product on macOS. Processed audio multiplies track, bus, and master gain without restarting or unpausing handles, and supports gain above unity, eight biquad filter types at track/bus/master scope, seek/loop, pitch-changing playback rate `0.25–4`, 3D/HRTF spatial placement (WebAudio `PannerNode` in Creator Web preview and `quajs_audio_hrtf` with front-voice tone correction on macOS), and device-driven natural endings. Room acoustics and live audio effects are unsupported on Cocos and play dry after a one-time warning. Player state is transient; intents remain engine-owned. Generic `AudioSource`-only hosts advertise each optional capability separately, retain the SDK `[0, 1]` volume clamp (declaring amplification unsupported), and warn without taking over game policy. Generated workspaces copy the public native product and compile it locally without SDK edits or repository links.

macOS bounds: 32 handles, 64 MiB decoded stereo PCM per clip, 256 MiB total, and 16 filters per EQ stage; sample interpolation and filter processing run in a source-node callback with preallocated buffers. A short mutex coordinates projection and inspection, so this is not a hard realtime guarantee. Inspection samples the processor output (4096 samples), not OS audio capture. Preview requires the verified Creator 3.8.8 SDK `AudioPlayer` seam; generic hosts retain optional best-effort capabilities.

## Validation

Validate changes with this package's `test`, `typecheck`, and `build`, followed by `renderer-cocos` checks and real Creator preview/native execution. Fake-host and Creator drawing fixtures verify metadata and geometry, while visual review checks actual slider thumb and select chevron shapes in addition to panel bounds, as well as real browser video pixels. Fake-host tests, posters, warnings, or projection fields are never evidence of GPU rendering, physical input, video decoding, or audible output. In the demo, `test:cocos:media` checks actual device playback and timeline transforms, `test:cocos:media:parity` rejects capability gaps, and the review scripts record exact tested evidence and remaining coverage.
