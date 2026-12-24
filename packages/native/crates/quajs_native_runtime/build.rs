use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn sha256_file(path: &Path) -> String {
    let bytes = fs::read(path).unwrap_or_else(|err| panic!("failed reading {}: {err}", path.display()));
    format!("{:x}", Sha256::digest(&bytes))
}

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

fn resolve_hermes_aot_sdk_dir() -> PathBuf {
    println!("cargo:rerun-if-env-changed=QUA_HERMES_AOT_SDK_DIR");
    if let Some(dir) = env::var_os("QUA_HERMES_AOT_SDK_DIR") {
        let candidate = PathBuf::from(dir);
        if !candidate.as_os_str().is_empty() {
            return candidate;
        }
    }
    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    if let Some(repo_root) = manifest_dir.ancestors().nth(4) {
        let default_dir = repo_root.join(".local/hermes-aot");
        if default_dir.join("sdk-manifest.json").is_file() {
            return default_dir;
        }
    }
    panic!(
        "Missing Static Hermes AOT SDK. Run `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` and set QUA_HERMES_AOT_SDK_DIR."
    );
}

fn build_hermes_aot() {
    println!("cargo:rerun-if-changed=aot-hermes.json");
    println!("cargo:rerun-if-changed=src/hermes/bridge_prelude.js");
    println!("cargo:rerun-if-changed=src/hermes/selftest_unit.js");
    println!("cargo:rerun-if-changed=src/hermes/shim.cpp");

    let pin: serde_json::Value = serde_json::from_str(include_str!("aot-hermes.json")).unwrap();
    let runtime_version = pin["runtimeVersion"].as_str().unwrap();
    let hbc_version = pin["hbcVersion"].as_u64().unwrap();
    println!("cargo:rustc-env=QUA_HERMES_AOT_RUNTIME_VERSION={runtime_version}");
    println!("cargo:rustc-env=QUA_HERMES_AOT_HBC_VERSION={hbc_version}");

    let sdk_dir = resolve_hermes_aot_sdk_dir();
    let sdk_manifest_path = sdk_dir.join("sdk-manifest.json");
    println!("cargo:rerun-if-changed={}", sdk_manifest_path.display());
    let sdk_manifest: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(&sdk_manifest_path).expect("read Static Hermes sdk-manifest.json"),
    )
    .expect("parse Static Hermes sdk-manifest.json");

    assert_eq!(
        sdk_manifest["commit"], pin["commit"],
        "Static Hermes SDK commit does not match aot-hermes.json"
    );
    assert_eq!(
        sdk_manifest["sourceArchiveSha256"], pin["sourceArchiveSha256"],
        "Static Hermes SDK sourceArchiveSha256 does not match aot-hermes.json"
    );
    assert_eq!(
        sdk_manifest["runtimeVersion"], pin["runtimeVersion"],
        "Static Hermes SDK runtimeVersion does not match aot-hermes.json"
    );
    assert_eq!(
        sdk_manifest["hbcVersion"], pin["hbcVersion"],
        "Static Hermes SDK hbcVersion does not match aot-hermes.json"
    );

    let exe_suffix = if cfg!(windows) { ".exe" } else { "" };
    let hermesc = sdk_dir.join("bin").join(format!("hermesc{exe_suffix}"));
    let shermes = sdk_dir.join("bin").join(format!("shermes{exe_suffix}"));
    println!("cargo:rerun-if-changed={}", hermesc.display());
    println!("cargo:rerun-if-changed={}", shermes.display());
    assert_eq!(
        sha256_file(&hermesc),
        sdk_manifest["hermescSha256"].as_str().unwrap(),
        "Static Hermes hermesc binary SHA-256 mismatch"
    );
    assert_eq!(
        sha256_file(&shermes),
        sdk_manifest["shermesSha256"].as_str().unwrap(),
        "Static Hermes shermes binary SHA-256 mismatch"
    );

    let target = env::var("TARGET").unwrap();
    let target_entry = sdk_manifest["targets"]
        .get(&target)
        .unwrap_or_else(|| {
            panic!(
                "Static Hermes SDK at {} has no staged slice for target {target}. Run `python3 packages/native/sdk/prepare-hermes-aot.py {} --targets {target}`.",
                sdk_dir.display(),
                sdk_dir.display()
            )
        });

    for (path_key, hash_key) in [
        ("vmArchive", "vmArchiveSha256"),
        ("jsiArchive", "jsiArchiveSha256"),
        ("configHeader", "configHeaderSha256"),
    ] {
        let rel = target_entry[path_key].as_str().unwrap();
        let artifact = sdk_dir.join(rel);
        println!("cargo:rerun-if-changed={}", artifact.display());
        assert_eq!(
            sha256_file(&artifact),
            target_entry[hash_key].as_str().unwrap(),
            "Static Hermes target artifact {rel} SHA-256 mismatch"
        );
    }

    let out_dir = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let prelude_hbc = out_dir.join("qua_hermes_bridge_prelude.hbc");
    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let prelude_js = manifest_dir.join("src/hermes/bridge_prelude.js");
    let status = Command::new(&hermesc)
        .args([
            "-O",
            "-w",
            "-Xes6-block-scoping",
            "-Xasync-generators",
            "-emit-binary",
            "-out",
        ])
        .arg(&prelude_hbc)
        .arg(&prelude_js)
        .status()
        .expect("invoke hermesc on bridge_prelude.js");
    assert!(status.success(), "hermesc failed compiling bridge_prelude.js");

    let selftest_c = out_dir.join("qua_hermes_selftest_unit.c");
    let selftest_js = manifest_dir.join("src/hermes/selftest_unit.js");
    let selftest_status = Command::new(&shermes)
        .args([
            "-O",
            "-w",
            "-Xes6-block-scoping",
            "-Xasync-generators",
            "-emit-c",
            "-exported-unit=qua_hermes_selftest_unit",
            "-o",
        ])
        .arg(&selftest_c)
        .arg(&selftest_js)
        .status()
        .expect("invoke shermes on selftest_unit.js");
    assert!(selftest_status.success(), "shermes failed compiling selftest_unit.js");

    let cfg_header = sdk_dir.join(target_entry["configHeader"].as_str().unwrap());
    let cfg_include = cfg_header.parent().unwrap();
    let include_root = sdk_dir.join("include");

    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    let mut c_build = cc::Build::new();
    c_build
        .warnings(false)
        .file(&selftest_c)
        .include(cfg_include)
        .include(include_root.join("hermes-internal"))
        .include(include_root.join("public"))
        .define("NDEBUG", None)
        .define("STATIC_HERMES", None);
    if target_env == "msvc" {
        c_build.flag("/O1").flag("/wd4068").flag("/wd4200").flag("/wd4201");
    } else {
        c_build
            .flag("-O1")
            .flag("-fno-strict-aliasing")
            .flag("-fno-strict-overflow")
            .flag("-fvisibility=hidden");
        if target_os == "ios" {
            c_build.flag("-miphoneos-version-min=15.4");
        } else if target_os == "macos" {
            c_build.flag("-mmacosx-version-min=11.0");
        }
    }
    c_build.compile("qua_hermes_selftest_unit");
    let mut build = cc::Build::new();
    build
        .cpp(true)
        .file("src/hermes/shim.cpp")
        .include(cfg_include)
        .include(include_root.join("hermes-internal"))
        .include(include_root.join("public"))
        .include(include_root.join("api"))
        .include(include_root.join("jsi"))
        .define("NDEBUG", None)
        .define("STATIC_HERMES", None);

    if target_env == "msvc" {
        build
            .flag("/std:c++20")
            .flag("/EHsc")
            .flag("/O2")
            .flag("/wd4068")
            .flag("/wd4100")
            .flag("/wd4200")
            .flag("/wd4201");
    } else {
        build
            .flag("-std=c++17")
            .flag("-fexceptions")
            .flag("-frtti")
            .flag("-O2")
            .flag("-Wno-unused-parameter")
            .flag("-fno-strict-aliasing")
            .flag("-fno-strict-overflow")
            .flag("-fvisibility=hidden");
        if target_os == "ios" {
            build.flag("-miphoneos-version-min=15.4");
        } else if target_os == "macos" {
            build.flag("-mmacosx-version-min=11.0");
        }
    }
    build.compile("qua_hermes_aot_shim");

    let lib_dir = sdk_dir.join("lib").join(&target);
    println!("cargo:rustc-link-search=native={}", lib_dir.display());
    println!("cargo:rustc-link-lib=static=hermesvmlean_a");
    println!("cargo:rustc-link-lib=static=jsi");

    match target_os.as_str() {
        "macos" | "ios" => {
            println!("cargo:rustc-link-lib=c++");
            println!("cargo:rustc-link-lib=framework=CoreFoundation");
            println!("cargo:rustc-link-lib=framework=Foundation");
        }
        "linux" => {
            println!("cargo:rustc-link-lib=stdc++");
            println!("cargo:rustc-link-lib=m");
            println!("cargo:rustc-link-lib=dl");
            println!("cargo:rustc-link-lib=pthread");
        }
        "android" => {
            println!("cargo:rustc-link-lib=c++_shared");
            println!("cargo:rustc-link-lib=log");
            println!("cargo:rustc-link-lib=dl");
            println!("cargo:rustc-link-lib=m");
        }
        _ => {}
    }
}

fn main() {
    let platform = env::var("CARGO_CFG_TARGET_OS").unwrap();
    if matches!(platform.as_str(), "android" | "ios")
        && env::var_os("CARGO_FEATURE_JAVASCRIPTCORE").is_some()
    {
        link_mobile_jsc(&platform);
    }
    if env::var_os("CARGO_FEATURE_HERMES_AOT").is_some() {
        build_hermes_aot();
    }
    println!("cargo:rerun-if-env-changed=BUN_WEBKIT_VERSION");
    // Keep host metadata aligned with the exact otter-jsc-sys distribution,
    // including a deliberately overridden build supplied by a release builder.
    let version = std::env::var("BUN_WEBKIT_VERSION")
        .unwrap_or_else(|_| "aaf3f80b1cc701b412f8abfb7c7f413644a229ff".into());
    println!("cargo:rustc-env=QUA_JSC_WINDOWS_BUILD={version}");
}
