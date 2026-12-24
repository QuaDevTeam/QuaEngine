//! The JavaScript VM behind the Godot and Unity hosts.
//!
//! A game engine calls it from its main thread, so each tick runs promise jobs only for a few
//! milliseconds and leaves the rest for the next frame.

#[cfg(feature = "hermes")]
#[path = "hermes.rs"]
mod engine;
#[cfg(all(feature = "quickjs", not(feature = "hermes")))]
#[path = "quickjs.rs"]
mod engine;
#[cfg(not(any(feature = "hermes", feature = "quickjs")))]
compile_error!("Enable the `quickjs` or the `hermes` feature of quajs_scene_vm.");

use std::time::{Duration, Instant};

const HEAP_LIMIT: usize = 1024 * 1024 * 1024;
const JOB_BUDGET: Duration = Duration::from_millis(4);
const MAX_JOBS_PER_TICK: usize = 4096;

/// An argument that JavaScript passed to the host.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Argument<'a> {
    Text(&'a str),
    Bytes(&'a [u8]),
}

/// What a host function returns to JavaScript.
#[derive(Clone, Debug, PartialEq)]
pub enum Reply {
    Text(String),
    /// Becomes a `Uint8Array`.
    Bytes(Vec<u8>),
    Flag(bool),
}

pub struct Arguments<'a>(&'a [Argument<'a>]);

impl<'a> Arguments<'a> {
    pub fn text(&self, index: usize) -> Result<&'a str, String> {
        match self.0.get(index) {
            Some(Argument::Text(text)) => Ok(text),
            _ => Err(format!("Argument {} must be a string", index + 1)),
        }
    }

    pub fn bytes(&self, index: usize) -> Result<&'a [u8], String> {
        match self.0.get(index) {
            Some(Argument::Bytes(bytes)) => Ok(bytes),
            _ => Err(format!("Argument {} must be a Uint8Array", index + 1)),
        }
    }
}

/// Runs on the thread of the VM and must not call back into it. An error or a panic becomes a
/// JavaScript exception.
pub type HostFunction = Box<dyn Fn(Arguments) -> Result<Reply, String>>;

/// One JavaScript realm. It stays on the thread that created it.
pub struct SceneVm {
    engine: engine::Engine,
    error: Option<String>,
}

impl SceneVm {
    /// Installs the host functions as globals and runs the program.
    pub fn start(
        program: &[u8],
        host: impl IntoIterator<Item = (&'static str, HostFunction)>,
    ) -> Result<Self, String> {
        Self::start_with_heap_limit(program, host, HEAP_LIMIT)
    }

    fn start_with_heap_limit(
        program: &[u8],
        host: impl IntoIterator<Item = (&'static str, HostFunction)>,
        heap_limit: usize,
    ) -> Result<Self, String> {
        let mut functions: Vec<(&'static str, HostFunction)> = vec![
            (
                "__quaDecodeUtf8",
                Box::new(|args| {
                    Ok(Reply::Text(
                        String::from_utf8_lossy(args.bytes(0)?).into_owned(),
                    ))
                }),
            ),
            (
                "__quaEncodeUtf8",
                Box::new(|args| Ok(Reply::Bytes(args.text(0)?.as_bytes().to_vec()))),
            ),
        ];
        functions.extend(host);
        Ok(Self {
            engine: engine::Engine::start(program, functions, heap_limit)?,
            error: None,
        })
    }

    /// Runs one frame. After an error every later call returns the same error.
    pub fn tick(&mut self, now: f64, events: &str) -> Result<(), String> {
        self.guarded(|engine| {
            engine.tick(now, events)?;
            // Yield between jobs so skip/bootstrap chains cannot monopolize a frame.
            // Individual synchronous jobs still run to completion; never interrupt JS
            // halfway through a store transaction or a native resource operation.
            let deadline = Instant::now() + JOB_BUDGET;
            for _ in 0..MAX_JOBS_PER_TICK {
                if !engine.run_job()? || Instant::now() >= deadline {
                    break;
                }
            }
            Ok(())
        })
    }

    /// Asks the game to close. Keep ticking until `is_closed`.
    pub fn request_shutdown(&mut self) -> Result<(), String> {
        self.guarded(engine::Engine::request_shutdown)
    }

    pub fn is_closed(&self) -> bool {
        self.engine.is_closed()
    }

    /// The debug state of the game as JSON, or `{}` in release builds.
    pub fn inspect(&self) -> String {
        self.engine.inspect().unwrap_or_else(|| "{}".into())
    }

    fn guarded(
        &mut self,
        body: impl FnOnce(&mut engine::Engine) -> Result<(), String>,
    ) -> Result<(), String> {
        if let Some(error) = &self.error {
            return Err(error.clone());
        }
        body(&mut self.engine).inspect_err(|error| self.error = Some(error.clone()))
    }
}

/// Runs a host function without letting a panic reach the C or C++ code of the VM.
fn call_host(function: &HostFunction, arguments: &[Argument]) -> Result<Reply, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        function(Arguments(arguments))
    }))
    .unwrap_or_else(|_| Err("The host function panicked".into()))
}

#[cfg(test)]
mod tests;
