//! Main-thread C ABI for Unity. Each handle owns an independent JS realm.
//! Callbacks borrow their output only until the next callback; it is copied here.
use quajs_audio_effects::{EffectControls, EffectRack, TrackEffect};
use quajs_audio_hrtf::{HrtfProcessor, ListenerParams, SpatialParams};
use quajs_scene_vm::{HostFunction, Reply, SceneVm};
use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, RwLock};

const MAX_BYTES: usize = 512 * 1024 * 1024;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
/// The main thread only adds and removes tracks under this lock.
static AUDIO_TRACKS: LazyLock<RwLock<HashMap<u64, Arc<AudioTrack>>>> =
    LazyLock::new(RwLock::default);
thread_local! {
    static VMS: RefCell<HashMap<u64, SceneVm>> = RefCell::new(HashMap::new());
    static QLX_CLIPS: RefCell<HashMap<u64, QlxClip>> = RefCell::new(HashMap::new());
    static LAST_ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

#[repr(C)]
#[derive(Default)]
pub struct QlxVideoInfo {
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub frames: u32,
    pub duration_ms: f64,
}

struct QlxClip {
    decoder: qualix::Decoder<std::io::Cursor<Vec<u8>>>,
    color: qualix::Color,
}

#[repr(C)]
#[derive(Default)]
pub struct BridgeReply {
    pub data: *const u8,
    pub length: usize,
}

pub type BridgeCallback = unsafe extern "C" fn(
    user: *mut c_void,
    method: *const u8,
    method_length: usize,
    payload: *const u8,
    payload_length: usize,
    bytes: *const u8,
    bytes_length: usize,
    reply: *mut BridgeReply,
) -> i32;

#[derive(Clone, Copy)]
struct Bridge {
    callback: BridgeCallback,
    user: *mut c_void,
}

impl Bridge {
    fn call(self, method: &str, payload: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
        let mut reply = BridgeReply::default();
        let status = unsafe {
            (self.callback)(
                self.user,
                method.as_ptr(),
                method.len(),
                payload.as_ptr(),
                payload.len(),
                bytes.as_ptr(),
                bytes.len(),
                &mut reply,
            )
        };
        if reply.length > MAX_BYTES || (reply.data.is_null() && reply.length != 0) {
            return Err("Invalid host reply".into());
        }
        let data = if reply.length == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(reply.data, reply.length) }.to_vec()
        };
        if status != 0 {
            return Err(String::from_utf8_lossy(&data).into_owned());
        }
        Ok(data)
    }
    fn text(self, method: &str, payload: &str, bytes: &[u8]) -> Result<String, String> {
        String::from_utf8(self.call(method, payload, bytes)?).map_err(|error| error.to_string())
    }
    fn functions(self) -> [(&'static str, HostFunction); 4] {
        [
            (
                "__quaCall",
                Box::new(move |args| {
                    self.text(args.text(0)?, args.text(1)?, &[])
                        .map(Reply::Text)
                }),
            ),
            (
                "__quaRead",
                Box::new(move |args| {
                    self.call("read_bytes", args.text(0)?, &[])
                        .map(Reply::Bytes)
                }),
            ),
            (
                "__quaWrite",
                Box::new(move |args| {
                    self.text("write_bytes", args.text(0)?, args.bytes(1)?)
                        .map(|value| Reply::Flag(value == "true"))
                }),
            ),
            (
                "__quaResource",
                Box::new(move |args| {
                    self.text("resource_create", args.text(0)?, args.bytes(1)?)
                        .map(Reply::Text)
                }),
            ),
        ]
    }
}

fn error(message: impl Into<String>) {
    LAST_ERROR.with(|value| *value.borrow_mut() = message.into());
}
fn guarded<T: Default>(body: impl FnOnce() -> T) -> T {
    catch_unwind(AssertUnwindSafe(body)).unwrap_or_else(|_| {
        error("Unity VM panic contained at C ABI boundary");
        T::default()
    })
}
unsafe fn input<'a>(data: *const u8, length: usize) -> Result<&'a [u8], String> {
    if length > MAX_BYTES || (data.is_null() && length != 0) {
        return Err("Invalid input buffer".into());
    }
    Ok(if length == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(data, length) }
    })
}

/// # Safety
/// Buffers must be readable for their lengths. Callback/user must outlive the handle,
/// run on the creating thread and never throw or call back into this VM reentrantly.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_create(
    source: *const u8,
    length: usize,
    callback: Option<BridgeCallback>,
    user: *mut c_void,
) -> u64 {
    guarded(|| {
        let result = (|| {
            let source = unsafe { input(source, length)? };
            let callback = callback.ok_or("Missing Unity host callback")?;
            let vm = SceneVm::start(source, Bridge { callback, user }.functions())?;
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            VMS.with(|vms| {
                vms.try_borrow_mut()
                    .map_err(|_| "Reentrant VM creation".to_string())
                    .map(|mut map| {
                        map.insert(id, vm);
                        id
                    })
            })
        })();
        match result {
            Ok(id) => id,
            Err(message) => {
                error(message);
                0
            }
        }
    })
}

/// # Safety
/// Events must be a readable UTF-8 buffer. Use the creating thread.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_tick(
    id: u64,
    now: f64,
    events: *const u8,
    length: usize,
) -> i32 {
    guarded(|| {
        VMS.with(|vms| {
            let Ok(mut map) = vms.try_borrow_mut() else {
                error("Reentrant Unity VM call");
                return 0;
            };
            let Some(vm) = map.get_mut(&id) else {
                error("Unknown Unity VM handle or wrong thread");
                return 0;
            };
            let result = unsafe { input(events, length) }
                .and_then(|bytes| std::str::from_utf8(bytes).map_err(|e| e.to_string()))
                .and_then(|events| vm.tick(now, events));
            match result {
                Ok(()) => 1,
                Err(message) => {
                    error(message);
                    0
                }
            }
        })
    })
}

#[no_mangle]
pub extern "C" fn qua_unity_shutdown(id: u64) -> i32 {
    guarded(|| {
        VMS.with(|vms| {
            let Ok(mut map) = vms.try_borrow_mut() else {
                return 0;
            };
            let Some(vm) = map.get_mut(&id) else {
                return 0;
            };
            match vm.request_shutdown() {
                Ok(()) => 1,
                Err(message) => {
                    error(message);
                    0
                }
            }
        })
    })
}

#[no_mangle]
pub extern "C" fn qua_unity_is_closed(id: u64) -> i32 {
    guarded(|| {
        VMS.with(|vms| {
            let Ok(map) = vms.try_borrow() else {
                return 0;
            };
            map.get(&id).map_or(1, |vm| i32::from(vm.is_closed()))
        })
    })
}

#[no_mangle]
pub extern "C" fn qua_unity_drop(id: u64) -> i32 {
    guarded(|| {
        VMS.with(|vms| match vms.try_borrow_mut() {
            Ok(mut map) => i32::from(map.remove(&id).is_some()),
            Err(_) => 0,
        })
    })
}

/// Returns the required UTF-8 length; writes at most capacity bytes, without NUL.
/// # Safety
/// Output must be writable for capacity bytes unless null with zero capacity.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_last_error(output: *mut u8, capacity: usize) -> usize {
    guarded(|| {
        LAST_ERROR.with(|message| {
            let message = message.borrow();
            if !output.is_null() {
                unsafe {
                    std::ptr::copy_nonoverlapping(
                        message.as_ptr(),
                        output,
                        capacity.min(message.len()),
                    )
                };
            }
            message.len()
        })
    })
}

/// # Safety
/// `bytes` must be readable for `length` bytes and `out_info` must point to a valid aligned `QlxVideoInfo`.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_qlx_open(
    bytes: *const u8,
    length: usize,
    out_info: *mut QlxVideoInfo,
) -> u64 {
    guarded(|| {
        let result = (|| -> Result<u64, String> {
            if out_info.is_null() {
                return Err("Missing QuaLix info output pointer".into());
            }
            let slice = unsafe { input(bytes, length)? };
            if slice.len() < 4
                || slice[..3] != qualix::SIGNATURE
                || slice[3] != qualix::FORMAT_VERSION
            {
                return Err(format!(
                    "Unsupported or truncated QuaLix v{} stream",
                    qualix::FORMAT_VERSION
                ));
            }
            let decoder =
                qualix::Decoder::open(std::io::Cursor::new(slice.to_vec()), qualix::DEFAULT_BUDGET)
                    .map_err(|e| e.to_string())?;
            let info = decoder.info();
            let duration_ms = if info.frames == 0 || info.fps_num == 0 || info.fps_den == 0 {
                0.0
            } else {
                (info.frames as f64) * 1000.0 * (info.fps_den as f64) / (info.fps_num as f64)
            };
            unsafe {
                out_info.write(QlxVideoInfo {
                    width: info.width,
                    height: info.height,
                    fps_num: info.fps_num,
                    fps_den: info.fps_den,
                    frames: info.frames,
                    duration_ms,
                });
            }
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            QLX_CLIPS.with(|clips| {
                clips
                    .try_borrow_mut()
                    .map_err(|_| "Reentrant QuaLix clip allocation".to_string())
                    .map(|mut map| {
                        map.insert(
                            id,
                            QlxClip {
                                decoder,
                                color: info.color,
                            },
                        );
                        id
                    })
            })
        })();
        match result {
            Ok(id) => id,
            Err(message) => {
                error(message);
                0
            }
        }
    })
}

/// # Safety
/// `out_rgba` must point to a writable buffer of at least `capacity` bytes matching `width * height * 4`.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_qlx_decode_rgba8(
    handle: u64,
    frame_index: u32,
    out_rgba: *mut u8,
    capacity: usize,
) -> i32 {
    guarded(|| {
        if out_rgba.is_null() {
            error("Missing RGBA output buffer");
            return 0;
        }
        QLX_CLIPS.with(|clips| {
            let Ok(mut map) = clips.try_borrow_mut() else {
                error("Reentrant QuaLix clip access");
                return 0;
            };
            let Some(clip) = map.get_mut(&handle) else {
                error("Unknown QuaLix clip handle or wrong thread");
                return 0;
            };
            let frame = match clip.decoder.decode(frame_index) {
                Ok(frame) => frame,
                Err(err) => {
                    error(err.to_string());
                    return 0;
                }
            };
            let expected = frame.pixels.len();
            if capacity < expected {
                error("QuaLix RGBA output buffer too small");
                return 0;
            }
            let dst = unsafe { std::slice::from_raw_parts_mut(out_rgba, expected) };
            match clip.color {
                qualix::Color::Srgb8 => dst.copy_from_slice(frame.pixels),
                qualix::Color::Pq10 | qualix::Color::Hlg10 => {
                    for (src, px) in frame
                        .pixels
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .zip(dst.as_chunks_mut::<4>().0.iter_mut())
                    {
                        let v = u32::from_le_bytes(*src);
                        px[0] = ((v & 0x3ff) >> 2) as u8;
                        px[1] = (((v >> 10) & 0x3ff) >> 2) as u8;
                        px[2] = (((v >> 20) & 0x3ff) >> 2) as u8;
                        px[3] = (((v >> 30) & 0x3) * 85) as u8;
                    }
                }
            }
            1
        })
    })
}

#[no_mangle]
pub extern "C" fn qua_unity_qlx_close(handle: u64) -> i32 {
    guarded(|| {
        QLX_CLIPS.with(|clips| match clips.try_borrow_mut() {
            Ok(mut map) => i32::from(map.remove(&handle).is_some()),
            Err(_) => 0,
        })
    })
}

/// What a track with effects or a placement goes through between its Unity source and the
/// mixer: effects, volume, placement and room.
struct AudioTrack {
    effects: EffectControls,
    /// Written by the main thread. The audio thread does not wait for it.
    settings: Mutex<TrackSettings>,
    /// Only the audio thread works with it.
    output: Mutex<TrackOutput>,
}

struct TrackSettings {
    spatial: SpatialParams,
    listener: ListenerParams,
    gain: f32,
    reset: bool,
}

struct TrackOutput {
    effects: EffectRack,
    room: HrtfProcessor,
    /// Follows the setting without clicks. Nothing before the first block.
    gain: Option<f32>,
    gain_step: f32,
}

impl AudioTrack {
    fn new(sample_rate: u32) -> Self {
        let effects = EffectControls::default();
        effects.set_format(f64::from(sample_rate), 2);
        Self {
            settings: Mutex::new(TrackSettings {
                spatial: SpatialParams::default(),
                listener: ListenerParams::default(),
                gain: 1.0,
                reset: false,
            }),
            output: Mutex::new(TrackOutput {
                effects: EffectRack::new(effects.clone()),
                room: HrtfProcessor::new(sample_rate),
                gain: None,
                gain_step: 1.0 - (-1.0 / (sample_rate as f32 * 0.01)).exp(),
            }),
            effects,
        }
    }

    fn settings(&self) -> MutexGuard<'_, TrackSettings> {
        self.settings.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn process(&self, samples: &mut [f32], channels: usize) {
        let mut output = self.output.lock().unwrap_or_else(|e| e.into_inner());
        let TrackOutput {
            effects,
            room,
            gain,
            gain_step,
        } = &mut *output;
        let mut target = gain.unwrap_or(1.0);
        if let Ok(mut settings) = self.settings.try_lock() {
            target = settings.gain;
            if std::mem::take(&mut settings.reset) {
                effects.reset();
                room.reset();
                *gain = None;
            }
            room.update(settings.spatial, settings.listener);
        }
        effects.refresh();
        let gain = gain.get_or_insert(target);
        let changed = room.is_active() || !effects.is_empty();
        for frame in samples.chunks_exact_mut(channels) {
            *gain += (target - *gain) * *gain_step;
            let mut pair = [frame[0], *frame.get(1).unwrap_or(&frame[0])];
            effects.process(&mut pair, true);
            let [left, right] = room.process_frame(pair[0] * *gain, pair[1] * *gain);
            if let [first, second, others @ ..] = frame {
                (*first, *second) = (left, right);
                // The other speakers would still have the sound of the source.
                let share = if changed { 0.0 } else { *gain };
                others.iter_mut().for_each(|sample| *sample *= share);
            } else {
                frame[0] = (left + right) * 0.5;
            }
        }
    }
}

fn audio_track(handle: u64) -> Option<Arc<AudioTrack>> {
    let tracks = AUDIO_TRACKS.read().unwrap_or_else(|e| e.into_inner());
    tracks.get(&handle).cloned()
}

fn with_audio_track(handle: u64, action: impl FnOnce(&AudioTrack) -> bool) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        audio_track(handle).is_some_and(|track| action(&track))
    }));
    result.unwrap_or(false).into()
}

#[no_mangle]
pub extern "C" fn qua_unity_audio_create(sample_rate: u32) -> u64 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let track = Arc::new(AudioTrack::new(sample_rate.max(8_000)));
        let mut tracks = AUDIO_TRACKS.write().unwrap_or_else(|e| e.into_inner());
        tracks.insert(id, track);
        id
    }));
    result.unwrap_or(0)
}

/// Place the source and the listener, in the layouts of `SpatialParams::from_packed` and
/// `ListenerParams::from_packed`.
///
/// # Safety
/// `spatial` and `listener` must be valid for reads of as many `f64` elements as their lengths.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_audio_place(
    handle: u64,
    spatial: *const f64,
    spatial_len: usize,
    listener: *const f64,
    listener_len: usize,
) -> i32 {
    if spatial.is_null() || listener.is_null() {
        return 0;
    }
    let spatial = unsafe { std::slice::from_raw_parts(spatial, spatial_len) };
    let listener = unsafe { std::slice::from_raw_parts(listener, listener_len) };
    with_audio_track(handle, |track| {
        let (Some(spatial), Some(listener)) = (
            SpatialParams::from_packed(spatial),
            ListenerParams::from_packed(listener),
        ) else {
            return false;
        };
        let mut settings = track.settings();
        (settings.spatial, settings.listener) = (spatial, listener);
        true
    })
}

/// Set all effects, in the layout of `TrackEffect::from_packed`.
///
/// # Safety
/// `effects` must be valid for reads of `len` `f64` elements.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_audio_effects(
    handle: u64,
    effects: *const f64,
    len: usize,
) -> i32 {
    if effects.is_null() {
        return 0;
    }
    let effects = unsafe { std::slice::from_raw_parts(effects, len) };
    with_audio_track(handle, |track| {
        let Some((seed, effects)) = TrackEffect::from_packed(effects) else {
            return false;
        };
        track.effects.sync(seed, effects, 1.0);
        true
    })
}

/// The volume behind the effects.
#[no_mangle]
pub extern "C" fn qua_unity_audio_gain(handle: u64, gain: f32) -> i32 {
    with_audio_track(handle, |track| {
        if !gain.is_finite() {
            return false;
        }
        track.settings().gain = gain.max(0.0);
        true
    })
}

/// Process interleaved samples in place, from the audio thread (`OnAudioFilterRead`).
///
/// # Safety
/// `data` must be valid for reads and writes of `sample_count` contiguous `f32` elements.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_audio_process(
    handle: u64,
    data: *mut f32,
    sample_count: usize,
    channels: u32,
) -> i32 {
    if data.is_null() || channels == 0 {
        return 0;
    }
    let samples = unsafe { std::slice::from_raw_parts_mut(data, sample_count) };
    with_audio_track(handle, |track| {
        track.process(samples, channels as usize);
        true
    })
}

/// Forget the sound so far, after a seek or a stop.
#[no_mangle]
pub extern "C" fn qua_unity_audio_reset(handle: u64) -> i32 {
    with_audio_track(handle, |track| {
        track.settings().reset = true;
        true
    })
}

#[no_mangle]
pub extern "C" fn qua_unity_audio_destroy(handle: u64) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut tracks = AUDIO_TRACKS.write().unwrap_or_else(|e| e.into_inner());
        let track = tracks.remove(&handle);
        drop(tracks);
        track.is_some()
    }));
    result.unwrap_or(false).into()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(feature = "hermes"))]
    unsafe extern "C" fn bridge(
        _: *mut c_void,
        method: *const u8,
        n: usize,
        _: *const u8,
        _: usize,
        _: *const u8,
        _: usize,
        reply: *mut BridgeReply,
    ) -> i32 {
        let method = unsafe { std::str::from_utf8(std::slice::from_raw_parts(method, n)).unwrap() };
        let bytes: &'static [u8] = if method == "read_bytes" {
            &[0, 128, 255]
        } else {
            b"{\"value\":true}"
        };
        unsafe {
            *reply = BridgeReply {
                data: bytes.as_ptr(),
                length: bytes.len(),
            };
        };
        0
    }
    // quajs_scene_vm runs its own tests on both engines. These start from JavaScript source.
    #[cfg(not(feature = "hermes"))]
    fn create(source: &str) -> u64 {
        unsafe {
            qua_unity_create(
                source.as_ptr(),
                source.len(),
                Some(bridge),
                std::ptr::null_mut(),
            )
        }
    }
    #[cfg(not(feature = "hermes"))]
    fn tick(id: u64) -> i32 {
        unsafe { qua_unity_tick(id, 1.0, b"[]".as_ptr(), 2) }
    }

    #[cfg(not(feature = "hermes"))]
    #[test]
    fn isolated_realms_bytes_promises_and_shutdown() {
        let source = "globalThis.steps=0; globalThis.__quaInspect=()=>steps; globalThis.__quaTick=()=>{if(__quaRead('x')[2]!==255)throw Error('bytes');Promise.resolve().then(()=>steps++);}; globalThis.__quaShutdown=()=>{globalThis.__quaClosed=true};";
        let a = create(source);
        let b = create(source);
        assert_ne!(a, 0);
        assert_ne!(a, b);
        assert_eq!(tick(a), 1);
        VMS.with(|vms| {
            let map = vms.borrow();
            assert_eq!(map[&a].inspect(), "1");
            assert_eq!(map[&b].inspect(), "0");
        });
        assert_eq!(qua_unity_shutdown(a), 1);
        assert_eq!(qua_unity_is_closed(a), 1);
        assert_eq!(qua_unity_drop(a), 1);
        assert_eq!(qua_unity_drop(a), 0);
        assert_eq!(tick(a), 0);
        assert_eq!(tick(b), 1);
        assert_eq!(qua_unity_drop(b), 1);
    }
    #[cfg(not(feature = "hermes"))]
    #[test]
    fn errors_invalid_buffers_and_wrong_thread_are_rejected() {
        assert_eq!(
            unsafe { qua_unity_create(std::ptr::null(), 1, Some(bridge), std::ptr::null_mut()) },
            0
        );
        assert_eq!(create("throw Error('fixture')"), 0);
        let id = create("globalThis.__quaTick=()=>{throw Error('tick fixture')}");
        assert_eq!(std::thread::spawn(move || tick(id)).join().unwrap(), 0);
        assert_eq!(tick(id), 0);
        let length = unsafe { qua_unity_last_error(std::ptr::null_mut(), 0) };
        let mut bytes = vec![0; length];
        unsafe {
            qua_unity_last_error(bytes.as_mut_ptr(), bytes.len());
        }
        assert!(String::from_utf8(bytes).unwrap().contains("tick fixture"));
        assert_eq!(qua_unity_drop(id), 1);
    }

    #[test]
    fn qlx_clip_c_abi_opens_decodes_and_rejects_bad_versions() {
        let mut qlx_bytes = Vec::new();
        {
            let info = qualix::ClipInfo {
                width: 2,
                height: 1,
                fps_num: 24,
                fps_den: 1,
                frames: 2,
                key_interval: 2,
                color: qualix::Color::Srgb8,
                drop_bits: 0,
            };
            let mut enc = qualix::Encoder::new(&mut qlx_bytes, info).unwrap();
            enc.write_frame(&[10, 20, 30, 255, 40, 50, 60, 255])
                .unwrap();
            enc.write_frame(&[200, 100, 50, 255, 1, 2, 3, 255]).unwrap();
            enc.finish().unwrap();
        }
        let mut info = QlxVideoInfo::default();
        let handle = unsafe { qua_unity_qlx_open(qlx_bytes.as_ptr(), qlx_bytes.len(), &mut info) };
        assert_ne!(handle, 0);
        assert_eq!((info.width, info.height, info.frames), (2, 1, 2));
        let mut rgba = vec![0u8; 8];
        assert_eq!(
            unsafe { qua_unity_qlx_decode_rgba8(handle, 1, rgba.as_mut_ptr(), rgba.len()) },
            1
        );
        assert_eq!(rgba, vec![200, 100, 50, 255, 1, 2, 3, 255]);
        assert_eq!(qua_unity_qlx_close(handle), 1);
        assert_eq!(qua_unity_qlx_close(handle), 0);

        let mut bad = qlx_bytes;
        bad[3] = qualix::FORMAT_VERSION - 1;
        assert_eq!(
            unsafe { qua_unity_qlx_open(bad.as_ptr(), bad.len(), &mut info) },
            0
        );
    }

    const LISTENER: [f64; 9] = [0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0];

    fn process(track: u64, samples: &mut [f32], channels: u32) {
        let done = unsafe {
            qua_unity_audio_process(track, samples.as_mut_ptr(), samples.len(), channels)
        };
        assert_eq!(done, 1);
    }

    /// A tone of 3.2 kHz on the first two of `channels` speakers.
    fn tone(frames: usize, channels: usize) -> Vec<f32> {
        (0..frames)
            .flat_map(|i| {
                let sample = (std::f32::consts::TAU * 3200.0 * i as f32 / 48_000.0).sin() * 0.5;
                (0..channels).map(move |channel| if channel < 2 { sample } else { 0.1 })
            })
            .collect()
    }

    /// Loudest sample of one channel, after the first 0.1 s.
    fn level(samples: &[f32], channels: usize, channel: usize) -> f32 {
        samples
            .chunks_exact(channels)
            .skip(4800)
            .fold(0.0, |level, frame| level.max(frame[channel].abs()))
    }

    #[test]
    fn tracks_are_placed_on_the_audio_thread() {
        let track = qua_unity_audio_create(48_000);
        assert_ne!(track, 0);
        let mut spatial = [0.0; 20];
        spatial[..3].copy_from_slice(&[1.0, 0.0, 1.0]); // enabled, hrtf, inverse
        spatial[3] = -1.0; // hard left
        spatial[8] = 1.0; // orientation
        spatial[9..14].copy_from_slice(&[1.0, 10_000.0, 1.0, 360.0, 360.0]); // distance, cone
        spatial[16..].copy_from_slice(&[26.0, 1_900.0, 0.35, 0.6]); // hall
        let place = |len| unsafe {
            qua_unity_audio_place(track, spatial.as_ptr(), len, LISTENER.as_ptr(), 9)
        };
        assert_eq!(place(20), 1);
        assert_eq!(place(16), 0, "a caller with an older layout is refused");
        let (left, right) = std::thread::spawn(move || {
            let mut samples = tone(9600, 2);
            process(track, &mut samples, 2);
            (level(&samples, 2, 0), level(&samples, 2, 1))
        })
        .join()
        .unwrap();
        assert!(left > right * 1.4, "{left} {right}");
        let mut silence = vec![0.0; 9_600];
        process(track, &mut silence, 2);
        assert!(
            silence.iter().any(|sample| sample.abs() > 1e-3),
            "the hall rings on"
        );
        assert_eq!(qua_unity_audio_reset(track), 1);
        silence.fill(0.0);
        process(track, &mut silence, 2);
        assert!(silence.iter().all(|sample| *sample == 0.0));
        assert_eq!(qua_unity_audio_destroy(track), 1);
        assert_eq!(qua_unity_audio_destroy(track), 0);
    }

    #[test]
    fn effects_run_before_the_volume_on_any_number_of_speakers() {
        // One effect with one step, a drive (8) of 24 dB, in the layout of `TrackEffect::from_packed`.
        let drive: [f64; 12] = [7.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 8.0, -1.0, 24.0];
        let drive = [&drive[..], &[24.0]].concat();
        for channels in [1, 2, 6] {
            let track = qua_unity_audio_create(48_000);
            let play = |samples: &mut [f32]| process(track, samples, channels as u32);
            let mut clean = tone(9600, channels);
            play(&mut clean);
            assert_eq!(clean, tone(9600, channels), "nothing is set yet");

            let set = |numbers: &[f64]| unsafe {
                qua_unity_audio_effects(track, numbers.as_ptr(), numbers.len())
            };
            assert_eq!(set(&drive), 1);
            assert_eq!(set(&drive[..12]), 0);
            let mut loud = tone(9600, channels);
            play(&mut loud);
            assert_eq!(qua_unity_audio_gain(track, 0.1), 1);
            assert_eq!(qua_unity_audio_gain(track, f32::NAN), 0);
            let mut quiet = tone(9600, channels);
            play(&mut quiet);
            // Before the effect, a tenth of the volume would leave the drive almost clean.
            let (loud, quiet) = (level(&loud, channels, 0), level(&quiet, channels, 0));
            assert!((0.05..0.1).contains(&loud), "the drive limits it: {loud}");
            assert!((quiet * 10.0 - loud).abs() < 0.01, "{quiet} {loud}");

            assert_eq!(set(&[7.0, 0.0]), 1);
            assert_eq!(qua_unity_audio_gain(track, 1.0), 1);
            play(&mut tone(9600, channels));
            let mut after = tone(9600, channels);
            play(&mut after);
            let source = level(&tone(9600, channels), channels, 0);
            assert!((level(&after, channels, 0) - source).abs() < 0.001);
            assert_eq!(qua_unity_audio_destroy(track), 1);
        }
    }
}
