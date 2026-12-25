//! The ways to run one effect on one voice. Every engine gets the same samples and has to
//! return the same samples.

use custom_effect_modules::{Effect, BLOCK};
use std::error::Error;

pub const RATE: u32 = 48_000;
pub type Block = [f32; BLOCK];
pub type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

pub trait Voice: Send {
    fn process(&mut self, block: &mut Block) -> Result<()>;
}

pub struct Native<E>(E);

impl<E: Effect> Native<E> {
    pub fn new() -> Self {
        Self(E::new(RATE as f32, 1))
    }
}

impl<E: Effect + Send> Voice for Native<E> {
    fn process(&mut self, block: &mut Block) -> Result<()> {
        self.0.process(block, BLOCK);
        Ok(())
    }
}

fn to_bytes(block: &Block) -> [u8; BLOCK * 4] {
    let mut bytes = [0; BLOCK * 4];
    for (bytes, sample) in bytes.chunks_exact_mut(4).zip(block) {
        bytes.copy_from_slice(&sample.to_le_bytes());
    }
    bytes
}

fn from_bytes(bytes: &[u8; BLOCK * 4], block: &mut Block) {
    for (sample, bytes) in block.iter_mut().zip(bytes.chunks_exact(4)) {
        *sample = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    }
}

/// The interpreter `wasmi`. Fuel stops a module that never returns.
pub struct Wasmi {
    store: wasmi::Store<()>,
    memory: wasmi::Memory,
    address: usize,
    process: wasmi::TypedFunc<u32, ()>,
}

/// More than any sample effect needs for one block.
const FUEL: u64 = 50_000_000;

impl Wasmi {
    pub fn voices(code: &[u8], count: usize) -> Result<Vec<Box<dyn Voice>>> {
        let mut config = wasmi::Config::default();
        config.consume_fuel(true);
        config.compilation_mode(wasmi::CompilationMode::Eager);
        let engine = wasmi::Engine::new(&config);
        let module = wasmi::Module::new(&engine, code)?;
        (0..count)
            .map(|_| {
                let mut store = wasmi::Store::new(&engine, ());
                store.set_fuel(FUEL)?;
                let instance =
                    wasmi::Linker::new(&engine).instantiate_and_start(&mut store, &module)?;
                let memory = instance
                    .get_memory(&store, "memory")
                    .ok_or("the module exports no memory")?;
                let init = instance.get_typed_func::<(u32, u32), u32>(&store, "init")?;
                let process = instance.get_typed_func(&store, "process")?;
                let address = init.call(&mut store, (RATE, 1))? as usize;
                Ok(Box::new(Self {
                    store,
                    memory,
                    address,
                    process,
                }) as Box<dyn Voice>)
            })
            .collect()
    }
}

impl Voice for Wasmi {
    fn process(&mut self, block: &mut Block) -> Result<()> {
        let mut bytes = to_bytes(block);
        self.store.set_fuel(FUEL)?;
        self.memory.write(&mut self.store, self.address, &bytes)?;
        self.process.call(&mut self.store, BLOCK as u32)?;
        self.memory.read(&self.store, self.address, &mut bytes)?;
        from_bytes(&bytes, block);
        Ok(())
    }
}

/// Machine code, which Wasmtime makes from the module on the device. An epoch stops a module
/// that never returns.
#[cfg(feature = "jit")]
pub struct Wasmtime {
    store: wasmtime::Store<()>,
    memory: wasmtime::Memory,
    address: usize,
    process: wasmtime::TypedFunc<u32, ()>,
}

#[cfg(feature = "jit")]
impl Wasmtime {
    pub fn voices(code: &[u8], count: usize) -> Result<Vec<Box<dyn Voice>>> {
        let mut config = wasmtime::Config::new();
        config.epoch_interruption(true);
        let engine = wasmtime::Engine::new(&config)?;
        let module = wasmtime::Module::new(&engine, code)?;
        (0..count)
            .map(|_| {
                let mut store = wasmtime::Store::new(&engine, ());
                store.set_epoch_deadline(1);
                let instance = wasmtime::Instance::new(&mut store, &module, &[])?;
                let memory = instance
                    .get_memory(&mut store, "memory")
                    .ok_or("the module exports no memory")?;
                let init = instance.get_typed_func::<(u32, u32), u32>(&mut store, "init")?;
                let process = instance.get_typed_func(&mut store, "process")?;
                let address = init.call(&mut store, (RATE, 1))? as usize;
                Ok(Box::new(Self {
                    store,
                    memory,
                    address,
                    process,
                }) as Box<dyn Voice>)
            })
            .collect()
    }
}

#[cfg(feature = "jit")]
impl Voice for Wasmtime {
    fn process(&mut self, block: &mut Block) -> Result<()> {
        let mut bytes = to_bytes(block);
        self.memory.write(&mut self.store, self.address, &bytes)?;
        self.process.call(&mut self.store, BLOCK as u32)?;
        self.memory.read(&self.store, self.address, &mut bytes)?;
        from_bytes(&bytes, block);
        Ok(())
    }
}
