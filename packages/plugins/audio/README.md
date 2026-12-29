# @quajs/plugin-audio

Audio intent plugin for QuaEngine. It owns engine-side projection for voice, BGM, SFX, ambient tracks, buses, gain, EQ, automation, and chapter-aware voice mapping.

Actual decoding, mixing, spatialization, and device output live in each target's renderer or host runtime (`@quajs/renderer-web/audio` on Web, Rust audio on Native, and scene-host audio bridges on Cocos, Godot, and Unity). Engine core never calls platform audio APIs.

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { AudioPlugin } from '@quajs/plugin-audio'

const engine = new QuaEngine()
const audio = new AudioPlugin({
  voiceInterruptFadeOutMs: 100,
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

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/audio` (Web DOM & framework adapters, backed by `@quajs/renderer-web/audio`) and `@quajs/renderer-{cocos,godot,unity}/plugins/audio` (scene hosts; Native wgpu consumes `view.plugins.audio` directly in Rust).

## Playback API

```ts
await audio.playBGM('bgm/night-grid.ogg', {
  loop: true,
  fadeInMs: 800,
  delayMs: 500,
})

await audio.playVoice('voice/ch01/unit7-001.ogg', {
  characterId: 'unit7',
  lineId: 'unit7-001',
})

await audio.playSFX('sfx/access-granted.ogg')
await audio.playAmbient('ambient/rain.ogg', { loop: true })
await audio.stopBGM({ fadeOutMs: 500 })
```

QuaScript compiler output and runtime integrations import the `*WithEngine` helpers directly. Those helpers are not registered as developer-facing JS plugin APIs; game code should keep the initialized `AudioPlugin` instance and call methods on it instead of threading `engine` through every audio call.

`delayMs` is normalized to a `playAt` timestamp in the engine-owned audio projection. Web renderers decode the track and schedule the WebAudio source against that timestamp; if browser autoplay unlock happens later, the pending track starts as soon as the context is running.

### Playback rate

All play options accept `playbackRate` (finite 0.25–4, default 1). `await audio.setPlaybackRate('bgm', 1.5)` updates active tracks in the selected bus, or a particular track id, without restarting or unpausing them. QuaScript uses `@SetAudioPlaybackRate('bgm', 1.5)`. Content time and pitch both scale with this value; package provenance and saved audio intent remain engine-owned.

For audio changes that need to line up with visual timelines, use the animation sub-entry. It returns normal `@quajs/plugin-animation` timelines targeting the existing `audioBus:*` and `audioTrack:*` adapters:

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import { AudioPlugin } from '@quajs/plugin-audio'
import { fadeBgmIn, fadeBgmOut } from '@quajs/plugin-audio/animation'

const animation = new AnimationPlugin()
const audio = new AudioPlugin()

engine.use(animation).use(audio)
await engine.init()

await audio.playBGM('bgm/night-grid.ogg', {
  id: 'scene-bgm',
  gainDb: -48,
  loop: true,
})
await animation.playTimeline(fadeBgmIn({
  target: 'audioTrack:scene-bgm',
  duration: 1200,
  toGainDb: -8,
}))
await animation.playTimeline(fadeBgmOut({
  target: 'audioTrack:scene-bgm',
  duration: 700,
}), { wait: true })
```

`@quajs/plugin-audio/animation` also exports `createAudioGainTimeline`, `playAudioGainTimelineWithEngine`, `fadeAudioGain`, `createAudioSpatialTimeline`, and `createAudioOrbitTimeline` for animating 3D azimuth, elevation, distance, or Cartesian coordinates (`spatial.azimuthDeg`, `spatial.elevationDeg`, `spatial.distance`, `spatial.x`, `spatial.y`, `spatial.z`) on `audioTrack:*` targets.

## Buses, EQ, And Automation

```ts
await audio.setGain('bgm', -12, { fadeOutMs: 300 })

await audio.setEq('voice', [{
  type: 'highpass',
  frequency: 120,
  q: 0.8,
}])

await audio.setAutomation('master', 'gainDb', {
  points: [
    { at: 0, value: -6 },
    { at: 1000, value: 0 },
  ],
})
```

Concrete Cocos Creator 3.8.8 preview and macOS hosts support track/bus/master EQ and linear gain above unity. The generated macOS workspace includes the static AVAudioEngine host product; no repository links or installed SDK changes are needed. Generic hosts advertise optional processing capabilities independently.

## Space And Rooms

A track with a `spatial` option is placed around the listener. `defaultSpatial` places every track of a kind that names no placement itself, so voices can follow their characters without a change to each line:

```ts
import { AUDIO_SPATIAL_PRESETS, AudioPlugin } from '@quajs/plugin-audio'

const audio = new AudioPlugin({
  defaultSpatial: { voice: { ...AUDIO_SPATIAL_PRESETS['follow-speaker'], refDistance: 1.5 } },
})

await audio.playVoice('voice/phone.ogg', { spatial: { enabled: false } }) // heard in the middle, dry
await audio.setRoom('corridor')
await audio.setRoom({ sizeMeters: 9, decayMs: 700, damping: 0.3, level: 0.2 })
await audio.setRoom(undefined)
```

The room is part of the saved audio projection and lasts until the next `setRoom`. Only spatial tracks are heard in it. Presets are `small-room`, `studio`, `corridor`, `hall`, `tunnel` and `outdoors`. `spatial.roomSend` (0–1) sets how much of one track reaches the room. A distant source is mostly room and loses some treble; a whisper with a short `refDistance` stays almost dry.

The presets stay 13 dB (`tunnel`) to 24 dB (`outdoors`) quieter than a voice 1.5 m away, so that speech stays clear. To make every voice drier at once, set `roomSend` in `defaultSpatial.voice`.

Name the rooms of your game once and use them in code and scripts. A room with the name of a preset replaces that preset:

```ts
const audio = new AudioPlugin({
  rooms: { attic: { sizeMeters: 6, decayMs: 500, damping: 0.7, level: 0.18 } },
})

await audio.setRoom('attic') // in a script: @SetAudioRoom('attic')
```

`refDistance` is where a track has its authored level. The preset stands 1.5 m away with a reference of 1 m, so it plays 3.5 dB quieter unless you raise the reference as above.

Web, Native, Godot and Unity render rooms. In Unity the echo ends together with the clip. Cocos ignores rooms and warns once.

## Live Effects

A voice that sounds the same from start to end, such as a phone line, belongs in the file: render it with [`quack audio process`](../../build/quack/README.md#sound-effects-on-raw-files), which plays on every target and also runs [your own code or tools](../../build/quack/README.md#your-own-processing). Use a live effect when the sound changes while the game runs, such as a call that breaks up as the signal fades.

An effect is a list of steps. A field can follow a named parameter instead of a fixed number: `from` is its value at the lowest value of the parameter, `to` at the highest.

```ts
const audio = new AudioPlugin({
  effects: {
    'weak-signal': {
      params: { signal: { default: 1 } }, // from 0 to 1 unless min and max say otherwise
      steps: [
        { type: 'highpass', frequency: { param: 'signal', from: 900, to: 260 } },
        { type: 'lowpass', frequency: { param: 'signal', from: 1500, to: 3400 } },
        { type: 'drive', gainDb: { param: 'signal', from: 14, to: 3 } },
        { type: 'noise', levelDb: { param: 'signal', from: -12, to: -38 }, color: 'pink' },
        { type: 'dropout', amount: { param: 'signal', from: 0.6, to: 0 }, lengthMs: 60 },
      ],
    },
  },
})
```

Start a track with an effect, then change its parameters while it plays:

```qs
@PlayVoice('voice/call-021.ogg', { id: 'call', effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('call', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
Haru: The storm is getting closer.

@ClearAudioEffect('call')
Haru: Can you hear me now?
```

In code:

```ts
await audio.playSFX('sfx/announcement.ogg', { effect: 'loudspeaker' })
await audio.setEffect('voice', 'weak-signal', { signal: 0.5 }, { durationMs: 800 })
await audio.setAutomation('voice', 'effects.weak-signal.signal', {
  points: [{ at: 0, value: 1 }, { at: 600, value: 0.2 }, { at: 1500, value: 0.8 }],
})
await audio.clearEffect('voice', 'weak-signal')
```

- **Target:** a track id, or a channel such as `voice` for all its current tracks. The effect belongs to the track and ends with it, so a later line needs its own `effect`. Place `@SetAudioEffect` after the `@PlayVoice` that it changes.
- **Built-in effects:** `phone`, `radio`, `walkie-talkie`, `tape`, `behind-door` and `loudspeaker`. An effect of yours with the same name replaces the built-in one.
- **`amount`:** every effect has this parameter, from 0 (clean) to 1 (treated). `setEffect('voice', 'behind-door', { amount: 0 }, { durationMs: 1500 })` opens the door.
- **Steps:** [those of `quack audio process`](../../build/quack/README.md#sound-effects-on-raw-files), except `pitch`, `ffmpeg`, `custom` and `command`. `order`, `delayMs`, `repeats` and `color` cannot follow a parameter.
- **Loudness:** steps are tuned for a voice at −20 LUFS. For louder or quieter recordings, set `inputDb` on the effect to a negative or positive gain; it is taken off again after the steps. `levelDb` changes the result.
- **Limits:** 16 steps and 8 parameters per effect, and 4 effects per track. An unknown name or parameter throws an error; a value outside its range is clamped.

Effects run after the EQ of the track and before its gain, placement and room. Saves store the steps and values, so a loaded game continues with them. A runtime package adds effects with `defineAudioEffectsWithEngine(engine, packageId, effects)`; only its own content can use them, and they are removed with it.

Web, Native, Godot and Unity run live effects; Cocos plays these tracks clean and warns once. Godot buffers its sound, so a change is heard up to 0.2 seconds later there. In Unity, an echo ends together with the clip. On the Web, they need HTTPS (or localhost) and [`allowWebAssembly`](../../../docs/security/web-security.md#live-audio-effects) in the content security policy; without them, the game plays the clean sound and warns once.

## Chapter Audio

Chapter directives can provide voice maps and defaults:

```ts
await audio.configureChapter('ch01', {
  voiceMap: {
    'unit7-001': 'voice/ch01/unit7-001.ogg',
  },
  bgm: 'bgm/ch01.ogg',
})
```

## QuaScript Decorators

The package publishes decorator metadata and compiler lowering through `@quajs/plugin-audio/script-compiler`.

```qs
@AudioChapter('ch01', { bgm: 'bgm/ch01.ogg' })
@PlayBGM('bgm/ch01.ogg', { loop: true, fadeInMs: 600 })
Narrator: Rain folds over the station roof.

@LineId('unit7-001')
@PlayVoice('voice/ch01/unit7-001.ogg')
Unit-7: Signal integrity restored.
```

Decorators include `@PlayVoice`, `@PlayBGM`, `@PlaySFX`, `@PlayAmbient`, `@SetAudioRoom('hall')` (without a value to leave the room), `@SetAudioEffect`, `@ClearAudioEffect`, gain/EQ/automation decorators, and stop/pause/resume/seek decorators.

Use `@PlayVoice(null)` to keep a line silent even when the chapter has a voice map. A computed key or the first argument of `playVoiceWithEngine` can also resolve to `null`. This clears the previous replay target and fades interruptible voices without requesting an asset. Missing required asset keys still report normal loading errors.

## Settings, Voice Interruption, And Autoplay

When `@quajs/plugin-settings` is installed, `AUDIO_SETTINGS_SCOPE` (`'@quajs/plugin-audio'`) contributes developer defaults and player preferences: five bus volume sliders (`masterGainDb`, `bgmGainDb`, `voiceGainDb`, `sfxGainDb`, `ambientGainDb` across `-80..12 dB`) and `spatialOutputProfile` (`'headphones' | 'speakers' | 'off'`, defaulting to `'headphones'`). Player settings are profile preferences and are not restored by story save/load.

Interruptible dialogue voices fade out smoothly over `voiceInterruptFadeOutMs` (default `100` ms) instead of cutting abruptly when the player advances to the next line, replaces the current voice, or enters skip/fast-forward flow control. While skip or fast-forward mode is active, new interruptible line voices are suppressed rather than queued, and normal voice playback resumes when flow control returns to normal or auto mode.

Starting a track may wait for its duration. Other audio calls can run meanwhile, and none of their changes are lost. Tracks of one channel start in the order they were requested. Stopping a channel, a track or its package also drops requests that have not started yet.

Pause affects playing tracks and resume affects paused tracks. A track that is fading out finishes its fade, so neither resume nor seek brings it back.

Browser autoplay policy is handled by the Web renderer runtime. Autoplay blocks are not engine audio errors; pending tracks resume after a valid user activation unlocks WebAudio.

## Runtime Packages

Audio track projections preserve `contentPackageId` and `requiredRuntimePackages`. Package unload clears audio entries owned by the unloaded package. They are also cleared when the package is disabled, quarantined, dormant or upgraded. Bus gains, the listener and the unlocked state belong to the player and stay.
