//! Links the pinned Hermes VM and tells dependent crates how to compile against it.
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn assert_sha256(path: &Path, expected: &serde_json::Value) {
    println!("cargo:rerun-if-changed={}", path.display());
    let bytes = fs::read(path).unwrap_or_else(|err| panic!("read {}: {err}", path.display()));
    assert_eq!(
        Some(format!("{:x}", Sha256::digest(bytes)).as_str()),
        expected.as_str(),
        "{} does not match the Hermes SDK manifest",
        path.display()
    );
}

/// `QUA_HERMES_AOT_SDK_DIR`, the copy shipped with a generated project, or the checkout's SDK.
fn sdk_dir() -> PathBuf {
    println!("cargo:rerun-if-env-changed=QUA_HERMES_AOT_SDK_DIR");
    let explicit = env::var_os("QUA_HERMES_AOT_SDK_DIR").filter(|dir| !dir.is_empty());
    if let Some(dir) = explicit {
        return PathBuf::from(dir);
    }
    let crate_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let checkout = crate_dir.ancestors().nth(4).unwrap_or(&crate_dir);
    [crate_dir.join("sdk"), checkout.join(".local/hermes-aot")]
        .into_iter()
        .find(|dir| dir.join("sdk-manifest.json").is_file())
        .unwrap_or_else(|| {
            panic!(
                "Missing Hermes AOT SDK. Run `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` and set QUA_HERMES_AOT_SDK_DIR."
            )
        })
}

fn main() {
    for file in ["aot-hermes.json", "include/qua_hermes.h", "src/hermes.cpp"] {
        println!("cargo:rerun-if-changed={file}");
    }
    let pin: serde_json::Value = serde_json::from_str(include_str!("aot-hermes.json")).unwrap();
    println!(
        "cargo:rustc-env=QUA_HERMES_AOT_RUNTIME_VERSION={}",
        pin["runtimeVersion"].as_str().unwrap()
    );

    let sdk = sdk_dir();
    let manifest_path = sdk.join("sdk-manifest.json");
    println!("cargo:rerun-if-changed={}", manifest_path.display());
    let manifest: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(&manifest_path).expect("read Hermes sdk-manifest.json"),
    )
    .expect("parse Hermes sdk-manifest.json");
    for key in [
        "commit",
        "sourceArchiveSha256",
        "runtimeVersion",
        "hbcVersion",
    ] {
        assert_eq!(
            manifest[key], pin[key],
            "Hermes SDK {key} does not match aot-hermes.json"
        );
    }

    let target = env::var("TARGET").unwrap();
    let slice = manifest["targets"].get(&target).unwrap_or_else(|| {
        panic!(
            "Hermes SDK at {0} has no staged slice for target {target}. Run `python3 packages/native/sdk/prepare-hermes-aot.py {0} --targets {target}`.",
            sdk.display()
        )
    });
    for file in ["vmArchive", "jsiArchive", "configHeader"] {
        assert_sha256(
            &sdk.join(slice[file].as_str().unwrap()),
            &slice[format!("{file}Sha256")],
        );
    }

    // Copies in generated projects hold no compiler, since their bytecode is already built.
    let hermesc = sdk
        .join("bin")
        .join(format!("hermesc{}", env::consts::EXE_SUFFIX));
    if hermesc.is_file() {
        assert_sha256(&hermesc, &manifest["hermescSha256"]);
        println!("cargo:hermesc={}", hermesc.display());
    }

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let msvc = env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let flags: Vec<String> = if msvc {
        [
            "/std:c++20",
            "/EHsc",
            "/O2",
            "/wd4068",
            "/wd4100",
            "/wd4200",
            "/wd4201",
        ]
        .map(String::from)
        .into()
    } else {
        let mut flags: Vec<String> = [
            "-std=c++17",
            "-fexceptions",
            "-frtti",
            "-O2",
            "-Wno-unused-parameter",
            "-fno-strict-aliasing",
            "-fno-strict-overflow",
            "-fvisibility=hidden",
        ]
        .map(String::from)
        .into();
        match target_os.as_str() {
            "ios" => flags.push("-miphoneos-version-min=15.4".into()),
            "macos" => flags.push("-mmacosx-version-min=11.0".into()),
            _ => {}
        }
        flags
    };
    let include = sdk.join("include");
    let includes = [
        sdk.join(slice["configHeader"].as_str().unwrap())
            .parent()
            .unwrap()
            .to_path_buf(),
        include.join("hermes-internal"),
        include.join("public"),
        include.join("api"),
        include.join("jsi"),
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("include"),
    ];

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .file("src/hermes.cpp")
        .includes(&includes)
        .define("NDEBUG", None)
        .define("STATIC_HERMES", None);
    for flag in &flags {
        build.flag(flag);
    }
    build.compile("qua_hermes");
    // Dependents split these on the unit separator.
    println!("cargo:flags={}", flags.join("\x1F"));
    println!(
        "cargo:includes={}",
        includes.map(|path| path.display().to_string()).join("\x1F")
    );

    println!(
        "cargo:rustc-link-search=native={}",
        sdk.join("lib").join(&target).display()
    );
    println!("cargo:rustc-link-lib=static=hermesvmlean_a");
    println!("cargo:rustc-link-lib=static=jsi");
    let libraries: &[&str] = match target_os.as_str() {
        "macos" | "ios" => &["c++", "framework=CoreFoundation", "framework=Foundation"],
        "linux" => &["stdc++", "m", "dl", "pthread"],
        "android" => &["c++_shared", "log", "dl", "m"],
        "windows" => &["winmm"],
        _ => &[],
    };
    for library in libraries {
        println!("cargo:rustc-link-lib={library}");
    }
}
