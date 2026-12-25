---
title: "Backgrounds, audio, and timelines"
description: "Combine dialogue, layered visuals, sound buses, and animation tracks into restorable scenes."
order: 4
---

## Start with a simple transition

```qs
@SetBackground('backgrounds/station-night.png', {
  transition: { type: 'fade', duration: 400 }
})
@PlayBGM('audio/night.ogg', { loop: true, fadeInMs: 600 })
The platform lights flicker on, one by one.
```

These asset paths are examples; add your own licensed files before running them. Background and audio plugins write staging intent into engine projections, while platform renderers manage the actual image, video, and audio handles.

## Background layers and CGs

The background plugin supports static images, video, layered compositions, CG overlays, and transitions. Layer positions, blending, and timeline coordinates all use logical stage units. Full-bleed backgrounds can extend to the stage edges, while interactive elements and critical text should stay inside the safe area.

See the [Background plugin](/docs/en/plugins/background), [Background transitions](/docs/en/design/background-transitions), and [Background composition and animation](/docs/en/design/background-composition-animation) for exact fields and target behavior. Web, Cocos, Godot, Unity, and Native each provide a video background path (for example, Native supports MP4 background video, full-frame crossfades, shader layer composition, and timeline-scoped shaders), but codecs, color management, and fallback behavior still vary across hosts. Test your actual media assets on every target platform before shipping.

## Audio buses and autoplay

BGM, voice, sound effects, and ambience are organized through shared audio intents and buses. Volume changes, EQ, fades, crossfades, and playback-ended callbacks all go through plugin and pipeline contracts.

In browsers, WebAudio may stay suspended under autoplay policy until the player interacts with the page; this is normal, and the renderer reports unlocked state only once `AudioContext` actually reaches `running`. Cocos, Godot, and Unity play or fall back according to each host's declared capabilities instead of copying browser autoplay rules. For instance, Godot does not currently support parametric EQ; see [Godot standalone projects](/docs/en/platforms/godot) for codec and effect differences.

## Give the scene a space

Set a room when the story changes place. Voices with a placement then sound as if they were spoken there, until the next `@SetAudioRoom`:

```qs
@SetBackground('backgrounds/corridor.png')
@SetAudioRoom('corridor')
@PlayVoice('voice/arrival-012.ogg')
Rin: Someone left the lights on.

@PlayVoice('voice/call-003.ogg', { spatial: { enabled: false } })
Haru (phone): Can you hear me?

@SetAudioRoom()
```

Use `defaultSpatial` in the plugin options to let every voice follow its speaker, and `rooms` to name the places of your game. Keep a line dry with `spatial: { enabled: false }` when the listener hears it through a phone or headphones. The presets are subtle so that speech stays clear. See [Space and rooms](/docs/en/plugins/audio#space-and-rooms) for the values and target support.

A voice that stays the same from start to end, such as a phone, radio, or muffled voice, is part of the recording itself. Render it into the file before the build; see [effects on raw recordings](/docs/en/guides/assets#effects-on-raw-recordings).

## Change a voice while it speaks

Use a live effect when the sound follows the story. Here the call breaks up over two seconds:

```qs
@PlayVoice('voice/call-021.ogg', { effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('voice', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
Haru: The storm is getting closer.
```

`weak-signal` is an effect that the game defines with its own parameters. Built-in effects such as `phone` and `behind-door` work without a definition, and `amount` fades each of them between clean (0) and treated (1). An effect ends with its track. Web, Native, Godot, and Unity run live effects; Cocos plays the clean voice. See [Live effects](/docs/en/plugins/audio#live-effects).

## Animations as readable staging data

Animation tracks interpolate in logical stage coordinates before the renderer maps them onto the physical screen. Do not store CSS pixels measured from the DOM as story coordinates. See the [Animation plugin](/docs/en/plugins/animation) for reusable animations, shader timelines, and keyframe types.

## Checking a staged sequence

After wiring a sequence, check character layering and text contrast against the background at three points: when the transition starts, midway through, and after dialogue appears. Then test skip mode, auto-read, backlog, save/load restoration, and chapter jumps—an animation that finishes cleanly on normal playback can still leak handles if cancelled mid-flight or restored across chapters.
