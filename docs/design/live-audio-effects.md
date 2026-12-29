# Live audio effects

**Status: the shared steps run on Web, Native, Godot and Unity. Cocos, custom code and bus effects are proposals.** This document describes how a game processes sound while it plays, with effects that its developers define. For use, see [Live effects](../../packages/plugins/audio/README.md#live-effects).

## Goal

`quack audio process` treats recordings before the build. That is the right place for a voice that sounds the same from start to end. Some effects depend on the story as it runs:

- A call breaks up while the signal gets weaker, and recovers.
- A voice moves from the phone into the room during one line.
- Music sinks behind a wall when the player closes a door.
- A monster voice follows a value of the game.

The game should define such an effect once, control it from a script, and hear the same result on every supported target. A developer should also be able to add processing that the engine does not have.

## Before phase 1

| Capability                           | Before the build                   | While the game runs                         |
| ------------------------------------ | ---------------------------------- | ------------------------------------------- |
| Filters                              | Every step of `audio.effects.yaml` | Track and bus `eq` on Web, Native and Cocos |
| Distortion, noise, echo, compression | Yes                                | No                                          |
| Own code                             | `custom` and `command` steps       | No                                          |
| Placement                            | No                                 | All targets                                 |
| Rooms                                | No                                 | Web, Native, Godot and Unity                |
| Values that change over time         | No                                 | Gain, EQ and position through `automation`  |

This was the state when the design was written. Godot and Unity do not support `eq`. They do run the Rust crate `quajs_audio_hrtf` on the samples of a placed track, and Native uses the same crate. Those three targets therefore already have a place where shared Rust code can process a track. Web processes sound with WebAudio nodes. On Cocos, the Web build uses WebAudio and the macOS build has its own C++ stage.

## Options

| Option                                                                  | Same sound everywhere   | Work for a game developer                                   | Main problem                                      |
| ----------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------- | ------------------------------------------------- |
| A. WebAudio nodes and JavaScript worklets on Web, Rust elsewhere        | No, two implementations | Writes custom code twice                                    | Results drift apart                               |
| B. Only custom WASM modules                                             | Yes                     | Writes signal processing even for a phone filter            | High entry cost; Rust targets need a WASM runtime |
| C. Chains of shared steps with named parameters, plus custom WASM steps | Yes                     | Combines steps as data, and writes code only for new sounds | The engine maintains the shared steps             |

**Decision: C.** Most effects need only the shared steps and one or two moving values. The steps run from one Rust crate on every target, so there is nothing to keep in agreement. Custom code then becomes one more step.

## Defining an effect

An effect is a list of steps with the names and limits known from `audio.effects.yaml`. A field can follow a parameter instead of a fixed number:

```ts
const audio = new AudioPlugin({
  effects: {
    'weak-signal': {
      params: { signal: { default: 1, min: 0, max: 1 } },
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

`from` is the value at the lowest parameter value and `to` the value at the highest. Frequencies move on a logarithmic scale. An effect has up to 16 steps and 8 parameters. Every effect also has the parameter `amount`, from 0 (clean) to 1 (treated). The clean signal is delayed by the latency of the chain, so that both stay aligned. The game cannot declare `amount` itself. The fields `order`, `delayMs`, `repeats` and `color` are fixed, because changing them would restart the memory of the step.

## Using it in a script

```qs
@PlayVoice('voice/call-021.ogg', { id: 'call', effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('call', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
Haru: The storm is getting closer.

@ClearAudioEffect('call', 'weak-signal')
Haru: Can you hear me now?
```

In code, `audio.setEffect(target, name, params?, options?)` and `audio.clearEffect(target, name?)` do the same. `automation` accepts `effects.<name>.<parameter>` as a path for curves with several points. A new value from `setEffect` ends the curve of that parameter. An unknown name or parameter throws; a value outside its range is clamped.

A line with one unchanging treatment should still use `quack audio process`: the file then plays on every target and costs nothing at runtime.

## Projection and saves

```ts
interface AudioTrackProjection {
  effects?: readonly AudioLiveEffectState[]
}
interface AudioLiveEffectState {
  name: string
  steps: readonly AudioLiveStep[]
  ranges: Readonly<Record<string, readonly [min: number, max: number]>>
  params: Readonly<Record<string, number>>
  inputDb: number
  levelDb: number
  durationMs?: number
}
```

The engine resolves the name when the script runs and stores the steps, ranges and target values, as it does for rooms. `durationMs` matters only for a track that already plays. A renderer never looks up a name. After a load, the effect continues with the saved values. Filter memory, the noise position and a parameter change in progress are temporary and stay in the renderer.

A QPK can define effects. Only its own content can use them. Data steps are copied into the projection, so they need no reference to the package. In phase 3, a custom step refers to a module in the package. It then carries `contentPackageId`, adds the package to `requiredRuntimePackages`, and blocks its unload while a track uses it.

## Processing

The order on a track is: source, EQ, **effects**, gain, placement and room, bus. A phone voice can therefore stand in a room, and the room echoes the treated voice. The gain comes after the effects, so that a fade takes their noise and echo along and a change of volume does not change the distortion. The first draft had the gain in front.

A new crate `quajs_audio_effects` next to `quajs_audio_hrtf` runs the steps in blocks of 128 frames. It allocates nothing while sound plays and smooths every value over 20 ms.

- **Available steps:** the filters, `compress`, `drive`, `crush`, `wow`, `echo` and `noise`, with a new step `dropout`. `dropout` is also added to `quack audio process`.
- **Not available live:** `ffmpeg` and `command` need other programs. `pitch` needs a long window and would delay the voice.
- **Input level:** before the build, Quack measures each file, starts every chain at −20 LUFS and restores the loudness of the file. A live chain cannot measure ahead. It assumes −20 LUFS, and `inputDb` on the effect corrects recordings that are louder or quieter. The live versions of the built-in effects carry a fixed `levelDb`, the mean correction for spoken lines.
- **Playback speed:** a filter keeps its frequency when a track plays faster. Native runs the steps at the sample rate of the source times its speed; Godot and Unity change the speed before the steps.
- **Curves:** Web and Native follow a curve on the audio thread. For Godot and Unity, the scene renderer sends the values of a curve with every frame, and the crate smooths them.
- **End of a track:** `audio/ended` is sent with the last sample of the source, while `echo` rings on. Rooms already follow this rule.

Step names, limits and presets moved from Quack to the package `@quajs/audio-effects`, which Quack, the audio plugin, the Web renderer and the editor share. It also contains the crate as WASM. Quack renders these steps with the same processor and uses ffmpeg only to decode, to encode and for `pitch` and `ffmpeg` steps. Files and live tracks therefore cannot drift apart. The ffmpeg filters used before had two faults: `drive` made quiet sound 6 dB quieter, and `crush` did not reduce the bits.

### Effects on buses

The first version supports tracks only. Native applies bus stages to each track separately. That equals a mixed bus for gain and EQ, but not for `drive` or `compress`, which react to the sum. Bus effects need a real mix bus on Native first.

## Support by target

| Target | How the crate runs                                                    | Conditions                                                                                             |
| ------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Web    | Compiled to WASM inside an `AudioWorklet`                             | Needs HTTPS or localhost, and `'wasm-unsafe-eval'` in the content security policy (`allowWebAssembly`) |
| Native | In `ProcessedSource`, between EQ and HRTF                             | None                                                                                                   |
| Godot  | In `QuaAudioTrack`, between the decoder and an `AudioStreamGenerator` | A change is heard up to 0.2 seconds later, because the generator buffers                               |
| Unity  | In `QuaAudioFilter`, on the audio thread behind the `AudioSource`     | Echoes and rooms end with the clip. Not yet run in a Unity Editor                                      |
| Cocos  | Proposal for the Web build: the same worklet                          | macOS and mini games play the track without the effect                                                 |

A target without support warns once and plays the clean track, as Cocos does for rooms. Today that is only Cocos. A scene host reports `capabilities.audioEffects` and implements `setEffects` on its audio handles.

Godot and Unity use the placed path only for tracks that have effects or a placement. All other tracks play directly through Godot's or Unity's native audio player. The scene runtime packs effects into the numbers that the WASM build reads as well, so no host parses effect definitions. In the Rust targets, `EffectRack` adds, moves and removes effects on a playing track.

## Custom code

A `custom` step names a WASM module of the game:

```ts
const formantShift = { type: 'custom', module: 'effects/formant-shift.wasm', params: { shift: { param: 'signal', from: -0.4, to: 0 } } }
```

The module exports its memory and four functions: `init(sampleRate, channels)`, `process(frames)`, `reset()` and `latency()`. It imports nothing, so it has no access to files, the network, the clock or the game. It can be written in Rust, C or AssemblyScript. Quack checks the exports and packs the module; it does not compile sources.

One module runs in three places: the worklet on Web, a WASM runtime inside the Rust targets, and `quack audio process`. The same effect can therefore also be rendered into files.

- **Trust:** a module is executable content. In a runtime QPK it needs the same hash and signature checks as a script.
- **Faults:** output that is not finite is silenced. A module that fails, or that repeatedly exceeds its time budget on the Rust targets, is bypassed and reported once through `audio/error`.
- **Open risk:** iOS does not let apps compile WASM to machine code at runtime, so the Rust targets would use an interpreter there. Its speed on a phone decides how phase 3 is built.

### Speed of an interpreter

The [speed test](../../packages/native/benchmarks/custom-effects/README.md) runs four effects on four voices at 48 kHz, on a thread that works like an audio callback. An engine is fast enough if it needs at most 10 % of one core on average and at most 30 % in 99 of 100 callbacks. The rest of the time belongs to decoding, placement, rooms and the shared steps.

Results on an M5 Max, in percent of one core. The mean varies because the system changes the clock and the core:

| Effect                         | Rust    | WASM as machine code | WASM in `wasmi` 2.0 |
| ------------------------------ | ------- | -------------------- | ------------------- |
| Ring modulator (light)         | 0.1     | 0.1–0.2              | 0.3–1.1             |
| Vocoder with 16 bands (medium) | 0.4–1.5 | 2.1–2.3              | 6–23                |
| Formant shift with FFT (heavy) | 1–3     | 1.6–5.5              | 19–34               |
| Weak signal (the shared steps) | 0.6–2.2 | 0.9–1.0              | 8–24                |

Wasmtime's interpreter Pulley was 4 to 7 times slower than `wasmi`, and modules with SIMD instructions gained nothing reliable. Neither is part of the test any more. **Phones have not been measured.**

The result on a phone leads to one of two designs:

- **`wasmi` passes every effect:** all Rust targets run modules in the interpreter.
- **It passes only light effects,** which the numbers above suggest: Quack compiles the modules of a game to machine code during the build, so they run at almost the speed of Rust. The interpreter remains for modules that arrive in a runtime QPK, with a time budget that rejects heavy ones.

## Editor

- **Recording Effects** (in Voice Studio) marks the effects that can run live and offers a slider for each parameter during preview.
- The preview uses the worklet of the Web runtime, as it does for rooms.
- Done in phase 1: Statement Properties offers `@SetAudioEffect` with the effects of the game and the names of their parameters.
- Done in phase 1: Scene Debugging shows the effects of each playing track with their current values.

## Phases

1. **Shared steps on Web and Native (done).** The data package, the crate, the plugin API, decorators, saves, the worklet and the content security policy. The result is the weak-signal example above.
2. **Godot and Unity (done), Cocos Web and the preview in Recording Effects (open).**
3. **Custom WASM steps.** The [speed test](#speed-of-an-interpreter) is ready and has to run on a phone. Its result decides between an interpreter and modules that Quack compiles.
4. **Bus effects**, after Native has a mix bus.

## Tests

- **Crate:** response of each step, silence for silent input, no NaN values, no clicks when a parameter jumps, and the same result for every block size.
- **Agreement:** each step differs from the matching ffmpeg filter by at most 2 dB in every octave band.
- **Web:** the worklet output equals the crate output, and a page without a worklet plays the clean track and warns once.
- **Engine:** definition, override, QPK load and unload, save and load during a parameter change, and skipping a line.
- **Speed:** target metric is the per-block processing time for four voices running `weak-signal` on a phone for each target (**phone benchmarks are still pending**). On an Apple silicon Mac, four voices take about 1 % of one core, both in Rust and in Chrome. In Godot, the work runs on the main thread, where four voices with an effect and a room take about 2 %. The [speed test](#speed-of-an-interpreter) also measures this effect as Rust.
- **By ear:** a person compares the live effect with the rendered file.

## Decisions

1. Option C was chosen.
2. Web games that use live effects add `'wasm-unsafe-eval'` through `allowWebAssembly`, which is off by default. Without it, those games play clean tracks.
3. Godot and Unity came before custom code, so that the same script sounds right on more targets.
