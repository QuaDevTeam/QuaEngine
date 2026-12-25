use godot::prelude::*;
use quajs_audio_effects::{EffectControls, EffectRack, TrackEffect};
use quajs_audio_hrtf::{HrtfProcessor, ListenerParams, SpatialParams};
use quajs_scene_vm::{HostFunction, Reply, SceneVm};
use std::collections::VecDeque;
use std::io::Cursor;
use std::sync::{Arc, Mutex};

const MAX_GODOT_MOUNTED_BANKS: usize = 4;
type MountedBankStore = Arc<Mutex<VecDeque<(String, Arc<quaaudio::SolidBankArchive>)>>>;

struct QuaGodotExtension;

#[gdextension]
unsafe impl ExtensionLibrary for QuaGodotExtension {}

/// Owns only the JS VM. Game state remains in the ordinary QuaEngine JS runtime.
#[derive(GodotClass)]
#[class(base=RefCounted, init)]
struct QuaJsRuntime {
    vm: Option<SceneVm>,
    error: String,
    base: Base<RefCounted>,
}

fn extract_json_string_field(json: &str, field: &str) -> Option<String> {
    let key = format!("\"{field}\"");
    let idx = json.find(&key)?;
    let mut rest = json[idx + key.len()..].trim_start();
    rest = rest.strip_prefix(':')?.trim_start();
    if !rest.starts_with('"') {
        return None;
    }
    let mut out = String::new();
    let mut chars = rest[1..].chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '\\' => out.push('\\'),
                '"' => out.push('"'),
                '/' => out.push('/'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                other => out.push(other),
            },
            c => out.push(c),
        }
    }
    None
}

fn decode_quaaudio_for_godot(
    metadata: &str,
    raw: &[u8],
    banks: &MountedBankStore,
) -> Result<Option<Vec<u8>>, String> {
    // Hashes go through the same call and need the file as it is.
    if extract_json_string_field(metadata, "kind").as_deref() == Some("sha256") {
        return Ok(None);
    }
    if quaaudio::is_qaa(raw) {
        let decoded = quaaudio::decode_qaa_f32_only(raw)
            .map_err(|error| format!("Failed decoding QuaAudio (.qaa): {error}"))?;
        return Ok(Some(quaaudio::write_wav_pcm16(
            decoded.sample_rate,
            decoded.channels,
            None,
            &decoded.pcm_f32,
            decoded.precision,
        )));
    }
    if quaaudio::is_qaar(raw) {
        let ptr = quaaudio::QaarPointer::decode(raw)
            .map_err(|error| format!("Invalid QuaAudio QAAR pointer: {error}"))?;
        let bank_key = extract_json_string_field(metadata, "quaAudioBankKey");
        let bank = {
            let mut guard = banks.lock().unwrap_or_else(|e| e.into_inner());
            let pos = if let Some(ref key) = bank_key {
                guard.iter().position(|(k, _)| k == key)
            } else {
                None
            }
            .or_else(|| {
                let suffix = format!("::{}", ptr.bank_path);
                guard
                    .iter()
                    .position(|(k, _)| k == &ptr.bank_path || k.ends_with(&suffix))
            });
            let idx = pos.ok_or_else(|| {
                format!(
                    "QuaAudio solid bank \"{}\" is not mounted in Godot runtime.",
                    ptr.bank_path
                )
            })?;
            let entry = guard.remove(idx).expect("checked index");
            let archive = entry.1.clone();
            guard.push_front(entry);
            archive
        };
        let decoded = bank
            .decode_track_f32_only(&ptr.track_key)
            .map_err(|error| {
                format!(
                    "Failed decoding QuaAudio track \"{}\": {error}",
                    ptr.track_key
                )
            })?;
        return Ok(Some(quaaudio::write_wav_pcm16(
            decoded.sample_rate,
            decoded.channels,
            None,
            &decoded.pcm_f32,
            decoded.precision,
        )));
    }
    Ok(None)
}

/// Calls `bridge(method, argument, bytes?)` in host.gd.
fn call_bridge<T: FromGodot>(
    bridge: &Callable,
    method: &str,
    argument: &str,
    bytes: Option<PackedByteArray>,
) -> Result<T, String> {
    let mut arguments = vec![method.to_variant(), argument.to_variant()];
    arguments.extend(bytes.map(|bytes| bytes.to_variant()));
    bridge
        .call(&arguments)
        .try_to()
        .map_err(|error| format!("The Godot host failed in {method}: {error}"))
}

fn host_functions(bridge: &Callable) -> Vec<(&'static str, HostFunction)> {
    let banks: MountedBankStore = Arc::default();
    let has_bank = Arc::clone(&banks);
    let mounts = Arc::clone(&banks);
    let [call, read, write, resource] = std::array::from_fn(|_| bridge.clone());
    vec![
        (
            "__quaHasQuaAudioBank",
            Box::new(move |args| {
                let key = args.text(0)?;
                let banks = has_bank.lock().unwrap_or_else(|e| e.into_inner());
                Ok(Reply::Flag(banks.iter().any(|(bank, _)| bank == key)))
            }),
        ),
        (
            "__quaMountQuaAudioBank",
            Box::new(move |args| {
                let (key, bytes) = (args.text(0)?, args.bytes(1)?);
                let archive = quaaudio::SolidBankArchive::open(Arc::from(bytes))
                    .map_err(|error| format!("Invalid QuaAudio bank \"{key}\": {error}"))?;
                let mut banks = mounts.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(position) = banks.iter().position(|(bank, _)| bank == key) {
                    banks.remove(position);
                } else if banks.len() >= MAX_GODOT_MOUNTED_BANKS {
                    banks.pop_back();
                }
                banks.push_front((key.into(), Arc::new(archive)));
                Ok(Reply::Flag(true))
            }),
        ),
        (
            "__quaCall",
            Box::new(move |args| {
                call_bridge::<GString>(&call, args.text(0)?, args.text(1)?, None)
                    .map(|reply| Reply::Text(reply.to_string()))
            }),
        ),
        (
            "__quaRead",
            Box::new(move |args| {
                call_bridge::<PackedByteArray>(&read, "read_bytes", args.text(0)?, None)
                    .map(|bytes| Reply::Bytes(bytes.to_vec()))
            }),
        ),
        (
            "__quaWrite",
            Box::new(move |args| {
                let bytes = PackedByteArray::from(args.bytes(1)?);
                call_bridge(&write, "write_bytes", args.text(0)?, Some(bytes)).map(Reply::Flag)
            }),
        ),
        (
            "__quaResource",
            Box::new(move |args| {
                let (metadata, raw) = (args.text(0)?, args.bytes(1)?);
                let bytes = match decode_quaaudio_for_godot(metadata, raw, &banks) {
                    Ok(Some(wav)) => PackedByteArray::from(wav.as_slice()),
                    Ok(None) => PackedByteArray::from(raw),
                    Err(message) => return Ok(Reply::Text(format!("{{\"error\":{message:?}}}"))),
                };
                call_bridge::<GString>(&resource, "resource_create", metadata, Some(bytes))
                    .map(|reply| Reply::Text(reply.to_string()))
            }),
        ),
    ]
}

#[godot_api]
impl QuaJsRuntime {
    #[func]
    fn start(&mut self, program: PackedByteArray, bridge: Callable) -> bool {
        self.stop();
        self.error.clear();
        match SceneVm::start(program.as_slice(), host_functions(&bridge)) {
            Ok(vm) => self.vm = Some(vm),
            Err(error) => {
                self.error = error;
                godot_error!("QuaEngine: {}", self.error);
            }
        }
        self.vm.is_some()
    }

    #[func]
    fn tick(&mut self, now: f64, events: GString) -> bool {
        // An error was reported when it happened.
        let Some(vm) = self.vm.as_mut().filter(|_| self.error.is_empty()) else {
            return false;
        };
        if let Err(error) = vm.tick(now, &events.to_string()) {
            self.error = error;
            godot_error!("QuaEngine: {}", self.error);
            return false;
        }
        true
    }

    #[func]
    fn last_error(&self) -> GString {
        self.error.as_str().into()
    }

    #[func]
    fn request_shutdown(&mut self) -> bool {
        match self.vm.as_mut().map(SceneVm::request_shutdown) {
            Some(Err(error)) => {
                self.error = error;
                false
            }
            _ => true,
        }
    }

    #[func]
    fn is_closed(&self) -> bool {
        self.vm.as_ref().is_none_or(SceneVm::is_closed)
    }

    #[func]
    fn inspect(&self) -> GString {
        let state = self.vm.as_ref().map(SceneVm::inspect);
        state.as_deref().unwrap_or("{}").into()
    }

    #[func]
    fn stop(&mut self) {
        self.vm = None;
    }
}

/// Software decoder for `.qlx` v9 streams in Godot projections.
#[derive(GodotClass)]
#[class(base=RefCounted, init)]
struct QuaLixVideoClip {
    decoder: Option<qualix::Decoder<Cursor<Vec<u8>>>>,
    rgba: Vec<u8>,
    error: String,
    base: Base<RefCounted>,
}

#[godot_api]
impl QuaLixVideoClip {
    #[func]
    fn open(&mut self, bytes: PackedByteArray) -> bool {
        self.close();
        self.error.clear();
        let raw = bytes.to_vec();
        if raw.len() < 4 || raw[..3] != qualix::SIGNATURE || raw[3] != qualix::FORMAT_VERSION {
            self.error = format!(
                "Unsupported or truncated QuaLix v{} stream",
                qualix::FORMAT_VERSION
            );
            return false;
        }
        match qualix::Decoder::open(Cursor::new(raw), qualix::DEFAULT_BUDGET) {
            Ok(decoder) => {
                self.decoder = Some(decoder);
                true
            }
            Err(err) => {
                self.error = err.to_string();
                false
            }
        }
    }

    #[func]
    fn width(&self) -> i64 {
        self.decoder
            .as_ref()
            .map_or(0, |d| i64::from(d.info().width))
    }

    #[func]
    fn height(&self) -> i64 {
        self.decoder
            .as_ref()
            .map_or(0, |d| i64::from(d.info().height))
    }

    #[func]
    fn frame_count(&self) -> i64 {
        self.decoder
            .as_ref()
            .map_or(0, |d| i64::from(d.info().frames))
    }

    #[func]
    fn duration_ms(&self) -> f64 {
        let Some(decoder) = &self.decoder else {
            return 0.0;
        };
        let info = decoder.info();
        if info.frames == 0 || info.fps_num == 0 || info.fps_den == 0 {
            return 0.0;
        }
        (info.frames as f64) * 1000.0 * (info.fps_den as f64) / (info.fps_num as f64)
    }

    #[func]
    fn frame_index_at_ms(&self, pos_ms: f64) -> i64 {
        let Some(decoder) = &self.decoder else {
            return 0;
        };
        let info = decoder.info();
        if info.frames <= 1 || info.fps_num == 0 || info.fps_den == 0 {
            return 0;
        }
        let max_idx = (info.frames - 1) as f64;
        ((pos_ms * (info.fps_num as f64)) / (1000.0 * (info.fps_den as f64)))
            .floor()
            .clamp(0.0, max_idx) as i64
    }

    #[func]
    fn decode_rgba8(&mut self, index: i64) -> PackedByteArray {
        let Some(decoder) = &mut self.decoder else {
            return PackedByteArray::new();
        };
        if index < 0 {
            return PackedByteArray::new();
        }
        let info = decoder.info();
        let Ok(frame_idx) = u32::try_from(index) else {
            return PackedByteArray::new();
        };
        match decoder.decode(frame_idx) {
            Ok(frame) => match info.color {
                qualix::Color::Srgb8 => PackedByteArray::from(frame.pixels),
                qualix::Color::Pq10 | qualix::Color::Hlg10 => {
                    self.rgba.resize(frame.pixels.len(), 0);
                    for (src, dst) in frame
                        .pixels
                        .chunks_exact(4)
                        .zip(self.rgba.chunks_exact_mut(4))
                    {
                        let v = u32::from_le_bytes([src[0], src[1], src[2], src[3]]);
                        dst[0] = ((v & 0x3ff) >> 2) as u8;
                        dst[1] = (((v >> 10) & 0x3ff) >> 2) as u8;
                        dst[2] = (((v >> 20) & 0x3ff) >> 2) as u8;
                        dst[3] = (((v >> 30) & 0x3) * 85) as u8;
                    }
                    PackedByteArray::from(self.rgba.as_slice())
                }
            },
            Err(err) => {
                self.error = err.to_string();
                PackedByteArray::new()
            }
        }
    }

    #[func]
    fn last_error(&self) -> GString {
        self.error.as_str().into()
    }

    #[func]
    fn close(&mut self) {
        self.decoder = None;
        self.rgba.clear();
    }
}

/// What a track with effects or a placement goes through: effects, placement and room.
/// `addon/host.gd` decodes the source, and plays the result with an `AudioStreamGenerator`.
#[derive(GodotClass)]
#[class(base=RefCounted, init)]
struct QuaAudioTrack {
    effects: EffectControls,
    /// Nothing before `open`.
    processor: Option<(EffectRack, HrtfProcessor)>,
    spatial: SpatialParams,
    listener: ListenerParams,
    /// Frames that effects and then the room may still ring, once the source is over.
    tail: Option<(usize, usize)>,
    base: Base<RefCounted>,
}

#[godot_api]
impl QuaAudioTrack {
    #[func]
    fn open(&mut self, sample_rate: i64) {
        self.effects.set_format(sample_rate as f64, 2);
        self.processor = Some((
            EffectRack::new(self.effects.clone()),
            HrtfProcessor::new(sample_rate as u32),
        ));
        self.place();
    }

    /// Update the source, in the layout of `SpatialParams::from_packed`.
    #[func]
    fn set_spatial(&mut self, params: PackedFloat64Array) {
        if let Some(spatial) = SpatialParams::from_packed(params.as_slice()) {
            self.spatial = spatial;
            self.place();
        }
    }

    /// Update the listener, in the layout of `ListenerParams::from_packed`.
    #[func]
    fn set_listener(&mut self, params: PackedFloat64Array) {
        if let Some(listener) = ListenerParams::from_packed(params.as_slice()) {
            self.listener = listener;
            self.place();
        }
    }

    /// Update all effects, in the layout of `TrackEffect::from_packed`.
    #[func]
    fn set_effects(&mut self, effects: PackedFloat64Array) -> bool {
        let Some((seed, effects)) = TrackEffect::from_packed(effects.as_slice()) else {
            return false;
        };
        self.effects.sync(seed, effects, 1.0);
        true
    }

    /// Treat the next frames of the source.
    #[func]
    fn process(&mut self, mut frames: PackedVector2Array) -> PackedVector2Array {
        if let Some((effects, room)) = &mut self.processor {
            effects.refresh();
            for frame in frames.as_mut_slice() {
                let mut samples = [frame.x, frame.y];
                effects.process(&mut samples, true);
                let [left, right] = room.process_frame(samples[0], samples[1]);
                *frame = Vector2::new(left, right);
            }
        }
        frames
    }

    /// The source is over, but its echoes and its room may ring on.
    #[func]
    fn finish(&mut self) {
        self.tail = self.processor.as_ref().map(|(effects, room)| {
            let room_frames = if effects.is_empty() && room.tail_is_silent() {
                0
            } else {
                room.tail_frames()
            };
            (effects.tail_frames(), room_frames)
        });
    }

    /// Frames that may still ring after `finish`.
    #[func]
    fn tail_frames(&self) -> i64 {
        self.tail.map_or(0, |(effects, room)| effects + room) as i64
    }

    /// The next frames after the source. Fewer than `count` are the last ones.
    #[func]
    fn ring(&mut self, count: i64) -> PackedVector2Array {
        let mut frames = PackedVector2Array::new();
        let (Some((effects, room)), Some((echo, reverb))) = (&mut self.processor, &mut self.tail)
        else {
            return frames;
        };
        for _ in 0..count {
            let mut samples = [0.0; 2];
            if *echo > 0 {
                *echo -= 1;
                effects.process(&mut samples, false);
            } else if *reverb > 0 && !room.tail_is_silent() {
                *reverb -= 1;
            } else {
                *reverb = 0;
                break;
            }
            let [left, right] = room.process_frame(samples[0], samples[1]);
            frames.push(Vector2::new(left, right));
        }
        frames
    }

    /// Forget the sound so far, after a seek or before a new start.
    #[func]
    fn reset(&mut self) {
        self.tail = None;
        if let Some((effects, room)) = &mut self.processor {
            effects.reset();
            room.reset();
        }
        self.place();
    }
}

impl QuaAudioTrack {
    fn place(&mut self) {
        if let Some((_, room)) = &mut self.processor {
            room.update(self.spatial, self.listener);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_read_quaaudio_files_as_they_are() {
        let pointer = quaaudio::QaarPointer {
            bank_path: "data/__quaaudio__/solid.qaab".into(),
            track_key: "audio/theme.wav".into(),
            sample_rate: 48_000,
            channels: 2,
            precision: quaaudio::SamplePrecision::Int16,
            total_samples: 48_000,
        }
        .encode();
        let banks: MountedBankStore = Arc::new(Mutex::new(VecDeque::new()));

        // Loading a bundle hashes every file before any bank can be mounted.
        assert_eq!(
            decode_quaaudio_for_godot(r#"{"kind":"sha256"}"#, &pointer, &banks),
            Ok(None)
        );
        assert!(
            decode_quaaudio_for_godot(r#"{"id":"theme","kind":"audio"}"#, &pointer, &banks)
                .unwrap_err()
                .contains("is not mounted")
        );
    }
}
