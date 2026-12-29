---
title: "Cocos audio, video, and animation parity"
description: "Compare shared media intents, Creator 3.8.8 Web and macOS implementations, generic host fallbacks, and parity tests."
order: 3
---

## Shared intent and real capabilities

Audio intent, backgrounds, and animation state live in the engine and feature plugins. Renderers manage only transient playback handles, decoders, and scene nodes. During three-target parity runs, Web, Creator Web, and Cocos macOS consume the same assets, parameters, logical stage, and timelines—never poster placeholders or projection metadata alone.

The table below summarizes capabilities implemented and verified by the demo media fixtures across production Web, Creator Web, and Cocos macOS (wgpu Native and mobile devices require separate testing):

| Capability | Creator Web 3.8.8 | Cocos macOS 3.8.8 | Generic host fallback |
| --- | --- | --- | --- |
| BGM, voice, SFX, ambient | Reuses the SDK's existing player and audio context | Statically linked AVAudioEngine PCM extension | Basic `AudioSource` playback; optional capabilities declared by host |
| Seek, loop, pause, fades, crossfade, natural completion | Real playback clock and pipeline ended events | Device-driven clock and ended events | Unsupported capabilities emit a warning and fall back |
| Gain > 1 and track/bus/master EQ | Handled in the SDK playback chain | Handled in the PCM processing chain | Basic volume clamped to 0–1; unsupported EQ has no effect |
| 0.25–4x playback rate | Handled in the SDK playback chain | PCM sample interpolation | Warns when unsupported; rate changes also shift pitch |
| 3D/HRTF spatial placement (rooms & live effects unsupported) | WebAudio `PannerNode`; rooms/live effects warn once and play dry | `quajs_audio_hrtf` ear model with front-voice tone correction; rooms/live effects warn once and play dry | Unsupported requests warn once and play dry |
| Fullscreen muted SDR H.264 video | SDK `VideoPlayer` layered beneath the Canvas UI | AVFoundation decodes RGBA frames and uploads Cocos textures | Falls back to the authored poster image when no decoder exists |
| Numeric image timelines | Node transforms in logical coordinates | Node transforms in logical coordinates | Depends on optional node transform support |

Audio EQ supports all eight WebAudio biquad filter types: `lowpass`, `highpass`, `bandpass`, `lowshelf`, `highshelf`, `peaking`, `notch`, and `allpass`. Cocos Web preview reuses the SDK's built-in `AudioPlayer` and `AudioContext` without creating a second context or forcing browser autoplay-unlock logic into the Cocos layer (though browser preview can still require a click before audio plays).

## Configuring parameters through plugins

All four audio channels accept `playbackRate` (a finite number from 0.25 to 4, defaulting to 1). Active playback can be updated live through `AudioPlugin.setPlaybackRate(target, rate)` or `setAudioPlaybackRateWithEngine`, and in QuaScript via `@SetAudioPlaybackRate`. These calls update engine-owned audio intent before the renderer projects them; see the [Audio plugin](/docs/en/plugins/audio) reference for details. Changing playback rate also shifts pitch—pitch-preserving time stretching is not currently provided.

Background video is configured through the [Background plugin](/docs/en/plugins/background) while preserving QPK and Hybrid asset identity. Seeking, looping, and rate control depend on the underlying decoder; falling back to a static poster because a decoder is missing does not count as passing video parity.

Image timelines in the [Animation plugin](/docs/en/plugins/animation) cover logical position, easing, rotation, opacity, seeking while paused, resuming playback, and final value commitment. Interpolation runs in logical stage units before the host scales to screen pixels. The current media fixture suite does not cover skeletal animation, particle systems, or arbitrary Creator `AnimationClip` assets.

## Implementation limits

The macOS audio processor caps concurrency at 32 handles, 64 MiB per decoded stereo PCM clip, 256 MiB total decoded PCM memory, and 16 filters per EQ stage. Internally it outputs 44.1 kHz stereo float PCM. Audio callbacks use pre-allocated buffers with a short mutex to synchronize projections and debug sampling, so there is no hard real-time guarantee. QA sampling reads processor output rather than system loopback audio.

The macOS video layer caps concurrency at 8 handles, maximum dimension 4096, and 8M total pixels per stream. Current fixtures use explicitly tagged SDR H.264 clips and check real frame motion, seek, looping, color reproduction, and resource cleanup. Untagged color spaces, HDR, arbitrary video/image interleaving, video filters, and synchronized audio-video tracks are not covered yet.

Creator Web renders video in a DOM layer, so pure GPU screenshots do not include video frames. The generated release shell configures a transparent Canvas before graphics initialization and isolates container stacking; the local static server must also support HTTP Range requests for accurate seek testing. Video validation inspects both playback clock progression and real screen-capture pixels.

## Reproducible media checks

Because the public repository omits private demo audio files (optional local audio is imported separately, and only the title screen includes an optional video), reproducible media QA runs against deterministic generated fixtures (requires `ffmpeg`). Run these commands from the repository root:

```bash
pnpm --filter demo media:fixtures
VITE_QUA_PARITY=1 pnpm --filter demo build
pnpm --filter demo build:cocos
node demo/scripts/cocos-build.mjs web-desktop --no-generate
node demo/scripts/cocos-build.mjs mac --no-generate
open demo/dist/cocos/workspace/build/mac/proj/Debug/CocosGame.app
pnpm --filter demo test:cocos:media
pnpm --filter demo test:cocos:media:parity
```

Keep `buildOptions.debug: true`, quit any previous app instance before launching the fresh build (the debug endpoint defaults to port 6086), and run the two check commands sequentially so they do not contend over the same app, ports, or profile. The browser harness starts production static servers on ports 46201 and 46202 and simulates real user clicks.

Override the workspace path with `QUA_COCOS_WORKSPACE` and the report output directory with `QUA_COCOS_MEDIA_REVIEW` (defaults to `demo/dist/cocos/review/media/index.html` and `report.json`). When reading a report, inspect `status`, `gaps`, `errors`, build SHA, and target manifests before comparing side-by-side screenshots. Pass `--require-parity` to exit non-zero on any capability gap while keeping the failure report on disk.

The suite verifies actual gain, all eight biquad EQ types across track/bus/master stages, rate-adjusted playback clocks, rate updates while paused, natural track completion, video frame motion and color accuracy, numeric animations, and resource disposal. Tolerances allow 4% EQ magnitude error and a channel delta of 5 for video frames. These checks validate clocks, PCM processing, and rendered pixels; always listen to and inspect your own game assets on target hardware before release.

QA event listeners are enabled only in Cocos debug builds (keeping up to the latest 256 events). Re-test startup and asset loading after turning off QA hooks for release.

See [Cocos Creator host and media](/docs/en/reference/cocos-host) for host extension APIs and [Cocos integration audit](/docs/en/design/cocos-integration-audit) for the historical baseline and item-by-item audit.
