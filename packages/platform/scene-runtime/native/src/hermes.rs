use std::ffi::c_void;
use std::os::raw::c_char;
use std::ptr::NonNull;

use quajs_hermes::QuaHermesStringOut;

use crate::{call_host, Argument, HostFunction, Reply};

#[repr(C)]
struct QuaScene {
    _private: [u8; 0],
}

#[repr(C)]
struct QuaSceneArgument {
    data: *const u8,
    len: usize,
    is_bytes: bool,
}

/// `kind` matches `QuaSceneReplyKind` in hermes.cpp.
#[repr(C)]
struct QuaSceneReply {
    data: *mut c_char,
    len: usize,
    kind: u8,
}

type HostCallback =
    unsafe extern "C" fn(*mut c_void, usize, *const QuaSceneArgument, usize, *mut QuaSceneReply);

extern "C" {
    fn qua_scene_new(
        max_heap_bytes: u64,
        host: HostCallback,
        user_data: *mut c_void,
        free_rust_buf: unsafe extern "C" fn(*mut c_char, usize),
        err_out: *mut QuaHermesStringOut,
    ) -> *mut QuaScene;
    fn qua_scene_free(scene: *mut QuaScene);
    fn qua_scene_add_function(
        scene: *mut QuaScene,
        name: *const u8,
        name_len: usize,
        function: usize,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_scene_run_program(
        scene: *mut QuaScene,
        bytes: *const u8,
        len: usize,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_scene_tick(
        scene: *mut QuaScene,
        now: f64,
        events: *const u8,
        events_len: usize,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_scene_run_job(
        scene: *mut QuaScene,
        waiting: *mut bool,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_scene_request_shutdown(scene: *mut QuaScene, err_out: *mut QuaHermesStringOut) -> bool;
    fn qua_scene_is_closed(scene: *mut QuaScene) -> bool;
    fn qua_scene_inspect(scene: *mut QuaScene, out: *mut QuaHermesStringOut);
}

/// Hermes holds a pointer to this list until the scene is freed.
struct HostFunctions(Vec<HostFunction>);

pub struct Engine {
    scene: NonNull<QuaScene>,
    _functions: Box<HostFunctions>,
}

impl Engine {
    pub fn start(
        program: &[u8],
        functions: Vec<(&'static str, HostFunction)>,
        heap_limit: usize,
    ) -> Result<Self, String> {
        let (names, functions): (Vec<_>, Vec<_>) = functions.into_iter().unzip();
        let functions = Box::new(HostFunctions(functions));
        let user_data = (&*functions as *const HostFunctions).cast_mut().cast();
        let mut error = QuaHermesStringOut::default();
        let scene =
            unsafe { qua_scene_new(heap_limit as u64, host, user_data, free_buffer, &mut error) };
        let Some(scene) = NonNull::new(scene) else {
            return Err(error.into_string_or("Hermes could not start"));
        };
        let engine = Self {
            scene,
            _functions: functions,
        };
        for (index, name) in names.iter().enumerate() {
            engine.check(|scene, error| unsafe {
                qua_scene_add_function(scene, name.as_ptr(), name.len(), index, error)
            })?;
        }
        engine.check(|scene, error| unsafe {
            qua_scene_run_program(scene, program.as_ptr(), program.len(), error)
        })?;
        Ok(engine)
    }

    pub fn tick(&mut self, now: f64, events: &str) -> Result<(), String> {
        self.check(|scene, error| unsafe {
            qua_scene_tick(scene, now, events.as_ptr(), events.len(), error)
        })
    }

    /// Returns false once no job is waiting.
    pub fn run_job(&mut self) -> Result<bool, String> {
        let mut waiting = false;
        self.check(|scene, error| unsafe { qua_scene_run_job(scene, &mut waiting, error) })?;
        Ok(waiting)
    }

    pub fn request_shutdown(&mut self) -> Result<(), String> {
        self.check(|scene, error| unsafe { qua_scene_request_shutdown(scene, error) })
    }

    pub fn is_closed(&self) -> bool {
        unsafe { qua_scene_is_closed(self.scene.as_ptr()) }
    }

    pub fn inspect(&self) -> Option<String> {
        let mut state = QuaHermesStringOut::default();
        unsafe { qua_scene_inspect(self.scene.as_ptr(), &mut state) };
        Some(state.into_string()).filter(|state| !state.is_empty())
    }

    fn check(
        &self,
        body: impl FnOnce(*mut QuaScene, *mut QuaHermesStringOut) -> bool,
    ) -> Result<(), String> {
        let mut error = QuaHermesStringOut::default();
        if body(self.scene.as_ptr(), &mut error) {
            Ok(())
        } else {
            Err(error.into_string_or("Unknown JavaScript error"))
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { qua_scene_free(self.scene.as_ptr()) }
    }
}

unsafe extern "C" fn host(
    user_data: *mut c_void,
    function: usize,
    arguments: *const QuaSceneArgument,
    count: usize,
    reply: *mut QuaSceneReply,
) {
    let HostFunctions(functions) = &*user_data.cast();
    let texts_and_bytes: Vec<Argument> = slice(arguments, count)
        .iter()
        .map(|argument| {
            let bytes = slice(argument.data, argument.len);
            if argument.is_bytes {
                Argument::Bytes(bytes)
            } else {
                // Hermes writes valid UTF-8 and replaces lone surrogates.
                Argument::Text(std::str::from_utf8_unchecked(bytes))
            }
        })
        .collect();
    let (kind, data) = match call_host(&functions[function], &texts_and_bytes) {
        Ok(Reply::Text(text)) => (0, text.into_bytes()),
        Ok(Reply::Bytes(bytes)) => (1, bytes),
        Ok(Reply::Flag(flag)) => (2 + u8::from(flag), Vec::new()),
        Err(message) => (4, message.into_bytes()),
    };
    let len = data.len();
    *reply = QuaSceneReply {
        data: match len {
            0 => std::ptr::null_mut(),
            _ => Box::into_raw(data.into_boxed_slice()).cast(),
        },
        len,
        kind,
    };
}

/// An empty JavaScript value may have no backing address.
unsafe fn slice<'a, T>(data: *const T, len: usize) -> &'a [T] {
    if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(data, len)
    }
}

unsafe extern "C" fn free_buffer(data: *mut c_char, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
        data.cast::<u8>(),
        len,
    )));
}
