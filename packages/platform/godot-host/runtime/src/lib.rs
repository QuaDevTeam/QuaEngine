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
    if quaaudio::is_qaa(raw) {
        let decoded = quaaudio::decode_qaa(raw)
            .map_err(|error| format!("Failed decoding QuaAudio (.qaa): {error}"))?;
        return Ok(Some(quaaudio::write_wav_pcm16(
            decoded.sample_rate,
            decoded.channels,
            decoded.pcm_i32.as_deref(),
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
        let decoded = bank.decode_track(&ptr.track_key).map_err(|error| {
            format!(
                "Failed decoding QuaAudio track \"{}\": {error}",
                ptr.track_key
            )
        })?;
        return Ok(Some(quaaudio::write_wav_pcm16(
            decoded.sample_rate,
            decoded.channels,
            decoded.pcm_i32.as_deref(),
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

/// Software decoder for `.qlx` v8 streams in Godot projections.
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
            self.error = "Unsupported or truncated QuaLix v8 stream".to_string();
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
        self.decoder.as_ref().map_or(0, |d| i64::from(d.info().width))
    }

    #[func]
    fn height(&self) -> i64 {
        self.decoder.as_ref().map_or(0, |d| i64::from(d.info().height))
    }

    #[func]
    fn frame_count(&self) -> i64 {
        self.decoder.as_ref().map_or(0, |d| i64::from(d.info().frames))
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
                    for (src, dst) in frame.pixels.chunks_exact(4).zip(self.rgba.chunks_exact_mut(4))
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
