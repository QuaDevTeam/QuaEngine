//! The pinned Hermes VM, shared by the Native app and the script hosts of game engines.
//!
//! This crate links Hermes and offers a few helpers. Dependents bring their own C++ shim,
//! include `qua_hermes.h` and compile it with `DEP_HERMES_FLAGS` and `DEP_HERMES_INCLUDES`.
//!
//! Hermes trusts bytecode: a crafted `.hbc` can corrupt memory, so callers must know where
//! theirs came from.

use std::os::raw::c_char;

/// The pinned Hermes commit, source hash and bytecode version.
pub const PIN_JSON: &str = include_str!("../aot-hermes.json");
pub const RUNTIME_VERSION: &str = env!("QUA_HERMES_AOT_RUNTIME_VERSION");

/// Text returned from C++. `into_string` releases it.
#[repr(C)]
#[derive(Default)]
pub struct QuaHermesStringOut {
    data: *mut c_char,
    len: usize,
}

impl QuaHermesStringOut {
    pub fn into_string(self) -> String {
        if self.data.is_null() {
            return String::new();
        }
        let bytes = unsafe { std::slice::from_raw_parts(self.data.cast::<u8>(), self.len) };
        let text = String::from_utf8_lossy(bytes).into_owned();
        unsafe { qua_hermes_string_free(self) };
        text
    }

    pub fn into_string_or(self, fallback: &str) -> String {
        Some(self.into_string())
            .filter(|text| !text.is_empty())
            .unwrap_or_else(|| fallback.to_string())
    }
}

extern "C" {
    fn qua_hermes_string_free(out: QuaHermesStringOut);
    fn qua_hermes_is_bytecode(
        bytes: *const u8,
        len: usize,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_bytecode_version() -> u32;
}

pub fn bytecode_version() -> u32 {
    unsafe { qua_hermes_bytecode_version() }
}

/// Checks the header and version only.
pub fn is_bytecode(bytes: &[u8]) -> Result<(), String> {
    let mut err = QuaHermesStringOut::default();
    if unsafe { qua_hermes_is_bytecode(bytes.as_ptr(), bytes.len(), &mut err) } {
        Ok(())
    } else {
        Err(err.into_string_or("Invalid Hermes bytecode"))
    }
}
