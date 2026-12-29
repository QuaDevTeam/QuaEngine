---
name: quajs-plugin-audio
description: Use, document, or modify @quajs/plugin-audio. Covers audio intent projection, BGM/voice/SFX/ambient playback, buses, gain, EQ, live effects, automation, QuaScript audio decorators, WebAudio renderer boundary, settings, runtime package provenance, and validation.
---

# @quajs/plugin-audio

Use this skill for `packages/plugins/audio`, audio renderer entries, audio QuaScript decorators, or audio examples.

## Responsibility

`@quajs/plugin-audio` owns engine-side audio intent projection for voice, BGM, SFX, ambient tracks, buses, gain, EQ, automation, and chapter-aware voice mapping. Actual decoding/playback is renderer work, usually `@quajs/renderer-web/audio` plus `@quajs/renderer-web/plugins/audio`, `@quajs/renderer-vue/plugins/audio`, or `@quajs/renderer-cocos/plugins/audio`. QPK bundles enable QuaAudio (`lossless` + sharded `.qaab` banks and streaming `.qaa`) by default: Web (`@quajs/renderer-web/audio`) decodes via bounded LRU caches and `@quajs/quaaudio/web-audio`, Native (`quajs_native_app` `native-audio-rodio`) streams `.qaa` cluster-by-cluster via `QaaStreamDecoder` and caches `.qaab` banks via `SolidBankArchive`, Godot decodes natively in `quajs_godot_runtime`, and Unity/Cocos materialize pre-decoded WAV assets under `QuaMedia/` / `qua-media/` indexed by content SHA-256 without changing authored logical paths.

Engine core must not perform WebAudio or DOM work.

## Setup

```ts
import { QuaEngine } from '@quajs/engine'
import { AudioPlugin } from '@quajs/plugin-audio'

const engine = new QuaEngine()
const audio = new AudioPlugin({
  maxConcurrentSfx: 16,
  maxConcurrentSfxPerAsset: 4,
  defaultProjection: {
    buses: {
      master: { gainDb: -3 },
      bgm: { gainDb: -8 },
      voice: { gainDb: 0 },
      sfx: { gainDb: -4 },
      ambient: { gainDb: -10 },
    },
  },
})

engine.use(audio)
await engine.init()
```

`AudioPluginOptions` supports `maxConcurrentSfx` (default `16`) and `maxConcurrentSfxPerAsset` (default `4`) to bound concurrent non-looping SFX tracks in engine projection during rapid triggering or fast-skip, plus `voiceInterruptFadeOutMs` (default `100` ms) for smooth linear volume fade-out when an interruptible voice line is advanced past (`USER_ADVANCE`), hidden (`DIALOGUE_HIDE`), interrupted by fast-forward/skip, or replaced by the next line or Backlog voice replay. Sequential `playVoice` calls automatically replace prior `interruptible !== false` voices in `projection.voices` while renderers (`@quajs/renderer-web/audio`, `@quajs/renderer-scene`, `quajs_native_app` Rodio) detach the outgoing voice onto a retiring fade-out chain so outgoing voices smoothly ramp to `0` without abrupt clicks or zombie projections; explicit `interruptible: false` voices remain active until stopped or completed. During active `fast-forward` or `skip` (`skipMode: 'all'`, or already-read lines in `skipMode: 'read'`), interruptible story voices are suppressed from starting audio decode/playback while `currentLineVoice` metadata is still projected for `@quajs/plugin-backlog` (`voiceReplay: true`), and stopping fast-forward while resting on an un-advanced dialogue line (or landing on an unread line in `skipMode: 'read'`) plays that resting line's voice. Renderer `audio/error` events carrying `trackId` evict the failed track from `projection` so broken assets never wedge `voices` / `sfx` / `bgm`.

When `@quajs/plugin-settings` is present, audio contributes developer defaults and player volume preferences. Player settings are profile preferences and are not restored by story save/load.

## Runtime API

Use the initialized plugin instance in game code:

```ts
await audio.playBGM('audio/bgm/night.ogg', { loop: true, fadeInMs: 800 })
await audio.playVoice('voice/ch01/unit7-001.ogg', { characterId: 'unit7', lineId: 'unit7-001' })
await audio.playSFX('audio/sfx/access-granted.ogg')
await audio.playAmbient('audio/ambient/rain.ogg', { loop: true, id: 'rain' })
await audio.stopBGM({ fadeOutMs: 500 })

await audio.setGain('bgm', -12, { fadeOutMs: 300 })
await audio.setPlaybackRate('bgm', 1.5) // content speed and pitch, 0.25–4
await audio.setEq('voice', [{ type: 'highpass', frequency: 120, q: 0.8 }])
await audio.setAutomation('master', 'gainDb', {
  points: [{ at: 0, value: -6 }, { at: 1000, value: 0 }],
})
```

Compiler/runtime helper exports ending in `WithEngine` are for generated QuaScript and integrations; prefer plugin instance methods in game code.

Compiler lowering exports such as `scriptCompiler` and `createAudioDecoratorCompiler` belong only to `@quajs/plugin-audio/script-compiler`. Do not re-export or import them from the runtime root, because browser apps that only need `AudioPlugin` must not load Babel/compiler dependencies.

## QuaScript Decorators

The package exports mappings and compiler lowering from `@quajs/plugin-audio/script-compiler`.

```qs
@AudioChapter('ch01', {
  bgm: 'audio/bgm/ch01.ogg',
  voiceMap: {
    'ch01:1': 'voice/ch01/unit7-001.ogg',
    'unit7-custom': 'voice/ch01/unit7-custom.ogg'
  }
})
@PlayBGM('audio/bgm/ch01.ogg', { loop: true, fadeInMs: 600 })
Narrator: Rain folds over the station roof.

@LineId('unit7-custom')
@PlayVoice()
Unit-7: Signal integrity restored.
```

Decorators:

- `@AudioChapter(chapterId, options?)`: configures `voiceMap`, `bgm`, `defaults`, and metadata.
- `@LineId(lineId)`: overrides generated line id for the current dialogue.
- `@PlayVoice(asset?, options?)`: uses `asset` or current chapter `voiceMap[lineId]`; adds `lineId`, `chapterId`, and speaker `characterId` when available.
- `@PlayBGM(asset, options?)`, `@PlaySFX(asset, options?)`, `@PlayAmbient(asset, options?)`.
- `@SetAudioGain(target, value, options?)`.
- `@SetAudioEq(target, bands, options?)`.
- `@SetAudioAutomation(target, propertyPath, curve, options?)`.
- `@StopAudio(target?, options?)`, `@PauseAudio(target?, options?)`, `@ResumeAudio(target?, options?)`, `@SeekAudio(target?, positionMs, options?)`.
- `@StopVoice(options?)`, `@StopBGM(options?)`, `@StopSFX(options?)`, `@StopAmbient(options?)`.

Common targets: `master`, `bgm`, `voice`, `sfx`, `ambient`, plus track ids where supported by projection.

## Animation Integration

For synced fades, use `@quajs/plugin-audio/animation` with `@quajs/plugin-animation`:

```ts
import { fadeBgmIn } from '@quajs/plugin-audio/animation'

await audio.playBGM('audio/bgm/night.ogg', { id: 'scene-bgm', gainDb: -48, loop: true })
await animation.playTimeline(fadeBgmIn({
  target: 'audioTrack:scene-bgm',
  duration: 1200,
  toGainDb: -8,
}))
```

Audio automation and animation keyframe `easing` values use QuaEngine timing function strings such as `easeOutCubic`, `cubic-out`, `ease-in-out`, or `cubic-bezier(...)`.

## Renderer Boundary

Browser autoplay policy is handled by the Web renderer runtime. Autoplay blocks are not engine audio errors; pending tracks should start after a valid user activation unlocks WebAudio. Native window product runtimes may use an opt-in renderer-local backend such as `quajs_native_app`'s `native-window,native-audio-rodio` feature combination; it must consume engine-owned audio projection and QPK-loaded bytes only. The rodio native backend reports naturally finished non-looping tracks as standard `audio/ended` renderer intents, preserves `stopping` long enough to apply renderer-local fade-out, schedules `playAt` / `delayMs`, and applies `fadeInMs` / `fadeOutMs` without mutating engine state. Native audio backends that report completion, interruption, unlock, or playback errors should use `audio/ended`, `audio/interrupted`, `audio/unlocked`, and `audio/error` through the native renderer intent bridge instead of adding a native-specific event path.

The demo native artifact and `dev:native`/`native:e2e` commands enable `native-audio-rodio` and project `demo-native-bgm` from the existing QPK title and story BGM assets. `@quajs/engine-native` maps plugin BGM/voice/SFX/ambient tracks to the Quack `audio` asset kind by default while retaining the track kind separately for playback policy and resource ids. The complete native E2E must prove that real title/story navigation drives backend load/start commands, reaches a non-zero peak active-track count, and returns to zero active tracks after shutdown. Do not treat an isolated frame or command-plan metrics alone as proof of a real audio backend when the feature is disabled.

Native Rodio projection supports bounded processing stages for each track, its bus, and the master bus. EQ stages use the standard biquad types exposed by the audio projection, and automation may target gain or EQ parameters with strictly increasing points and Qua easing. Processing controls are renderer-local and updated without restarting a playing source; native capability declarations must continue to describe only the decoder/backend actually compiled into the artifact. WebAudio and native scheduling share the projection shape, but native and Web are not claimed to be sample-identical.

Audio handles, decoded buffers, WebAudio nodes, Cocos handles, and scheduling internals are renderer-local transient resources. Engine/store owns audio intent.

### Audio Memory Management & Multi-Target Lifecycle

- **Zero-byte asset metadata lookup**: `AssetManager.getMediaMetadata` resolves audio duration/sample-rate directly from in-memory `AssetProvider` or mounted QPK `StoredBundle.manifest.assets` records without triggering HTTP fetches in Vite dev VFS or deserializing binary payloads from IndexedDB.
- **Zero-JS-copy QuaAudio WASM decode & streaming**: `@quajs/quaaudio` writes planar `f32` directly into `AudioBuffer.getChannelData(c)` from WASM linear memory and releases temporary WASM output buffers in `finally` (`qaa_release_last_output`). Standalone `.qaa` tracks `>= 15s` stream via `openQuaAudioWebStream` in 2-second lookahead chunks instead of allocating full-track `AudioBuffer`s.
- **Kind-isolated WebAudio caches**: `@quajs/renderer-web/audio` isolates `AudioBuffer` retention by track kind (`voice`: max 2 idle buffers / 8 MiB so one-shot dialogue lines do not evict UI SFX; `sfx`: dedicated 16 MiB LRU; `bgm`/`ambient`: 32 MiB idle LRU) and unmounts `.qaab` solid banks from WASM on bundle/asset eviction. `DialogueTypewriterRuntime` decodes tick clips once into WebAudio `AudioBuffer` (with a bounded 4-element `<audio>` pool fallback when `AudioContext` is absent) and disposes handles when dialogue hides.
- **Multi-target host memory rules**:
  - **Unity (`QuaEngineHost.cs`)**: Non-owned `AudioClip`s loaded via `Resources.Load<AudioClip>("QuaMedia/...")` must call `Resources.UnloadAsset(clip)` when unreferenced on `resource_release` / `ReleaseProjection`; `LoadBytes` must call `Resources.UnloadAsset(asset)` after copying `TextAsset.bytes`.
  - **Godot (`quajs_godot_runtime` + `host.gd`)**: Decode via `decode_qaa_f32_only` / `decode_track_f32_only` and feed `QuaAudioHrtf::open_pcm16` directly from `AudioStreamWAV.data` without duplicating raw WAV byte dictionaries.
  - **Cocos macOS (`creator-native-audio-product.ts`)**: Active handles for the same path share `std::shared_ptr<PcmClip>`, and short clips (`<= 1 MiB`) use an 8 MiB `shortSfxCache` LRU cleared on engine shutdown.
  - **Native Rust (`quajs_native_app`)**: `NativeAudioPlaybackBackend` retains `loaded_assets` while any concurrent track references `media_resource_id` and prunes unreferenced assets on `drain_audio_events`; `NativeQpkPackageAudioHost` prunes unmounted bundle entries from `solid_bank_cache` / 8 MiB `qaap_sfx_cache`; `RodioAudioPlaybackDriver` caches short SFX (`<= 5s`) as shared `Arc<[f32]>` within an 8 MiB budget.
  - **Scene renderer (`@quajs/renderer-scene`)**: `dialogue` typewriter pins `active-sound` while `revealing` is true, caps concurrent tick handles to 4, and arms a fallback timer when `audioHandle.onEnded` is absent.

Play helpers look up a missing duration before they commit. Apply a play to the latest projection through `startTrack`; never write back a projection read before an `await`. Each channel starts tracks in request order, and stop or package cleanup cancels pending starts. `pauseAudioWithEngine` changes only `playing` tracks, `resumeAudioWithEngine` only `paused` ones, and seek skips `stopping` and `stopped` tracks.

BGM crossfade is represented in engine-owned projection, not renderer-owned history. When a new BGM is played with `crossfadeMs`, the previous current BGM remains in `bgmOutgoing` as a `stopping` track with fade metadata while the new `bgm` track fades in. Renderers consume both projected tracks and report the outgoing track's `audio/ended` event so the plugin can clear it.

Cocos native playback calls must be idempotent for unchanged intent. Volume/EQ,
layout, dialogue, and animation refreshes must not call `play()` again on an
already playing or naturally ended native handle. Keep scheduled starts stable,
pause/resume explicitly, and report `audio/ended` once when a projected fade-out
finishes; native `stop()` need not emit a natural-end callback. This transport
bookkeeping is transient renderer state. Late native handles created after
renderer teardown must be stopped and disposed without starting playback.

## Runtime Packages

Audio asset refs and projections must preserve `contentPackageId` and `requiredRuntimePackages`, including outgoing BGM crossfade tracks. Tag tracks and chapters, never the projection root: gains, listener and unlock state stay when a package stops. Runtime package unload should clear audio entries owned by or dependent on the unloaded package. The same cleanup runs in `onRuntimePackageDeactivate`, so a disabled, quarantined, dormant or replaced package goes silent. Applying unchanged settings must not bump the projection revision.

Steps of a runtime package receive a package-scoped engine facade as `ctx.engine`, possibly a new one per step. Key plugin state (SFX limits, start queues) by `engine.getStore()`, never by the engine object.

Use `@PlayVoice(null)` for a deliberately unvoiced line, or a computed key that returns `null` on an unvoiced branch. This fades any interruptible voice, clears the current replay target, and requests no asset. Keep the original dialogue and player choice. Check both possible returns of the expression. The desktop Native adapter routes the final game mix with `audio/select-output` and `audio/outputs`. HRTF and spatial profiles remain processing settings. Preserve the settings peer as an external dependency so registration and UI use the same registry.

## Validation

For audio package changes, run:

```bash
pnpm --filter @quajs/plugin-audio test -- --run
pnpm --filter @quajs/plugin-audio typecheck
pnpm --filter @quajs/plugin-audio build
```

Also run affected renderer audio package tests/builds when renderer projection contracts change.

## Review Checklist

- Does the plugin update engine-owned audio projection only?
- Are WebAudio/Cocos resources kept out of engine/plugin authority?
- Do QuaScript decorators preserve chapter/line id behavior?
- Are settings split into developer defaults and player preferences?
- Are runtime package asset refs package-aware?
- Are EQ bands and automation points validated for finite ranges, bounded counts, and supported property paths before reaching a native backend?
- Does native audio keep processing controls renderer-local and avoid restarting sources for parameter updates?
- If audio API, decorator, settings, or projection behavior changed, was this skill updated?


## Development playback inspection

The Web renderer's optional audio sub-entry exports `getWebAudioPlaybackEntries(pipeline)`: copied handle metadata for position, decoded duration and playing/scheduled/paused/pending/suspended states. Sampling must never create/unlock a context, decode an asset, restart playback or write engine state. Registrations are scoped to each pipeline and removed on renderer teardown. Editor debug controls call injected plugin helpers through the preview runtime and existing pipeline; never mutate WebAudio handles directly.

`seekAudioWithEngine` republishes an immediate `playAt` along with `seekMs` so repeated seeks/replay at the same offset restart the source. Web resume preserves the held offset only if seek/scheduling intent is unchanged; an explicit seek from paused state uses the requested offset. The scene debugger smoke checks real PCM duration, all four channels, pause and seek. These checks do not establish native playback parity or subjective audio quality.

## Three-target media review

`demo/scripts/cocos-media-review.mjs` drives the same injected AudioPlugin commands against production Web, Creator web-desktop and macOS. Use generated PCM fixtures in the demo QPK; inspect real WebAudio/AudioSource clocks, four channels, ended counts, pause/resume, seek, loop, gain, crossfade and fade-out. Web playback inspection additionally copies effective gain and EQ node parameters; it never mutates playback. Concrete Creator processing is checked using output PCM and live content clocks, never inferred from metadata. Generic hosts must report unsupported capabilities honestly. Device clock checks do not establish subjective audio quality. `test:cocos:media:parity` must reject remaining capability gaps.

Processing mutations (`setGain`, `setEq`, `setAutomation`, `setPlaybackRate`) must advance AudioViewProjection.revision even while paused, because framework adapters watch that revision. Creator runtime applies track × bus × master linear gain to existing AudioSource handles without replaying them. Inspect actual device volume after parameter updates, not only projection fields.

Paused Web playback recreates a buffer source at the held offset without replaying fade-in. The optional AudioSource-only bridge records a pending offset and reapplies it on STARTED, because that SDK device can reset a prior seek; the processed native bridge seeks its PCM content clock directly. Stop/dispose must clear pending offsets and remove event listeners. Test both clocks and gain after resume. Generic AudioSource-only hosts clamp gain above unity; the concrete processed bridge projects amplification and must pass rendered PCM checks.


## Creator processed audio parity

Play options accept `playbackRate` (finite 0.25–4); `audio.setPlaybackRate(target, rate)` and `@SetAudioPlaybackRate(target, rate)` update existing engine-owned tracks without changing identity, provenance, start/seek intent or paused state. This changes pitch with speed. Web derives content time from offset + elapsed context time × rate, re-anchoring on live changes; pause/resume preserves the offset.

Creator 3.8.8 preview uses its imported AudioPlayer and existing SDK-owned context/activation, adding transient gain, biquads and rate projection. It never creates its own context, DOM player, object URL or autoplay policy. The concrete SDK seam is validated against 3.8.8; unsupported host adapters retain optional-capability behavior. macOS workspaces copy the public `cocos-host/creator-native-products` audio source and register a static AVAudioEngine PCM processor. Imported local clips decode to bounded stereo Float32 PCM (64 MiB per clip, 256 MiB total, 32 handles). Rate uses linear resampling; eight normalized Web Audio biquads project track/bus/master EQ (16 bands per stage). Controls preserve filter histories; stop/seek resets them. The output callback performs no allocation, and shares a short bounded control mutex with projection/inspection. It is not a hard realtime guarantee.

Concrete processing supports gain above unity without the AudioSource volume clamp. Host `audioGainAboveUnity`, `audioEq`, `audioPlaybackRate` report capabilities; generic hosts may warn/fallback. Device/output PCM inspection is bounded to 4096 samples and does not establish subjective listening or OS audio capture.

Run affected plugin/Web/Host/Cocos tests, typechecks and public builds, then generate and independently build the workspace with Creator. `pnpm --filter demo test:cocos:media:parity` checks actual PCM amplitude/frequency, eight EQ types across track/bus/master, live 1.5x rate, paused 0.5x changes, resume, typed 2x natural end, gain, fades/crossfade, image timelines and video. Zero gaps is required; do not replace processing checks with projection fields.

Looping Web audio must normalize its held content offset to the decoded buffer duration before creating a resumed source, including playback-rate changes and multiple elapsed loops. Verify the source start offset as well as the displayed clock.

## Unity projection entry

Renderer metadata includes the matching @quajs/renderer-unity/plugins feature entry, reusing renderer-scene and engine/pipeline/QPK authority. Entry availability does not establish Unity host parity; consult qua-unity-renderer for uGUI limits and pending SDK/Player acceptance. Update mappings and adapter tests together.

## Spatial Audio & HRTF

`@quajs/plugin-audio` owns engine-side 3D spatial / binaural HRTF projection:

- **Contracts & helpers**: `AudioSpatialProjection` (`enabled`, `mode`: `'cartesian' | 'polar' | 'stage' | 'character'`, `panningModel`: `'hrtf' | 'equalpower'`, `distanceModel`: `'linear' | 'inverse' | 'exponential'`, `azimuthDeg`, `elevationDeg`, `distance`, `position`, `stageX`/`stageY`, `characterId`, `refDistance`, `maxDistance`, `rolloffFactor`, `cone`, `bakedBinaural`), `AudioSpatialListenerProjection`, `AUDIO_SPATIAL_PRESETS` (`whisper-left`, `whisper-right`, `stage-left`, `stage-center`, `stage-right`, `behind`, `overhead`, `follow-speaker`), `polarToCartesian`, `cartesianToPolar`, `stagePointToPolar`, `resolveAudioSpatial`, `resolveAudioListener`.
- **Default placement**: `new AudioPlugin({ defaultSpatial: { voice: … } })` places every track of a kind that names no `spatial`. A call wins over the chapter defaults, and those win over the plugin default. Opt one line out with `spatial: { enabled: false }`; do that for sound inside headphones or on a phone. `refDistance` is where a track has its authored level, so raise it to the stage depth when voices must keep their loudness against the BGM.
- **Rooms**: `audio.setRoom(name | { sizeMeters, decayMs, damping, level } | undefined)` and `@SetAudioRoom(...)` set `AudioViewProjection.room`, which is saved and lasts until the next call. `resolveAudioSpatial(spatial, { room })` gives each spatial track its share through `spatial.roomSend`. Set the room together with the background of a scene. Tracks without `spatial` stay dry. A name is a preset or a room of the game from `new AudioPlugin({ rooms: { attic: { … } } })`; the projection always stores the resolved numbers, so renderers and saves know no names. The editor reads `rooms` by syntax, so write them as literals to preview them there. Keep rooms subtle: presets sit 13–24 dB below a voice 1.5 m away.
- **Voice treatments**: render a treatment that stays the same for the whole line (phone, radio, tape, behind a door) into the file with `quack audio process` (see the Quack skill), which also runs processing that developers write themselves and plays on every target. Use a live effect only when the sound changes during play.
- **Live effects** (`src/effects.ts`): `new AudioPlugin({ effects: { 'weak-signal': { params, steps, inputDb?, levelDb? } } })`, the play option `effect: name | { name, params }`, `audio.setEffect(target, name, params?, { durationMs })`, `audio.clearEffect(target, name?)`, `@SetAudioEffect`, `@ClearAudioEffect`, and `automation` paths `effects.<name>.<param>`. A channel as target means its current tracks. Put `@SetAudioEffect` after the `@PlayVoice` it changes; an effect ends with its track. `amount` (0 clean, 1 treated) exists in every effect. The projection stores resolved steps, ranges and values, so renderers and saves know no names; do not add a lookup to a renderer. Unknown names and parameters throw, values are clamped. The plugin checks `effects` in its constructor. A QPK adds effects with `defineAudioEffectsWithEngine(engine, packageId, effects)` for its own content.
  - Publish the independent Rust libraries `quajs_audio_effects` and `quajs_audio_hrtf` on crates.io. Test the packaged README examples from a clean Cargo project. Rebuild and verify the WebAssembly processor after changes to the effects crate, including its manifest.
  - Steps, limits, presets and state helpers live in `@quajs/audio-effects`; the sound lives only in the crate `packages/native/crates/quajs_audio_effects`. Follow that package's README when changing a step, and never write a second implementation in TypeScript or with WebAudio nodes.
  - Order on a track: EQ, effects, gain, placement and room, bus. A fade therefore takes noise and echo along.
  - Web, Native, Godot and Unity run effects. Cocos plays clean and warns once. Web needs a secure context and `webSecurity.csp.allowWebAssembly`; otherwise it plays clean and warns once. Design and later phases: `docs/design/live-audio-effects.md`. Custom WASM steps do not exist yet; `packages/native/benchmarks/custom-effects` measures on a phone whether an interpreter is fast enough for them.
- **Runtime API & decorators**: `audio.setSpatial(target, spatial)`, `audio.setListener(listener)`, `@SetAudioSpatial(target, spatial)`, `@SetAudioListener(listener)`, plus inline `spatial` / `characterId` options on `playVoice` / `playBGM` / `playSFX` / `playAmbient`.
- **Animation integration**: `@quajs/plugin-audio/animation` exports `createAudioSpatialTimeline` and `createAudioOrbitTimeline` targeting `audioTrack:<id>` (`spatial.azimuthDeg`, `spatial.elevationDeg`, `spatial.distance`, `spatial.x/y/z`) and `audioListener` (`position.x/y/z`, `forward.x/y/z`). `projectAudioProjection` in `@quajs/render-core` resolves `mode: 'character'` and `stage` anchors against animated character logical positions and `view.layout`.
- **Settings & headphone safety**: `@quajs/plugin-settings` stores player `spatialOutputProfile` (`'headphones'` | `'speakers'` | `'off'`, default `'headphones'`); `'speakers'` downgrades `hrtf` to `equalpower`, `'off'` disables spatialization. Tracks flagged `bakedBinaural: true` bypass runtime HRTF DSP across all targets to prevent double-HRTF distortion.
- **Target runtimes**:
  - **Room algorithm**: `src/room.ts` (impulse for Web) and `packages/native/crates/quajs_audio_hrtf/src/room.rs` (live) are one algorithm: six wall reflections and an eight-line feedback delay network. Change both together; their tests share one table of energies. `audioRoomGain` and `audioAirAbsorptionDb` mirror the Rust gains.
  - **Web**: `audio-spatial.ts` corrects the tone of the browser's head responses before each `PannerNode` and sends tracks into one `ConvolverNode` per bus. The room returns into the bus input, so bus gain and EQ apply to it. `@quajs/renderer-web/audio` projects `PannerNode` (`panningModel: 'HRTF' | 'equalpower'`), `AudioContext.listener`, spatial `AudioParam` automation, and live `spatial` telemetry, with the `room` of the track, in `getWebAudioPlaybackEntries`. `audio-effects.ts` runs live effects in `worklets/live-effect.ts`, built as the separate file `dist/audio-effects-worklet.js` (`vite.worklet.config.ts`); keep it free of imports and same-origin. `@quajs/renderer-web/audio` exports `createSpatialNodes`, `updateSpatialNodes` and `createRoomImpulse` for tools; Voice Studio previews and bakes with them, so a change here changes the editor as well.
  - **Native Rust**: Shared zero-dep cleanroom crate `quajs_audio_hrtf` (Brown-Duda 1998 structural binaural model: fractional-sample Woodworth-Schlosberg ITD, spherical head-shadow IIR, near-field ILD, front-back/elevation pinna spectral cues, Web Audio distance/cone attenuation, air absorption and rooms) drives `quajs_native_app`'s `ProcessedSource` live without restarting Rodio playback. `audio_backend/effects.rs` hands live effects with their curves to the shared `EffectRack` in the same `ProcessedSource`, at the sample rate of the source times its speed. A source straight ahead keeps its level and tone; check that when changing ear filters. `audio/ended` is sent with the last sample of the source while the room rings on (`TrackTail`).
  - **Cocos**: `@quajs/cocos-host` uses WebAudio `PannerNode('HRTF')` on Creator Web/H5 and an equivalent structural Brown-Duda C++ HRTF stage in the macOS `AVAudioEngine` product; keep its ear model equal to the Rust crate. Cocos has no rooms and warns once (`capabilities.audioRoom`). MiniGame platforms without real-time HRTF fall back gracefully or play offline-baked binaural WAVs (`bakedBinaural: true`).
  - **Godot & Unity**: Quack vendors `quajs_audio_hrtf` and `quajs_audio_effects` into both standalone runtimes; Godot uses `QuaAudioTrack` + `AudioStreamGenerator`, and Unity uses the thread-safe C-ABI `qua_unity_audio_*` inside `QuaAudioFilter` (`OnAudioFilterRead`) with an optional `useUnitySpatializerPlugin` switch. Both pass the 20 values of `SpatialParams::from_packed` and the numbers that `packAudioLiveEffects` writes for `TrackEffect::from_packed`; keep the literal in both tests equal. `EffectRack` in the crate adds, changes and removes effects on a playing track for Native, Godot and Unity. The scene controller calls `setEffects` before a track plays and sends the values of effect curves by frame. Godot keeps a disposed track until its echoes and room are silent; in Unity they end with the clip.


### Voiced story and BGM transitions

A reused voice channel requires the line ID and asset key to match before applying a completion event. The compiler supports runtime expressions for the asset and lineId, including aligned scope.pick alternatives. Stop dialogue before narration and across scene boundaries. For music use loop with fadeInMs and crossfadeMs, then StopBGM with fadeOutMs for a deliberate silence. Preserve scheduled gain ramps when initializing WebAudio effects or receiving unrelated projections. Schedule stops on the outgoing source itself. Verify gain over time, source replacement, late ended events and continuity with real browser playback. For example, try 1800 ms transitions and 1250 ms fades before listening scenes.
