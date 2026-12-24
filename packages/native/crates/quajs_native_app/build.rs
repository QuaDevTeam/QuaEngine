fn embed_windows_icon() {
    use std::{env, fs, path::PathBuf, process::Command};
    println!("cargo:rerun-if-env-changed=QUA_NATIVE_WINDOWS_ICON");
    let Some(icon) = env::var_os("QUA_NATIVE_WINDOWS_ICON") else {
        return;
    };
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let icon = PathBuf::from(icon);
    println!("cargo:rerun-if-changed={}", icon.display());
    // Use fixed filenames so project paths never enter the RC source.
    fs::copy(icon, out.join("game.ico")).unwrap();
    fs::write(out.join("game.rc"), "1 ICON \"game.ico\"\n").unwrap();
    let msvc = env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let mut compiler = if msvc {
        cc::windows_registry::find(&env::var("TARGET").unwrap(), "rc.exe")
            .unwrap_or_else(|| Command::new("rc.exe"))
    } else {
        Command::new(env::var_os("WINDRES").unwrap_or_else(|| "windres".into()))
    };
    let resource = if msvc {
        compiler.args(["/nologo", "/fo", "game.res", "game.rc"]);
        "game.res"
    } else {
        compiler.args(["game.rc", "-O", "coff", "-o", "game.o"]);
        "game.o"
    };
    let status = compiler
        .current_dir(&out)
        .status()
        .expect("Windows resource compiler");
    assert!(status.success(), "Failed to compile application icon");
    println!(
        "cargo:rustc-link-arg-bin=quajs_native_app={}",
        out.join(resource).display()
    );
}

fn main() {
    println!("cargo:rustc-check-cfg=cfg(qua_linked_aot_app)");
    if std::env::var_os("CARGO_FEATURE_HERMES_AOT").is_some() {
        println!("cargo:rerun-if-env-changed=QUA_NATIVE_AOT_LIB_DIR");
        if let Some(dir) = std::env::var_os("QUA_NATIVE_AOT_LIB_DIR") {
            let dir = std::path::PathBuf::from(dir);
            if !dir.as_os_str().is_empty() {
                let archive = if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
                    "qua_native_app_aot.lib"
                } else {
                    "libqua_native_app_aot.a"
                };
                let archive_path = dir.join(archive);
                println!("cargo:rerun-if-changed={}", archive_path.display());
                println!("cargo:rustc-link-search=native={}", dir.display());
                println!("cargo:rustc-link-lib=static=qua_native_app_aot");
                println!(
                    "cargo:rustc-link-arg-bin=quajs_native_app={}",
                    archive_path.display()
                );
                println!("cargo:rustc-cfg=qua_linked_aot_app");
            }
        }
    }

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var_os("CARGO_FEATURE_NATIVE_WINDOW").is_some()
    {
        embed_windows_icon();
    }

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android")
        && std::env::var_os("CARGO_FEATURE_NATIVE_WINDOW").is_some()
    {
        println!("cargo:rerun-if-changed=src/window_smoke/android_gamepad.c");
        cc::Build::new()
            .file("src/window_smoke/android_gamepad.c")
            .compile("qua_android_input");
        // These flags apply only to the app's own final link. Both calls still
        // reach libandroid; no platform library or external process is modified.
        for function in ["AInputQueue_preDispatchEvent", "AInputQueue_finishEvent"] {
            println!("cargo:rustc-link-arg=-Wl,--wrap={function}");
        }
    }

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios")
        && std::env::var_os("CARGO_FEATURE_NATIVE_WINDOW").is_some()
    {
        println!("cargo:rerun-if-changed=src/window_smoke/ios_scene.m");
        cc::Build::new()
            .file("src/window_smoke/ios_scene.m")
            .flag("-fobjc-arc")
            .compile("qua_ios_scene");
        println!("cargo:rustc-link-arg-bin=quajs_native_app=-lqua_ios_scene");
        println!("cargo:rustc-link-lib=framework=UIKit");
    }

    if matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("macos" | "ios")
    ) && std::env::var_os("CARGO_FEATURE_NATIVE_WINDOW").is_some()
    {
        println!("cargo:rerun-if-changed=src/window_smoke/apple_gamepad.m");
        cc::Build::new()
            .file("src/window_smoke/apple_gamepad.m")
            .flag("-fobjc-arc")
            .compile("qua_gamepad");
        println!("cargo:rustc-link-arg-bin=quajs_native_app=-lqua_gamepad");
        println!("cargo:rustc-link-arg-bin=quajs_native_app=-Wl,-framework,GameController");
        println!("cargo:rustc-link-lib=framework=GameController");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }

    println!("cargo:rerun-if-changed=src/window_smoke/editor_surface.m");
    println!("cargo:rerun-if-changed=src/window_smoke/display_color.m");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var_os("CARGO_FEATURE_NATIVE_WINDOW").is_some()
    {
        cc::Build::new()
            .file("src/window_smoke/editor_surface.m")
            .file("src/window_smoke/display_color.m")
            .flag("-fobjc-arc")
            .compile("qua_editor_surface");
        // Cargo directs rustc-link-lib metadata to this package's SDK library.
        // The standalone window binary owns these Objective-C entry points.
        println!("cargo:rustc-link-arg-bin=quajs_native_app=-lqua_editor_surface");
        for framework in ["AppKit", "QuartzCore", "CoreGraphics", "Metal"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
}
