use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn link_mobile_jsc(platform: &str) {
    println!("cargo:rerun-if-changed=mobile-jsc.json");
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("mobile-jsc.json")).unwrap();
    let distribution = &manifest[platform];
    println!(
        "cargo:rustc-env=QUA_MOBILE_JSC_VERSION={}",
        distribution["runtimeVersion"].as_str().unwrap()
    );
    if platform == "android" {
        assert_eq!(
            env::var("CARGO_CFG_TARGET_ARCH").as_deref(),
            Ok("aarch64"),
            "Android JSC is qualified for arm64-v8a only"
        );
        println!("cargo:rerun-if-env-changed=QUA_ANDROID_JSC_LIB_DIR");
        let directory = PathBuf::from(env::var_os("QUA_ANDROID_JSC_LIB_DIR").expect(
            "Run packages/native/sdk/prepare-android-jsc.py and set QUA_ANDROID_JSC_LIB_DIR",
        ));
        let library = directory.join("libjsc.so");
        println!("cargo:rerun-if-changed={}", library.display());
        let digest = Sha256::digest(fs::read(library).expect("read Android arm64-v8a libjsc.so"));
        assert_eq!(
            format!("{digest:x}"),
            distribution["librarySha256"].as_str().unwrap(),
            "Unexpected Android JavaScriptCore binary"
        );
        println!("cargo:rustc-link-search=native={}", directory.display());
    }
}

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
    assert!(status.success(), "hermesc failed compiling {}", source.display());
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
    let platform = env::var("CARGO_CFG_TARGET_OS").unwrap();
    if matches!(platform.as_str(), "android" | "ios")
        && env::var_os("CARGO_FEATURE_JAVASCRIPTCORE").is_some()
    {
        link_mobile_jsc(&platform);
    }
    if env::var_os("CARGO_FEATURE_HERMES_AOT").is_some() {
        build_hermes_shim();
    }
    println!("cargo:rerun-if-env-changed=BUN_WEBKIT_VERSION");
    // Keep host metadata aligned with the exact otter-jsc-sys distribution,
    // including a deliberately overridden build supplied by a release builder.
    let version = std::env::var("BUN_WEBKIT_VERSION")
        .unwrap_or_else(|_| "aaf3f80b1cc701b412f8abfb7c7f413644a229ff".into());
    println!("cargo:rustc-env=QUA_JSC_WINDOWS_BUILD={version}");
}
