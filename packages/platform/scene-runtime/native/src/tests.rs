//! Every test runs on the selected engine: `cargo test` and
//! `cargo test --no-default-features --features hermes`.
use std::cell::RefCell;
use std::rc::Rc;
use std::time::{Duration, Instant};

use super::*;

const MIB: usize = 1024 * 1024;

#[cfg(not(feature = "hermes"))]
fn compile(source: &str) -> Vec<u8> {
    source.into()
}

#[cfg(feature = "hermes")]
fn compile(source: &str) -> Vec<u8> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let directory = std::env::temp_dir().join(format!("qua-scene-vm-{}-{id}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    std::fs::write(directory.join("runtime.js"), source).unwrap();
    let status = std::process::Command::new(env!("QUA_HERMESC"))
        .args(["-O", "-w", "-Xes6-block-scoping", "-Xasync-generators"])
        .args(["-emit-binary", "-out", "runtime.hbc", "runtime.js"])
        .current_dir(&directory)
        .status()
        .unwrap();
    assert!(status.success());
    let bytecode = std::fs::read(directory.join("runtime.hbc")).unwrap();
    std::fs::remove_dir_all(directory).unwrap();
    bytecode
}

type Log = Rc<RefCell<Vec<String>>>;

/// Starts a program that can call `log(text)`.
fn start(source: &str) -> (Result<SceneVm, String>, Log) {
    let log = Log::default();
    let sink = log.clone();
    let host: [(&'static str, HostFunction); 1] = [(
        "log",
        Box::new(move |args| {
            sink.borrow_mut().push(args.text(0)?.into());
            Ok(Reply::Flag(true))
        }),
    )];
    let vm = SceneVm::start_with_heap_limit(&compile(source), host, 64 * MIB);
    (vm, log)
}

fn run(source: &str) -> Vec<String> {
    let (vm, log) = start(&format!("globalThis.__quaTick = () => {{}};\n{source}"));
    let mut vm = vm.unwrap();
    for _ in 0..4 {
        vm.tick(0.0, "[]").unwrap();
    }
    drop(vm);
    log.take()
}

#[test]
fn passes_text_and_bytes_between_javascript_and_the_host() {
    let log = Log::default();
    let sink = log.clone();
    let host: [(&'static str, HostFunction); 2] = [
        (
            "exchange",
            Box::new(move |args| {
                let (text, bytes) = (args.text(0)?, args.bytes(1)?);
                sink.borrow_mut().push(format!("{text} {bytes:?}"));
                Ok(match text {
                    "bytes" => Reply::Bytes(vec![7, 8, 9]),
                    "none" => Reply::Bytes(Vec::new()),
                    "flag" => Reply::Flag(false),
                    "" => Reply::Text(String::new()),
                    _ => Reply::Text(format!("{text}!")),
                })
            }),
        ),
        ("fail", Box::new(|args| Err(args.text(0)?.to_string()))),
    ];
    let program = compile(
        r#"
        const all = new Uint8Array([1, 2, 3, 4]);
        const seen = [
          exchange('日本 👩‍💻 é', all),
          exchange('', new Uint8Array(0)),
          [...exchange('bytes', all.subarray(1, 3))],
          exchange('bytes', all) instanceof Uint8Array,
          exchange('none', all).length,
          exchange('flag', all),
          __quaDecodeUtf8(__quaEncodeUtf8('ünïcode 🎮')),
          __quaDecodeUtf8(new Uint8Array(0)),
        ];
        for (const attempt of [() => fail('disk full 満'), () => exchange(1, all), () => exchange('x', 'y')]) {
          try { attempt(); seen.push('no error') } catch (error) { seen.push(error instanceof Error, error.message) }
        }
        globalThis.__quaInspect = () => seen;
        "#,
    );
    let vm = SceneVm::start(&program, host).unwrap();
    let seen = vm.inspect();
    assert!(
        seen.starts_with(
            r#"["日本 👩‍💻 é!","",[7,8,9],true,0,false,"ünïcode 🎮","",true,"disk full 満",true,"#
        ),
        "{seen}"
    );
    assert!(
        seen.ends_with(r#"true,"Argument 2 must be a Uint8Array"]"#),
        "{seen}"
    );
    assert_eq!(
        log.borrow()[..3],
        ["日本 👩‍💻 é [1, 2, 3, 4]", " []", "bytes [2, 3]"]
    );
}

#[test]
fn a_panic_in_the_host_becomes_a_javascript_error() {
    let host: [(&'static str, HostFunction); 1] = [("explode", Box::new(|_| panic!("boom")))];
    let program = compile(
        "let caught; try { explode() } catch (error) { caught = error.message }
         globalThis.__quaInspect = () => caught;",
    );
    let vm = SceneVm::start(&program, host).unwrap();
    assert_eq!(vm.inspect(), "\"The host function panicked\"");
}

#[test]
fn ticks_receive_the_time_and_the_events() {
    let (vm, log) = start(
        "globalThis.__quaTick = (now, events) => log(`${now} ${JSON.parse(events)[0].type}`)",
    );
    vm.unwrap()
        .tick(16.5, r#"[{"type":"レイアウト"}]"#)
        .unwrap();
    assert_eq!(log.take(), ["16.5 レイアウト"]);
}

#[test]
fn promise_jobs_run_in_the_standard_order() {
    let order = run(r#"
        const thenable = { then: resolve => { log('thenable'); resolve() } };
        async function first() { log('first'); await null; log('first resumed'); await thenable; log('first done') }
        async function* numbers() { yield 1; yield 2 }
        (async () => { for await (const n of numbers()) log(`number ${n}`) })();
        first();
        Promise.resolve().then(() => { log('a'); Promise.resolve().then(() => log('nested')) }).then(() => log('b'));
        Promise.reject(new Error('x')).catch(error => log(error.message)).finally(() => log('finally'));
        log('sync');
    "#);
    assert_eq!(order[..2], ["first", "sync"]);
    let position = |entry: &str| order.iter().position(|value| value == entry).unwrap();
    for pair in [
        ["first resumed", "a"],
        ["a", "x"],
        ["x", "thenable"],
        ["thenable", "nested"],
        ["nested", "b"],
        ["b", "finally"],
        ["thenable", "first done"],
        ["number 1", "number 2"],
    ] {
        assert!(
            position(pair[0]) < position(pair[1]),
            "{pair:?} in {order:?}"
        );
    }
}

#[test]
fn a_long_job_chain_is_spread_over_frames() {
    let (vm, _) = start(
        r#"
        let steps = 0;
        globalThis.__quaTick = () => {};
        globalThis.__quaInspect = () => steps;
        (async () => { for (;;) { steps++; await null } })();
    "#,
    );
    let mut vm = vm.unwrap();
    let mut last = 0;
    for _ in 0..5 {
        let started = Instant::now();
        vm.tick(0.0, "[]").unwrap();
        assert!(started.elapsed() < Duration::from_millis(500));
        let steps: u64 = vm.inspect().parse().unwrap();
        // The first step ran while the program started.
        assert!(steps > last && steps <= last + 4097, "{last} -> {steps}");
        last = steps;
    }
}

#[test]
fn errors_name_the_function_and_stop_the_vm() {
    let (vm, log) = start(
        r#"
        function explodeInTheTick() { throw new TypeError('bad scene 場面') }
        let ticks = 0;
        globalThis.__quaTick = () => { log(`tick ${++ticks}`); explodeInTheTick() };
    "#,
    );
    let mut vm = vm.unwrap();
    let error = vm.tick(0.0, "[]").unwrap_err();
    assert!(error.starts_with("bad scene 場面\n"), "{error}");
    assert!(error.contains("explodeInTheTick"), "{error}");
    assert_eq!(vm.tick(0.0, "[]").unwrap_err(), error);
    assert_eq!(vm.request_shutdown().unwrap_err(), error);
    assert_eq!(log.take(), ["tick 1"]);

    let (vm, _) = start("null.property");
    assert!(vm.is_err());
}

#[test]
fn rejected_promises_do_not_stop_the_vm() {
    assert_eq!(
        run("Promise.reject(new Error('ignored')); Promise.resolve().then(() => log('alive'));"),
        ["alive"]
    );
}

#[cfg(not(feature = "hermes"))]
#[test]
fn a_throwing_quickjs_job_stops_before_the_next_job() {
    let (vm, log) = start(
        r#"
        globalThis.__quaTick = () => {};
        queueMicrotask(function queuedFailure() { throw new Error('job failed') });
        queueMicrotask(() => log('should not run'));
    "#,
    );
    let mut vm = vm.unwrap();
    let error = vm.tick(0.0, "[]").unwrap_err();
    assert!(error.starts_with("job failed\n"), "{error}");
    assert!(error.contains("queuedFailure"), "{error}");
    assert_eq!(vm.tick(1.0, "[]").unwrap_err(), error);
    assert!(log.borrow().is_empty());
}

#[test]
fn closes_when_the_game_says_so() {
    let (vm, _) = start("globalThis.__quaTick = () => {}");
    let mut vm = vm.unwrap();
    assert_eq!(vm.inspect(), "{}");
    vm.request_shutdown().unwrap();
    assert!(!vm.is_closed());

    let (vm, _) = start(
        r#"
        globalThis.__quaTick = () => {};
        globalThis.__quaClosed = false;
        globalThis.__quaShutdown = async () => { await null; globalThis.__quaClosed = true };
    "#,
    );
    let mut vm = vm.unwrap();
    vm.request_shutdown().unwrap();
    assert!(!vm.is_closed());
    vm.tick(0.0, "[]").unwrap();
    assert!(vm.is_closed());
}

#[test]
fn a_full_heap_is_an_error_and_leaves_other_vms_alone() {
    let (greedy, _) = start(
        r#"
        const kept = [];
        globalThis.__quaTick = () => { for (;;) kept.push({ index: kept.length, text: `${kept.length}` }) };
        globalThis.__quaInspect = () => kept.length;
    "#,
    );
    let (neighbour, log) = start("globalThis.__quaTick = () => log('fine')");
    let (mut greedy, mut neighbour) = (greedy.unwrap(), neighbour.unwrap());
    assert!(greedy.tick(0.0, "[]").is_err());
    greedy.is_closed();
    greedy.inspect();
    drop(greedy);
    neighbour.tick(0.0, "[]").unwrap();
    assert_eq!(log.take(), ["fine"]);
}

#[test]
fn dropped_buffers_from_the_host_are_collected() {
    let log = Log::default();
    let sink = log.clone();
    let host: [(&'static str, HostFunction); 2] = [
        ("read", Box::new(|_| Ok(Reply::Bytes(vec![0; 4 * MIB])))),
        (
            "log",
            Box::new(move |args| {
                sink.borrow_mut().push(args.text(0)?.into());
                Ok(Reply::Flag(true))
            }),
        ),
    ];
    let source = r#"
        const buffers = [];
        globalThis.__quaTick = () => {
          if (buffers.length < 200)
            buffers.push(new WeakRef(read()));
          else
            log(`${buffers.filter(buffer => buffer.deref()).length}`);
        };
    "#;
    let mut vm = SceneVm::start_with_heap_limit(&compile(source), host, 64 * MIB).unwrap();
    for _ in 0..=200 {
        vm.tick(0.0, "[]").unwrap();
    }
    drop(vm);
    let alive: u32 = log.take()[0].parse().unwrap();
    assert!(alive < 50, "{alive} of 200 buffers are still in memory");
}

#[test]
fn refuses_a_program_built_for_the_other_engine() {
    let program: &[u8] = if cfg!(feature = "hermes") {
        b"globalThis.answer = 42"
    } else {
        &0x1F19_03C1_03BC_1FC6_u64.to_le_bytes()
    };
    let error = SceneVm::start(program, []).err().unwrap();
    assert!(error.contains("bytecode"), "{error}");
}

/// Hermes brings its own Unicode tables. The language and version of the system must not change
/// how a game sorts names or prints dates, so every platform has to give these results.
#[cfg(feature = "hermes")]
#[test]
fn text_functions_do_not_depend_on_the_system() {
    let lines = run(r#"
        const words = ['zebra', 'Äpfel', 'apple', 'Zoo', 'éclair', '日本', 'あい', 'アイ', '한국', 'ÅNGSTRÖM', 'a-b', 'ab', '10', '9'];
        log(words.sort((a, b) => a.localeCompare(b)).join(' '));
        log(['İI'.toLocaleLowerCase('tr'), 'straße i'.toLocaleUpperCase('tr'), 'ΑΣ'.toLowerCase()].join(' '));
        log(['ﬁ'.normalize('NFKC'), 'é'.normalize('NFD').length, 'ｶﾞ'.normalize('NFKC')].join(' '));
        log(new Date(2026, 11, 24, 20, 5).toLocaleString('de').replace(/\s/g, ' '));
        log((1234567.891).toLocaleString('de'));
    "#);
    assert_eq!(
        lines,
        [
            "10 9 a-b ab ÅNGSTRÖM Äpfel apple éclair zebra Zoo 한국 あい アイ 日本",
            "i̇i STRASSE I ας",
            "fi 2 ガ",
            "Dec 24, 2026, 8:05:00 PM",
            "1234567.891",
        ]
    );
}
