fn main() {
    println!("cargo:rerun-if-changed=src/hermes.cpp");
    if std::env::var_os("CARGO_FEATURE_HERMES").is_none() {
        return;
    }
    if let Ok(hermesc) = std::env::var("DEP_HERMES_HERMESC") {
        // Used by the tests only.
        println!("cargo:rustc-env=QUA_HERMESC={hermesc}");
    }
    let list = |name| std::env::var(name).expect("quajs_hermes passes on its C++ settings");
    let mut build = cc::Build::new();
    build
        .cpp(true)
        .file("src/hermes.cpp")
        .includes(list("DEP_HERMES_INCLUDES").split('\x1F'))
        .define("NDEBUG", None)
        .define("STATIC_HERMES", None);
    for flag in list("DEP_HERMES_FLAGS").split('\x1F') {
        build.flag(flag);
    }
    build.compile("qua_scene_vm");
}
