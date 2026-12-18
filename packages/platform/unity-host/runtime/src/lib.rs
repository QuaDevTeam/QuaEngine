//! Main-thread C ABI for Unity. Each handle owns an independent JS realm.
//! Callbacks borrow their output only until the next callback; it is copied here.
use rquickjs::{Context, Ctx, Function, IntoJs, Runtime, TypedArray, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

const MAX_BYTES: usize = 512 * 1024 * 1024;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static HRTF_PROCESSORS: LazyLock<Mutex<HashMap<u64, Arc<Mutex<quajs_audio_hrtf::HrtfProcessor>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
thread_local! {
    static VMS: RefCell<HashMap<u64, Vm>> = RefCell::new(HashMap::new());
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
    fn call(self, method: &str, payload: &str, bytes: &[u8]) -> rquickjs::Result<Vec<u8>> {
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
            return Err(rquickjs::Error::new_from_js_message(
                "host",
                "bytes",
                "Invalid host reply",
            ));
        }
        let data = if reply.length == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(reply.data, reply.length) }.to_vec()
        };
        if status != 0 {
            return Err(rquickjs::Error::new_from_js_message(
                "host",
                "bytes",
                String::from_utf8_lossy(&data),
            ));
        }
        Ok(data)
    }
    fn text(self, method: &str, payload: &str, bytes: &[u8]) -> rquickjs::Result<String> {
        String::from_utf8(self.call(method, payload, bytes)?).map_err(|error| {
            rquickjs::Error::new_from_js_message("host", "string", error.to_string())
        })
    }
}

struct Bytes(Vec<u8>);
impl<'js> IntoJs<'js> for Bytes {
    fn into_js(self, ctx: &Ctx<'js>) -> rquickjs::Result<Value<'js>> {
        TypedArray::<u8>::new(ctx.clone(), self.0)?.into_js(ctx)
    }
}

// Drop order matters: context before runtime. Never share a VM across threads.
struct Vm {
    context: Context,
    runtime: Runtime,
    error: String,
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

impl Vm {
    fn new(source: &[u8], bridge: Bridge) -> Result<Self, String> {
        let runtime = Runtime::new().map_err(|e| e.to_string())?;
        runtime.set_memory_limit(1024 * 1024 * 1024);
        runtime.set_max_stack_size(4 * 1024 * 1024);
        let context = Context::full(&runtime).map_err(|e| e.to_string())?;
        context.with(|ctx| {
            let result = (|| -> rquickjs::Result<()> {
                let globals = ctx.globals();
                globals.set(
                    "__quaCall",
                    Function::new(ctx.clone(), move |method: String, payload: String| {
                        bridge.text(&method, &payload, &[])
                    })?,
                )?;
                globals.set(
                    "__quaRead",
                    Function::new(ctx.clone(), move |path: String| {
                        bridge.call("read_bytes", &path, &[]).map(Bytes)
                    })?,
                )?;
                globals.set(
                    "__quaWrite",
                    Function::new(
                        ctx.clone(),
                        move |path: String, bytes: TypedArray<'_, u8>| {
                            bridge
                                .text("write_bytes", &path, bytes.as_bytes().unwrap_or_default())
                                .map(|value| value == "true")
                        },
                    )?,
                )?;
                globals.set(
                    "__quaResource",
                    Function::new(
                        ctx.clone(),
                        move |metadata: String, bytes: TypedArray<'_, u8>| {
                            bridge.text(
                                "resource_create",
                                &metadata,
                                bytes.as_bytes().unwrap_or_default(),
                            )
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
                ctx.eval::<(), _>(source)?;
                Ok(())
            })();
            result.map_err(|error| exception(&ctx, error))
        })?;
        Ok(Self {
            context,
            runtime,
            error: String::new(),
        })
    }
    fn tick(&mut self, now: f64, events: &str) -> Result<(), String> {
        if !self.error.is_empty() {
            return Err(self.error.clone());
        }
        self.context.with(|ctx| {
            let result = (|| -> rquickjs::Result<()> {
                let tick: Function = ctx.globals().get("__quaTick")?;
                tick.call::<_, ()>((now, events))
            })();
            result.map_err(|error| exception(&ctx, error))
        })?;
        // Yield between jobs, without interrupting a synchronous store transaction.
        let deadline = Instant::now() + Duration::from_millis(4);
        for _ in 0..4096 {
            match self.runtime.execute_pending_job() {
                Ok(true) => {}
                Ok(false) => break,
                Err(error) => {
                    return Err(error
                        .0
                        .with(|ctx| exception(&ctx, rquickjs::Error::Exception)))
                }
            }
            if Instant::now() >= deadline {
                break;
            }
        }
        Ok(())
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
            let vm = Vm::new(source, Bridge { callback, user })?;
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
                    vm.error = message.clone();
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
            vm.context.with(|ctx| {
                match ctx
                    .eval::<(), _>("if (typeof __quaShutdown === 'function') { __quaShutdown(); }")
                {
                    Ok(()) => 1,
                    Err(e) => {
                        vm.error = exception(&ctx, e);
                        error(vm.error.clone());
                        0
                    }
                }
            })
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
            map.get(&id).map_or(1, |vm| {
                vm.context.with(|ctx| {
                    i32::from(ctx.globals().get::<_, bool>("__quaClosed").unwrap_or(false))
                })
            })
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

/// Thread-safe HRTF processor handle usable from Unity's audio thread (`OnAudioFilterRead`).
#[no_mangle]
pub extern "C" fn qua_unity_hrtf_create(sample_rate: u32) -> u64 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let proc = Arc::new(Mutex::new(quajs_audio_hrtf::HrtfProcessor::new(
            sample_rate.max(8_000),
        )));
        let mut map = HRTF_PROCESSORS.lock().unwrap_or_else(|e| e.into_inner());
        map.insert(id, proc);
        id
    }));
    result.unwrap_or(0)
}

/// Update HRTF spatial (`16` f64 values) and listener (`9` f64 values) parameters from the main thread.
///
/// # Safety
/// `spatial_ptr` must be valid for reads of `spatial_len` (`>= 16`) `f64` elements and
/// `listener_ptr` must be valid for reads of `listener_len` (`>= 9`) `f64` elements.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_hrtf_update(
    handle: u64,
    spatial_ptr: *const f64,
    spatial_len: usize,
    listener_ptr: *const f64,
    listener_len: usize,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if handle == 0
            || spatial_ptr.is_null()
            || spatial_len < 16
            || listener_ptr.is_null()
            || listener_len < 9
        {
            return 0;
        }
        let sp = unsafe { std::slice::from_raw_parts(spatial_ptr, 16) };
        let ls = unsafe { std::slice::from_raw_parts(listener_ptr, 9) };
        if !sp.iter().all(|v| v.is_finite()) || !ls.iter().all(|v| v.is_finite()) {
            return 0;
        }
        let entry = {
            let map = HRTF_PROCESSORS.lock().unwrap_or_else(|e| e.into_inner());
            map.get(&handle).cloned()
        };
        let Some(proc_arc) = entry else {
            return 0;
        };
        let spatial = quajs_audio_hrtf::SpatialParams {
            enabled: sp[0] > 0.5,
            panning_model: if sp[1] > 0.5 {
                quajs_audio_hrtf::PanningModel::EqualPower
            } else {
                quajs_audio_hrtf::PanningModel::Hrtf
            },
            distance_model: match sp[2] as i32 {
                0 => quajs_audio_hrtf::DistanceModel::Linear,
                2 => quajs_audio_hrtf::DistanceModel::Exponential,
                _ => quajs_audio_hrtf::DistanceModel::Inverse,
            },
            position: [sp[3], sp[4], sp[5]],
            orientation: [sp[6], sp[7], sp[8]],
            ref_distance: sp[9].max(0.001),
            max_distance: sp[10].max(sp[9].max(0.001)),
            rolloff_factor: sp[11].max(0.0),
            cone_inner_angle: sp[12].clamp(0.0, 360.0),
            cone_outer_angle: sp[13].clamp(0.0, 360.0),
            cone_outer_gain: sp[14].clamp(0.0, 1.0),
            baked_binaural: sp[15] > 0.5,
        };
        let listener = quajs_audio_hrtf::ListenerParams {
            position: [ls[0], ls[1], ls[2]],
            forward: [ls[3], ls[4], ls[5]],
            up: [ls[6], ls[7], ls[8]],
        };
        let mut proc = proc_arc.lock().unwrap_or_else(|e| e.into_inner());
        proc.update(spatial, listener);
        1
    }));
    result.unwrap_or(0)
}

/// Process interleaved audio in-place (Unity `OnAudioFilterRead`, stereo output on channels 0 & 1).
///
/// # Safety
/// `data` must be valid for reads and writes of `sample_count` contiguous `f32` elements.
#[no_mangle]
pub unsafe extern "C" fn qua_unity_hrtf_process_interleaved(
    handle: u64,
    data: *mut f32,
    sample_count: usize,
    channels: u32,
) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if handle == 0 || data.is_null() || sample_count == 0 || channels < 2 {
            return 0;
        }
        let entry = {
            let Ok(map) = HRTF_PROCESSORS.try_lock() else {
                return 0;
            };
            map.get(&handle).cloned()
        };
        let Some(proc_arc) = entry else {
            return 0;
        };
        let Ok(mut proc) = proc_arc.try_lock() else {
            return 0;
        };
        if !proc.is_active() {
            return 1;
        }
        let samples = unsafe { std::slice::from_raw_parts_mut(data, sample_count) };
        let ch = channels as usize;
        if ch == 2 {
            proc.process_interleaved_stereo(samples);
        } else {
            for frame in samples.chunks_exact_mut(ch) {
                let [l, r] = proc.process_frame(frame[0], frame[1]);
                frame[0] = l;
                frame[1] = r;
                for extra in &mut frame[2..] {
                    *extra = 0.0;
                }
            }
        }
        1
    }));
    result.unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn qua_unity_hrtf_reset(handle: u64) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let entry = {
            let map = HRTF_PROCESSORS.lock().unwrap_or_else(|e| e.into_inner());
            map.get(&handle).cloned()
        };
        let Some(proc_arc) = entry else {
            return 0;
        };
        let mut proc = proc_arc.lock().unwrap_or_else(|e| e.into_inner());
        proc.reset();
        1
    }));
    result.unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn qua_unity_hrtf_destroy(handle: u64) -> i32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut map = HRTF_PROCESSORS.lock().unwrap_or_else(|e| e.into_inner());
        i32::from(map.remove(&handle).is_some())
    }));
    result.unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn tick(id: u64) -> i32 {
        unsafe { qua_unity_tick(id, 1.0, b"[]".as_ptr(), 2) }
    }

    #[test]
    fn isolated_realms_bytes_promises_and_shutdown() {
        let source = "globalThis.steps=0; globalThis.__quaTick=()=>{if(__quaRead('x')[2]!==255)throw Error('bytes');Promise.resolve().then(()=>steps++);}; globalThis.__quaShutdown=()=>{globalThis.__quaClosed=true};";
        let a = create(source);
        let b = create(source);
        assert_ne!(a, 0);
        assert_ne!(a, b);
        assert_eq!(tick(a), 1);
        VMS.with(|vms| {
            let map = vms.borrow();
            assert_eq!(
                map[&a]
                    .context
                    .with(|ctx| ctx.eval::<i32, _>("steps").unwrap()),
                1
            );
            assert_eq!(
                map[&b]
                    .context
                    .with(|ctx| ctx.eval::<i32, _>("steps").unwrap()),
                0
            );
        });
        assert_eq!(qua_unity_shutdown(a), 1);
        assert_eq!(qua_unity_is_closed(a), 1);
        assert_eq!(qua_unity_drop(a), 1);
        assert_eq!(qua_unity_drop(a), 0);
        assert_eq!(tick(a), 0);
        assert_eq!(tick(b), 1);
        assert_eq!(qua_unity_drop(b), 1);
    }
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

    #[test]
    fn hrtf_c_abi_renders_binaural_ild_across_threads() {
        let handle = qua_unity_hrtf_create(48_000);
        assert_ne!(handle, 0);
        let spatial = [
            1.0, 0.0, 1.0, // enabled, hrtf, inverse
            -1.0, 0.0, 0.0, // hard left
            0.0, 0.0, 1.0, // orientation
            1.0, 10_000.0, 1.0, // ref/max/rolloff
            360.0, 360.0, 0.0, // cone
            0.0, // not baked
        ];
        let listener = [0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0];
        assert_eq!(
            unsafe {
                qua_unity_hrtf_update(
                    handle,
                    spatial.as_ptr(),
                    spatial.len(),
                    listener.as_ptr(),
                    listener.len(),
                )
            },
            1
        );
        let mut stereo: Vec<f32> = (0..4096)
            .flat_map(|i| {
                let s = (std::f32::consts::TAU * 3200.0 * (i as f32 / 48_000.0)).sin() * 0.5;
                [s, s]
            })
            .collect();
        let ok = std::thread::spawn(move || {
            let res = unsafe {
                qua_unity_hrtf_process_interleaved(handle, stereo.as_mut_ptr(), stereo.len(), 2)
            };
            let el: f64 = stereo
                .as_chunks::<2>()
                .0
                .iter()
                .skip(256)
                .map(|f| f64::from(f[0]).powi(2))
                .sum();
            let er: f64 = stereo
                .as_chunks::<2>()
                .0
                .iter()
                .skip(256)
                .map(|f| f64::from(f[1]).powi(2))
                .sum();
            (res, el, er)
        })
        .join()
        .unwrap();
        assert_eq!(ok.0, 1);
        assert!(
            ok.1 > ok.2 * 2.0,
            "Unity HRTF C ABI must steer left energy: L={} R={}",
            ok.1,
            ok.2
        );
        assert_eq!(qua_unity_hrtf_reset(handle), 1);
        assert_eq!(qua_unity_hrtf_destroy(handle), 1);
        assert_eq!(qua_unity_hrtf_destroy(handle), 0);
    }
}
