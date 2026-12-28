use rquickjs::function::Rest;
use rquickjs::{qjs, Context, Ctx, Exception, Function, IntoJs, Runtime, TypedArray, Value};

use crate::{call_host, Argument, HostFunction, Reply};

/// Main threads of game engines have at least 8 MiB on the supported desktop systems.
const STACK_LIMIT: usize = 4 * 1024 * 1024;
const HERMES_MAGIC: [u8; 8] = 0x1F19_03C1_03BC_1FC6_u64.to_le_bytes();

pub struct Engine {
    context: Context,
}

impl Engine {
    pub fn start(
        program: &[u8],
        functions: Vec<(&'static str, HostFunction)>,
        heap_limit: usize,
    ) -> Result<Self, String> {
        if program.starts_with(&HERMES_MAGIC) {
            return Err("This library runs JavaScript source, but the game contains Hermes bytecode. Build both with the same jsEngine.".into());
        }
        let runtime = Runtime::new().map_err(|error| error.to_string())?;
        runtime.set_memory_limit(heap_limit);
        runtime.set_max_stack_size(STACK_LIMIT);
        let context = Context::full(&runtime).map_err(|error| error.to_string())?;
        run(&context, |ctx| {
            for (name, function) in functions {
                ctx.globals().set(name, host_function(ctx, function)?)?;
            }
            ctx.eval::<(), _>(program)
        })?;
        Ok(Self { context })
    }

    pub fn tick(&mut self, now: f64, events: &str) -> Result<(), String> {
        run(&self.context, |ctx| {
            let tick: Function = ctx.globals().get("__quaTick")?;
            tick.call::<_, ()>((now, events))
        })
    }

    /// Returns false once no job is waiting.
    pub fn run_job(&mut self) -> Result<bool, String> {
        // Ctx::drain_jobs would let a self-scheduling promise block the game thread.
        run(&self.context, |_| {
            let mut job_context = std::ptr::null_mut();
            // SAFETY: Context owns this VM's only realm and holds the runtime lock
            // during with(). QuickJS borrows the context and writes the out pointer.
            let status = unsafe {
                qjs::JS_ExecutePendingJob(self.context.get_runtime_ptr(), &mut job_context)
            };
            match status {
                0 => Ok(false),
                1 => Ok(true),
                _ => Err(rquickjs::Error::Exception),
            }
        })
    }

    pub fn request_shutdown(&mut self) -> Result<(), String> {
        run(&self.context, |ctx| {
            match ctx.globals().get::<_, Option<Function>>("__quaShutdown")? {
                Some(shutdown) => shutdown.call::<_, Value>(()).map(|_| ()),
                None => Ok(()),
            }
        })
    }

    pub fn is_closed(&self) -> bool {
        self.context
            .with(|ctx| ctx.globals().get("__quaClosed").unwrap_or(false))
    }

    pub fn inspect(&self) -> Option<String> {
        self.context.with(|ctx| {
            let inspect: Function = ctx.globals().get("__quaInspect").ok()?;
            let state: Value = inspect.call(()).ok()?;
            ctx.json_stringify(state).ok()??.to_string().ok()
        })
    }
}

fn run<T>(
    context: &Context,
    body: impl for<'js> FnOnce(&Ctx<'js>) -> rquickjs::Result<T>,
) -> Result<T, String> {
    context.with(|ctx| body(&ctx).map_err(|error| exception(&ctx, error)))
}

fn host_function<'js>(ctx: &Ctx<'js>, function: HostFunction) -> rquickjs::Result<Function<'js>> {
    fn typed<F>(function: F) -> F
    where
        F: for<'js> Fn(Ctx<'js>, Rest<Value<'js>>) -> rquickjs::Result<Value<'js>>,
    {
        function
    }
    Function::new(
        ctx.clone(),
        typed(move |ctx, arguments| call(&ctx, &function, &arguments.0)),
    )
}

fn call<'js>(
    ctx: &Ctx<'js>,
    function: &HostFunction,
    values: &[Value<'js>],
) -> rquickjs::Result<Value<'js>> {
    enum Owned<'js> {
        Text(String),
        Bytes(TypedArray<'js, u8>),
    }
    let owned = values
        .iter()
        .map(|value| match value.as_string() {
            Some(text) => text.to_string().map(Owned::Text),
            None => TypedArray::from_value(value.clone()).map(Owned::Bytes),
        })
        .collect::<rquickjs::Result<Vec<_>>>()?;
    let arguments: Vec<Argument> = owned
        .iter()
        .map(|value| match value {
            Owned::Text(text) => Argument::Text(text),
            // SAFETY: all JS conversions are finished. These views live only for the
            // synchronous host call, which cannot re-enter this VM or retain a slice.
            Owned::Bytes(bytes) => Argument::Bytes(unsafe { bytes.as_bytes() }.unwrap_or_default()),
        })
        .collect();
    match call_host(function, &arguments) {
        Ok(Reply::Text(text)) => text.into_js(ctx),
        Ok(Reply::Bytes(bytes)) => TypedArray::<u8>::new(ctx.clone(), bytes)?.into_js(ctx),
        Ok(Reply::Flag(flag)) => flag.into_js(ctx),
        Err(message) => Err(Exception::throw_message(ctx, &message)),
    }
}

fn exception(ctx: &Ctx<'_>, error: rquickjs::Error) -> String {
    if !error.is_exception() {
        return error.to_string();
    }
    let value = ctx.catch();
    let Some(object) = value.as_object() else {
        return format!("JavaScript exception: {value:?}");
    };
    let message = object.get::<_, String>("message").unwrap_or_default();
    let stack = object.get::<_, String>("stack").unwrap_or_default();
    format!("{message}\n{stack}")
}
