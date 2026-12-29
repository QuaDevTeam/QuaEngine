# quajs_audio_hrtf

Render a spatial source into interleaved stereo PCM with a structural binaural model. The processor handles distance, directional cones, air absorption and optional room reflections.

```sh
cargo add quajs_audio_hrtf
```

```rust
use quajs_audio_hrtf::{HrtfProcessor, ListenerParams, SpatialParams};

let mut processor = HrtfProcessor::new(48_000);
let source = SpatialParams::from_polar(45.0, 0.0, 1.0);
processor.update(source, ListenerParams::default());
let mut stereo = [0.0_f32; 256];
processor.process_interleaved_stereo(&mut stereo);
```

Polar angles are in degrees. Zero azimuth is straight ahead, and positive angles point right. Keep one processor per source and update it as the source or listener moves. Entering a room for the first time allocates its delay lines.
