use godot::prelude::*;
use rquickjs::{Context, Ctx, Function, IntoJs, Runtime, TypedArray, Value};
use std::collections::VecDeque;
use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_GODOT_MOUNTED_BANKS: usize = 4;
type MountedBankStore = Arc<Mutex<VecDeque<(String, Arc<quaaudio::SolidBankArchive>)>>>;

struct Bytes(Vec<u8>);
impl<'js> IntoJs<'js> for Bytes {
    fn into_js(self, ctx: &Ctx<'js>) -> rquickjs::Result<Value<'js>> {
        TypedArray::<u8>::new(ctx.clone(), self.0)?.into_js(ctx)
    }
}

struct QuaGodotExtension;

#[gdextension]
unsafe impl ExtensionLibrary for QuaGodotExtension {}

/// Owns only the JS VM. Game state remains in the ordinary QuaEngine JS runtime.
#[derive(GodotClass)]
#[class(base=RefCounted, init)]
struct QuaJsRuntime {
    context: Option<Context>,
    runtime: Option<Runtime>,
    error: String,
    base: Base<RefCounted>,
}

fn exception(ctx: &Ctx<'_>, error: rquickjs::Error) -> String {
    if error.is_exception() {
        let value = ctx.catch();
        if let Some(object) = value.as_object() {
            let message = object.get::<_, String>("message").unwrap_or_default();
            let stack = object.get::<_, String>("stack").unwrap_or_default();
            return format!("{message}\n{stack}");
        }
        return format!("JavaScript exception: {value:?}");
    }
    error.to_string()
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

#[godot_api]
impl QuaJsRuntime {
    #[func]
    fn start(&mut self, source: GString, bridge: Callable) -> bool {
        self.stop();
        self.error.clear();
        match self.initialize(source.to_string(), bridge) {
            Ok(()) => true,
            Err(error) => {
                self.error = error;
                godot_error!("QuaEngine: {}", self.error);
                self.stop();
                false
            }
        }
    }

    fn initialize(&mut self, source: String, bridge: Callable) -> Result<(), String> {
        let runtime = Runtime::new().map_err(|e| e.to_string())?;
        runtime.set_memory_limit(1024 * 1024 * 1024);
        runtime.set_max_stack_size(4 * 1024 * 1024);
        let context = Context::full(&runtime).map_err(|e| e.to_string())?;
        context.with(|ctx| -> Result<(), String> {
            let json_bridge = bridge.clone();
            let read_bridge = bridge.clone();
            let write_bridge = bridge.clone();
            let banks: MountedBankStore =
                Arc::new(Mutex::new(VecDeque::with_capacity(MAX_GODOT_MOUNTED_BANKS)));
            let banks_has = Arc::clone(&banks);
            let banks_mount = Arc::clone(&banks);
            let banks_res = Arc::clone(&banks);
            let globals = ctx.globals();
            let result = (|| -> rquickjs::Result<()> {
                globals.set(
                    "__quaHasQuaAudioBank",
                    Function::new(ctx.clone(), move |key: String| {
                        let guard = banks_has.lock().unwrap_or_else(|e| e.into_inner());
                        guard.iter().any(|(k, _)| k == &key)
                    })?,
                )?;
                globals.set(
                    "__quaMountQuaAudioBank",
                    Function::new(
                        ctx.clone(),
                        move |key: String, bytes: TypedArray<'_, u8>| {
                            let raw = bytes.as_bytes().unwrap_or_default().to_vec();
                            let archive = quaaudio::SolidBankArchive::open(Arc::from(raw))
                                .map_err(|_| {
                                    rquickjs::Error::new_from_js("TypedArray", "QuaAudioSolidBank")
                                })?;
                            let mut guard = banks_mount.lock().unwrap_or_else(|e| e.into_inner());
                            if let Some(pos) = guard.iter().position(|(k, _)| k == &key) {
                                guard.remove(pos);
                            } else if guard.len() >= MAX_GODOT_MOUNTED_BANKS {
                                guard.pop_back();
                            }
                            guard.push_front((key, Arc::new(archive)));
                            Ok::<_, rquickjs::Error>(true)
                        },
                    )?,
                )?;
                globals.set(
                    "__quaCall",
                    Function::new(ctx.clone(), move |method: String, payload: String| {
                        json_bridge
                            .call(&[method.to_variant(), payload.to_variant()])
                            .to::<GString>()
                            .to_string()
                    })?,
                )?;
                globals.set(
                    "__quaRead",
                    Function::new(ctx.clone(), move |path: String| {
                        let value =
                            read_bridge.call(&["read_bytes".to_variant(), path.to_variant()]);
                        let bytes = value.try_to::<PackedByteArray>().map_err(|_| {
                            rquickjs::Error::new_from_js("Variant", "PackedByteArray")
                        })?;
                        Ok::<_, rquickjs::Error>(Bytes(bytes.to_vec()))
                    })?,
                )?;
                globals.set(
                    "__quaWrite",
                    Function::new(
                        ctx.clone(),
                        move |path: String, bytes: TypedArray<'_, u8>| {
                            let bytes = PackedByteArray::from(bytes.as_bytes().unwrap_or_default());
                            write_bridge
                                .call(&[
                                    "write_bytes".to_variant(),
                                    path.to_variant(),
                                    bytes.to_variant(),
                                ])
                                .to::<bool>()
                        },
                    )?,
                )?;
                globals.set(
                    "__quaResource",
                    Function::new(
                        ctx.clone(),
                        move |metadata: String, bytes: TypedArray<'_, u8>| {
                            let raw = bytes.as_bytes().unwrap_or_default();
                            let payload =
                                match decode_quaaudio_for_godot(&metadata, raw, &banks_res) {
                                    Ok(Some(wav)) => PackedByteArray::from(wav.as_slice()),
                                    Ok(None) => PackedByteArray::from(raw),
                                    Err(message) => return format!("{{\"error\":{message:?}}}"),
                                };
                            bridge
                                .call(&[
                                    "resource_create".to_variant(),
                                    metadata.to_variant(),
                                    payload.to_variant(),
                                ])
                                .to::<GString>()
                                .to_string()
                        },
                    )?,
                )?;
                globals.set(
                    "__quaDecodeUtf8",
                    Function::new(ctx.clone(), |bytes: TypedArray<'_, u8>| {
                        String::from_utf8_lossy(bytes.as_bytes().unwrap_or_default()).into_owned()
                    })?,
                )?;
                globals.set(
                    "__quaEncodeUtf8",
                    Function::new(ctx.clone(), |text: String| Bytes(text.into_bytes()))?,
                )?;
                ctx.eval::<(), _>(source.as_bytes())?;
                Ok(())
            })();
            result.map_err(|e| exception(&ctx, e))
        })?;
        self.runtime = Some(runtime);
        self.context = Some(context);
        Ok(())
    }

    #[func]
    fn tick(&mut self, now: f64, events: GString) -> bool {
        if !self.error.is_empty() {
            return false;
        }
        let Some(context) = &self.context else {
            return false;
        };
        let result = context.with(|ctx| {
            let result = (|| -> rquickjs::Result<()> {
                let tick: Function = ctx.globals().get("__quaTick")?;
                tick.call::<_, ()>((now, events.to_string()))
            })();
            result.map_err(|e| exception(&ctx, e))
        });
        if let Err(error) = result {
            self.error = error;
        } else if let Some(runtime) = &self.runtime {
            // Yield between jobs so skip/bootstrap chains cannot monopolize a frame.
            // Individual synchronous jobs still run to completion; never interrupt JS
            // halfway through a store transaction or a native resource operation.
            let deadline = Instant::now() + Duration::from_millis(4);
            for _ in 0..4096 {
                match runtime.execute_pending_job() {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(error) => {
                        self.error = error
                            .0
                            .with(|ctx| exception(&ctx, rquickjs::Error::Exception));
                        break;
                    }
                }
                if Instant::now() >= deadline {
                    break;
                }
            }
        }
        if !self.error.is_empty() {
            godot_error!("QuaEngine: {}", self.error);
        }
        self.error.is_empty()
    }

    #[func]
    fn last_error(&self) -> GString {
        self.error.as_str().into()
    }

    #[func]
    fn request_shutdown(&mut self) -> bool {
        let Some(context) = &self.context else {
            return true;
        };
        let result = context.with(|ctx| {
            ctx.eval::<(), _>("if(typeof __quaShutdown === 'function') { __quaShutdown(); }")
                .map_err(|error| exception(&ctx, error))
        });
        if let Err(error) = result {
            self.error = error;
            return false;
        }
        true
    }

    #[func]
    fn is_closed(&self) -> bool {
        self.context
            .as_ref()
            .map(|context| {
                context.with(|ctx| ctx.globals().get::<_, bool>("__quaClosed").unwrap_or(false))
            })
            .unwrap_or(true)
    }

    #[func]
    fn inspect(&self) -> GString {
        let Some(context) = &self.context else {
            return "{}".into();
        };
        let value = context.with(|ctx| {
            ctx.eval::<String, _>("JSON.stringify(globalThis.__quaInspect?.() || {})")
                .unwrap_or_else(|_| "{}".to_string())
        });
        value.as_str().into()
    }

    #[func]
    fn stop(&mut self) {
        // Context must be dropped before its runtime, including editor reload/quit.
        self.context.take();
        self.runtime.take();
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

/// Real-time structural binaural HRTF processor for Godot `AudioStreamGenerator` playback.
#[derive(GodotClass)]
#[class(base=RefCounted, init)]
struct QuaAudioHrtf {
    pcm: Vec<f32>,
    channels: usize,
    sample_rate: u32,
    frames: usize,
    cursor: f64,
    rate: f64,
    looped: bool,
    ended: bool,
    processor: Option<quajs_audio_hrtf::HrtfProcessor>,
    spatial: quajs_audio_hrtf::SpatialParams,
    listener: quajs_audio_hrtf::ListenerParams,
    base: Base<RefCounted>,
}

#[godot_api]
impl QuaAudioHrtf {
    #[func]
    fn open_wav(&mut self, bytes: PackedByteArray) -> bool {
        let raw = bytes.to_vec();
        if raw.len() < 44 || &raw[0..4] != b"RIFF" || &raw[8..12] != b"WAVE" {
            return false;
        }
        let mut offset = 12usize;
        let mut audio_format = 0u16;
        let mut channels = 0u16;
        let mut sample_rate = 0u32;
        let mut bits_per_sample = 0u16;
        let mut data_offset: Option<usize> = None;
        let mut data_size = 0usize;
        while offset + 8 <= raw.len() {
            let chunk_id = &raw[offset..offset + 4];
            let chunk_size =
                u32::from_le_bytes(raw[offset + 4..offset + 8].try_into().unwrap()) as usize;
            let payload = offset + 8;
            if payload.saturating_add(chunk_size) > raw.len() {
                break;
            }
            if chunk_id == b"fmt " && chunk_size >= 16 {
                audio_format = u16::from_le_bytes([raw[payload], raw[payload + 1]]);
                channels = u16::from_le_bytes([raw[payload + 2], raw[payload + 3]]);
                sample_rate = u32::from_le_bytes(raw[payload + 4..payload + 8].try_into().unwrap());
                bits_per_sample = u16::from_le_bytes([raw[payload + 14], raw[payload + 15]]);
            } else if chunk_id == b"data" {
                data_offset = Some(payload);
                data_size = chunk_size;
                break;
            }
            offset = payload + chunk_size + (chunk_size & 1);
        }
        let Some(data_start) = data_offset else {
            return false;
        };
        let bytes_per_sample = (bits_per_sample / 8) as usize;
        if channels == 0 || sample_rate == 0 || bytes_per_sample == 0 {
            return false;
        }
        let total_samples = data_size / bytes_per_sample;
        let frames = total_samples / (channels as usize);
        if frames == 0 {
            return false;
        }
        let mut pcm = Vec::with_capacity(frames * (channels as usize));
        if audio_format == 1 && bits_per_sample == 16 {
            for chunk in raw[data_start..data_start + total_samples * 2].chunks_exact(2) {
                pcm.push(f32::from(i16::from_le_bytes([chunk[0], chunk[1]])) / 32768.0);
            }
        } else if audio_format == 3 && bits_per_sample == 32 {
            for chunk in raw[data_start..data_start + total_samples * 4].chunks_exact(4) {
                pcm.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
            }
        } else {
            return false;
        }
        self.pcm = pcm;
        self.channels = channels as usize;
        self.sample_rate = sample_rate;
        self.frames = frames;
        self.cursor = 0.0;
        self.rate = 1.0;
        self.ended = false;
        let mut proc = quajs_audio_hrtf::HrtfProcessor::new(sample_rate);
        proc.update(self.spatial, self.listener);
        self.processor = Some(proc);
        true
    }

    /// Populate HRTF source directly from an `AudioStreamWAV`'s existing 16-bit signed PCM slice,
    /// avoiding duplicate full-WAV byte buffers on non-spatial tracks.
    #[func]
    fn open_pcm16(&mut self, bytes: PackedByteArray, channels: i64, sample_rate: i64) -> bool {
        if channels <= 0 || sample_rate <= 0 {
            return false;
        }
        let ch = channels as usize;
        let sr = sample_rate as u32;
        let slice = bytes.as_slice();
        let total_samples = slice.len() / 2;
        let frames = total_samples / ch;
        if frames == 0 {
            return false;
        }
        let mut pcm = Vec::with_capacity(frames * ch);
        for chunk in slice[..frames * ch * 2].chunks_exact(2) {
            pcm.push(f32::from(i16::from_le_bytes([chunk[0], chunk[1]])) / 32768.0);
        }
        self.pcm = pcm;
        self.channels = ch;
        self.sample_rate = sr;
        self.frames = frames;
        self.cursor = 0.0;
        self.rate = 1.0;
        self.ended = false;
        let mut proc = quajs_audio_hrtf::HrtfProcessor::new(sr);
        proc.update(self.spatial, self.listener);
        self.processor = Some(proc);
        true
    }

    #[func]
    fn sample_rate(&self) -> i64 {
        i64::from(self.sample_rate)
    }

    #[func]
    fn duration_ms(&self) -> f64 {
        if self.sample_rate == 0 {
            return 0.0;
        }
        (self.frames as f64) * 1000.0 / f64::from(self.sample_rate)
    }

    #[func]
    fn position_ms(&self) -> f64 {
        if self.sample_rate == 0 {
            return 0.0;
        }
        self.cursor * 1000.0 / f64::from(self.sample_rate)
    }

    #[func]
    fn is_ended(&self) -> bool {
        self.ended
    }

    #[func]
    fn set_loop(&mut self, enabled: bool) {
        self.looped = enabled;
        if enabled {
            self.ended = false;
        }
    }

    #[func]
    fn set_rate(&mut self, rate: f64) {
        if rate.is_finite() {
            self.rate = rate.clamp(0.25, 4.0);
        }
    }

    #[func]
    fn seek_ms(&mut self, ms: f64) {
        if !ms.is_finite() || self.sample_rate == 0 {
            return;
        }
        let target = (ms.max(0.0) * f64::from(self.sample_rate) / 1000.0).min(self.frames as f64);
        self.cursor = target;
        self.ended = false;
        if let Some(proc) = self.processor.as_mut() {
            proc.reset();
            proc.update(self.spatial, self.listener);
        }
    }

    /// Update spatial parameters from a 16-element `PackedFloat64Array`:
    /// `[enabled, equalPower, distModel, x, y, z, ox, oy, oz, refD, maxD, rolloff, innerDeg, outerDeg, outerGain, baked]`.
    #[func]
    fn set_spatial(&mut self, params: PackedFloat64Array) {
        let slice = params.as_slice();
        if slice.len() < 16 || !slice.iter().take(16).all(|v| v.is_finite()) {
            return;
        }
        let ref_d = slice[9].max(0.001);
        self.spatial = quajs_audio_hrtf::SpatialParams {
            enabled: slice[0] > 0.5,
            panning_model: if slice[1] > 0.5 {
                quajs_audio_hrtf::PanningModel::EqualPower
            } else {
                quajs_audio_hrtf::PanningModel::Hrtf
            },
            distance_model: match slice[2] as i64 {
                0 => quajs_audio_hrtf::DistanceModel::Linear,
                2 => quajs_audio_hrtf::DistanceModel::Exponential,
                _ => quajs_audio_hrtf::DistanceModel::Inverse,
            },
            position: [slice[3], slice[4], slice[5]],
            orientation: [slice[6], slice[7], slice[8]],
            ref_distance: ref_d,
            max_distance: slice[10].max(ref_d),
            rolloff_factor: slice[11].max(0.0),
            cone_inner_angle: slice[12].clamp(0.0, 360.0),
            cone_outer_angle: slice[13].clamp(0.0, 360.0),
            cone_outer_gain: slice[14].clamp(0.0, 1.0),
            baked_binaural: slice[15] > 0.5,
        };
        if let Some(proc) = self.processor.as_mut() {
            proc.update(self.spatial, self.listener);
        }
    }

    /// Update listener parameters from a 9-element `PackedFloat64Array`:
    /// `[px, py, pz, fx, fy, fz, ux, uy, uz]`.
    #[func]
    fn set_listener(&mut self, params: PackedFloat64Array) {
        let slice = params.as_slice();
        if slice.len() < 9 || !slice.iter().take(9).all(|v| v.is_finite()) {
            return;
        }
        self.listener = quajs_audio_hrtf::ListenerParams {
            position: [slice[0], slice[1], slice[2]],
            forward: [slice[3], slice[4], slice[5]],
            up: [slice[6], slice[7], slice[8]],
        };
        if let Some(proc) = self.processor.as_mut() {
            proc.update(self.spatial, self.listener);
        }
    }

    #[func]
    fn fill_frames(&mut self, count: i64) -> PackedVector2Array {
        let mut out = PackedVector2Array::new();
        if count <= 0 || self.frames == 0 || self.ended {
            return out;
        }
        let Some(proc) = self.processor.as_mut() else {
            return out;
        };
        let n = (count as usize).min(4096);
        let ch = self.channels.max(1);
        for _ in 0..n {
            if self.cursor >= self.frames as f64 {
                if self.looped {
                    self.cursor = self.cursor.rem_euclid(self.frames as f64);
                } else {
                    self.cursor = self.frames as f64;
                    self.ended = true;
                    break;
                }
            }
            let a = (self.cursor as usize).min(self.frames - 1);
            let b = if a + 1 < self.frames {
                a + 1
            } else if self.looped {
                0
            } else {
                a
            };
            let mix = (self.cursor - a as f64) as f32;
            let l = self.pcm[a * ch] * (1.0 - mix) + self.pcm[b * ch] * mix;
            let r = if ch >= 2 {
                self.pcm[a * ch + 1] * (1.0 - mix) + self.pcm[b * ch + 1] * mix
            } else {
                l
            };
            let [ol, or] = proc.process_frame(l, r);
            out.push(Vector2::new(ol, or));
            self.cursor += self.rate;
        }
        out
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
