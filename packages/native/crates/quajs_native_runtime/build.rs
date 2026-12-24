use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

fn compile_bytecode(hermesc: &Path, source: &Path, output: &Path, extra_args: &[&str]) {
    let status = Command::new(hermesc)
        .args(["-O", "-w", "-Xes6-block-scoping", "-Xasync-generators"])
        .args(extra_args)
        .args(["-emit-binary", "-out"])
        .arg(output)
        // Bytecode records this path as given, so a relative one keeps local paths out.
        .arg(source.file_name().unwrap())
        .current_dir(source.parent().unwrap())
        .status()
        .unwrap_or_else(|err| panic!("failed running {}: {err}", hermesc.display()));
    assert!(
        status.success(),
        "hermesc failed compiling {}",
        source.display()
    );
}

/// `quajs_hermes` has verified the SDK, links the VM and passes on what this shim needs.
fn build_hermes_shim() {
    for file in ["bridge_prelude.js", "interrupt_probe.js", "shim.cpp"] {
        println!("cargo:rerun-if-changed=src/hermes/{file}");
    }
    let hermesc = PathBuf::from(
        env::var_os("DEP_HERMES_HERMESC").expect("The Hermes AOT SDK has no hermesc compiler"),
    );
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let source_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("src/hermes");
    compile_bytecode(
        &hermesc,
        &source_dir.join("bridge_prelude.js"),
        &out_dir.join("qua_hermes_bridge_prelude.hbc"),
        &[],
    );
    // The probe exists to reach a break check, so it needs them compiled in.
    compile_bytecode(
        &hermesc,
        &source_dir.join("interrupt_probe.js"),
        &out_dir.join("qua_hermes_interrupt_probe.hbc"),
        &["-emit-async-break-check"],
    );

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .file("src/hermes/shim.cpp")
        .includes(env::var("DEP_HERMES_INCLUDES").unwrap().split('\x1F'))
        .define("NDEBUG", None)
        .define("STATIC_HERMES", None);
    for flag in env::var("DEP_HERMES_FLAGS").unwrap().split('\x1F') {
        build.flag(flag);
    }
    build.compile("qua_hermes_aot_shim");
}

fn main() {
    if env::var_os("CARGO_FEATURE_HERMES_AOT").is_some() {
        build_hermes_shim();
    }
}
