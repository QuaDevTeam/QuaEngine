use quajs_audio_effects::{noise_color, Chain, EffectSpec, ParamSpec, StepSpec, Value, STEPS};
use std::f32::consts::TAU;

const RATE: u32 = 48_000;

fn step(name: &str, values: &[(&str, f32)]) -> StepSpec {
    StepSpec::new(name, |field| {
        values
            .iter()
            .find(|(key, _)| *key == field)
            .map(|(_, value)| Value::Fixed(*value))
    })
    .unwrap_or_else(|| panic!("{name} misses a field"))
}

fn effect(steps: Vec<StepSpec>) -> EffectSpec {
    EffectSpec {
        params: Vec::new(),
        amount: 1.0,
        input_db: 0.0,
        level_db: 0.0,
        steps,
    }
}

/// The effect of the design document: a call that breaks up with a weaker signal.
fn weak_signal(signal: f32) -> EffectSpec {
    let follow = |from, to| Value::Param { index: 0, from, to };
    let moving = |name: &str, values: &[(&str, Value)]| {
        StepSpec::new(name, |field| {
            values.iter().find(|(key, _)| *key == field).map(|v| v.1)
        })
        .unwrap()
    };
    EffectSpec {
        params: vec![ParamSpec {
            min: 0.0,
            max: 1.0,
            value: signal,
        }],
        ..effect(vec![
            moving(
                "highpass",
                &[
                    ("frequency", follow(900.0, 260.0)),
                    ("order", Value::Fixed(2.0)),
                ],
            ),
            moving(
                "lowpass",
                &[
                    ("frequency", follow(1500.0, 3400.0)),
                    ("order", Value::Fixed(2.0)),
                ],
            ),
            moving("drive", &[("gainDb", follow(14.0, 3.0))]),
            moving(
                "noise",
                &[
                    ("levelDb", follow(-12.0, -38.0)),
                    ("color", Value::Fixed(noise_color("pink").unwrap())),
                ],
            ),
            moving(
                "dropout",
                &[
                    ("amount", follow(0.6, 0.0)),
                    ("lengthMs", Value::Fixed(60.0)),
                ],
            ),
        ])
    }
}

fn chain(spec: &EffectSpec) -> Chain {
    Chain::new(spec, RATE, 1, 1, false).expect("valid effect")
}

fn tone(frequency: f32, level: f32, frames: usize) -> Vec<f32> {
    (0..frames)
        .map(|n| level * (TAU * frequency * n as f32 / RATE as f32).sin())
        .collect()
}

fn run(chain: &mut Chain, input: &[f32], block: usize) -> Vec<f32> {
    let mut output = input.to_vec();
    for part in output.chunks_mut(block) {
        chain.process(&mut [part], true);
    }
    output
}

fn rms_db(samples: &[f32]) -> f32 {
    let power = samples.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / samples.len() as f64;
    10.0 * power.max(1e-20).log10() as f32
}

/// Level change of a tone, once the step has settled.
fn response(spec: &EffectSpec, frequency: f32) -> f32 {
    let input = tone(frequency, 0.1, 24_000);
    let output = run(&mut chain(spec), &input, 128);
    rms_db(&output[12_000..]) - rms_db(&input[12_000..])
}

fn assert_near(actual: f32, expected: f32, tolerance: f32, label: &str) {
    assert!(
        (actual - expected).abs() <= tolerance,
        "{label}: {actual} instead of {expected}"
    );
}

#[test]
fn filters_have_their_textbook_response() {
    let cut = |name, order| effect(vec![step(name, &[("frequency", 1000.0), ("order", order)])]);
    assert_near(response(&cut("highpass", 2.0), 1000.0), -3.0, 0.1, "corner");
    assert_near(response(&cut("highpass", 2.0), 100.0), -40.0, 0.5, "12 dB");
    assert_near(response(&cut("highpass", 4.0), 200.0), -56.0, 0.5, "24 dB");
    assert_near(response(&cut("lowpass", 4.0), 1000.0), -3.0, 0.1, "corner");
    assert!(response(&cut("lowpass", 2.0), 8000.0) < -36.0);

    let bell = |name, gain| {
        effect(vec![step(
            name,
            &[("frequency", 1000.0), ("gainDb", gain), ("q", 0.7)],
        )])
    };
    assert_near(response(&bell("peaking", 6.0), 1000.0), 6.0, 0.1, "bell");
    assert_near(response(&bell("lowshelf", -9.0), 60.0), -9.0, 0.2, "low");
    assert_near(
        response(&bell("highshelf", 5.0), 12_000.0),
        5.0,
        0.2,
        "high",
    );
    assert_near(response(&bell("highshelf", 5.0), 60.0), 0.0, 0.1, "low end");

    let band = |name| effect(vec![step(name, &[("frequency", 1000.0), ("q", 2.0)])]);
    assert_near(response(&band("bandpass"), 1000.0), 0.0, 0.1, "band");
    assert!(response(&band("notch"), 1000.0) < -40.0);
}

#[test]
fn compression_follows_its_ratio() {
    let spec = effect(vec![step(
        "compress",
        &[
            ("thresholdDb", -30.0),
            ("ratio", 4.0),
            ("attackMs", 1.0),
            ("releaseMs", 200.0),
        ],
    )]);
    let level = |db: f32| {
        // A tone of this RMS level.
        let input = tone(1000.0, 10_f32.powf(db / 20.0) * 2_f32.sqrt(), 48_000);
        rms_db(&run(&mut chain(&spec), &input, 128)[24_000..])
    };
    assert_near(level(-50.0), -50.0, 0.1, "below the threshold");
    assert_near(level(-10.0) - level(-18.0), 2.0, 0.2, "8 dB in, 2 dB out");
}

#[test]
fn drive_keeps_quiet_sounds_and_rounds_off_loud_ones() {
    let spec = effect(vec![step("drive", &[("gainDb", 12.0)])]);
    let change = |level| {
        let input = tone(440.0, level, 24_000);
        rms_db(&run(&mut chain(&spec), &input, 128)[4800..]) - rms_db(&input[4800..])
    };
    assert_near(change(0.005), 0.0, 0.05, "quiet");
    assert!(change(0.8) < -6.0);
}

#[test]
fn crush_leaves_few_levels() {
    let distinct = |values: &[(&str, f32)]| {
        let output = run(
            &mut chain(&effect(vec![step("crush", values)])),
            &tone(100.0, 0.9, 4800),
            128,
        );
        let changes = output.windows(2).filter(|pair| pair[0] != pair[1]).count();
        let flat = output
            .iter()
            .filter(|s| (*s * 3.0 - (*s * 3.0).round()).abs() < 1e-4)
            .count();
        (changes, flat)
    };
    // Two bits: a large share sits exactly on one of the seven levels, a clean tone never does.
    assert!(distinct(&[("bits", 2.0), ("sampleRate", 48_000.0)]).1 > 1500);
    assert!(distinct(&[("bits", 24.0), ("sampleRate", 48_000.0)]).1 < 50);
    // A tenth of the samples: the value changes at most every tenth frame.
    assert!(distinct(&[("bits", 24.0), ("sampleRate", 4800.0)]).0 <= 481);
}

#[test]
fn echo_repeats_with_falling_level_and_rings_after_the_source() {
    let spec = effect(vec![step(
        "echo",
        &[("delayMs", 10.0), ("levelDb", -6.0), ("repeats", 3.0)],
    )]);
    let mut chain = chain(&spec);
    let mut output = vec![0.0; 3000];
    output[0] = 1.0;
    chain.process(&mut [&mut output[..100]], true);
    chain.process(&mut [&mut output[100..]], false);
    for (repeat, level) in [1.0, 0.501, 0.251, 0.126, 0.0].iter().enumerate() {
        assert_near(output[repeat * 480], *level, 0.002, "repeat");
    }
    assert!(chain.tail_frames() >= 1440);
}

#[test]
fn noise_has_its_level_and_stops_with_the_source() {
    for color in ["white", "pink", "brown"] {
        let spec = effect(vec![step(
            "noise",
            &[("levelDb", -20.0), ("color", noise_color(color).unwrap())],
        )]);
        let mut chain = chain(&spec);
        let output = run(&mut chain, &vec![0.0; 480_000], 128);
        assert_near(rms_db(&output[4800..]), -40.0, 1.0, color);
        let mut rest = vec![0.0; 2000];
        chain.process(&mut [&mut rest], false);
        assert!(rest[1000..].iter().all(|s| *s == 0.0));
    }
}

#[test]
fn dropout_loses_the_requested_share() {
    let lost = |amount| {
        let spec = effect(vec![step(
            "dropout",
            &[("amount", amount), ("lengthMs", 20.0)],
        )]);
        let output = run(&mut chain(&spec), &vec![1.0; 48_000 * 60], 128);
        output.iter().filter(|s| **s == 0.0).count() as f32 / output.len() as f32
    };
    assert_eq!(lost(0.0), 0.0);
    // The edges of a gap are not silent, so the share is a little lower.
    assert_near(lost(0.4), 0.37, 0.04, "share");
    assert!(lost(1.0) > 0.999);
}

#[test]
fn wow_bends_the_pitch_both_ways() {
    let spec = effect(vec![step("wow", &[("rateHz", 2.0), ("depth", 1.0)])]);
    let output = run(&mut chain(&spec), &tone(1000.0, 0.5, 48_000), 128);
    // Length of ten periods, measured at the rising zero crossings.
    let crossings: Vec<f32> = output
        .windows(2)
        .enumerate()
        .skip(1000)
        .filter(|(_, pair)| pair[0] < 0.0 && pair[1] >= 0.0)
        .map(|(n, pair)| n as f32 + pair[0] / (pair[0] - pair[1]))
        .collect();
    let lengths: Vec<f32> = crossings
        .windows(11)
        .map(|w| (w[10] - w[0]) / 10.0)
        .collect();
    let longest = lengths.iter().copied().fold(0.0, f32::max);
    let shortest = lengths.iter().copied().fold(f32::MAX, f32::min);
    // 2.5 ms swing at 2 Hz: about 3 percent.
    assert_near(longest / 48.0, 1.031, 0.004, "longest period");
    assert_near(shortest / 48.0, 0.970, 0.004, "shortest period");
    assert_near(rms_db(&output[1000..]), -9.03, 0.2, "level");
}

#[test]
fn every_block_size_gives_the_same_samples() {
    let input = tone(700.0, 0.2, 9600);
    let render = |block: usize| {
        let mut chain = chain(&weak_signal(0.9));
        let mut output = input.clone();
        let (before, after) = output.split_at_mut(3200);
        for part in before.chunks_mut(block) {
            chain.process(&mut [part], true);
        }
        chain.set_param(0, 0.1, 0.05);
        chain.set_amount(0.7, 0.0);
        for part in after.chunks_mut(block) {
            chain.process(&mut [part], true);
        }
        output
    };
    let expected = render(128);
    for block in [1, 7, 32, 100, 2048] {
        assert_eq!(render(block), expected, "blocks of {block}");
    }
    let mut chain = chain(&weak_signal(0.9));
    for (n, sample) in input[..3200].iter().enumerate() {
        let mut frame = [*sample];
        chain.process_frame(&mut frame, true);
        assert_eq!(frame[0], expected[n]);
    }
}

#[test]
fn jumping_parameters_do_not_click() {
    let mut spec = weak_signal(1.0);
    // Gaps and noise have edges of their own.
    spec.steps.truncate(3);
    let input = tone(400.0, 0.3, 48_000);
    let steepest = |jump: bool| {
        let mut chain = chain(&spec);
        let mut output = input.clone();
        for (index, part) in output.chunks_mut(128).enumerate() {
            if jump && index % 20 == 0 {
                chain.set_param(0, if index % 40 == 0 { 0.0 } else { 1.0 }, 0.0);
                chain.set_amount(if index % 80 == 0 { 0.0 } else { 1.0 }, 0.0);
            }
            chain.process(&mut [part], true);
        }
        output[4800..]
            .windows(3)
            .map(|w| (w[2] - 2.0 * w[1] + w[0]).abs())
            .fold(0.0, f32::max)
    };
    let steady = steepest(false).max(0.3 * (TAU * 400.0 / RATE as f32).powi(2));
    assert!(steepest(true) < steady * 3.0, "{} {steady}", steepest(true));
}

#[test]
fn an_effect_joins_and_leaves_without_a_click() {
    let mut chain = Chain::new(&weak_signal(1.0), RATE, 1, 1, true).unwrap();
    let input = tone(400.0, 0.3, 9600);
    let mut output = input.clone();
    chain.process(&mut [&mut output[..4800]], true);
    assert_near(output[0], input[0], 0.001, "start");
    assert_near(output[40], input[40], 0.03, "first millisecond");
    chain.leave();
    assert!(!chain.has_left());
    chain.process(&mut [&mut output[4800..]], true);
    assert!(chain.has_left());
    assert_eq!(output[8000..], input[8000..]);
}

#[test]
fn a_clean_amount_only_delays_the_sound() {
    let mut spec = weak_signal(0.0);
    spec.amount = 0.0;
    let mut chain = chain(&spec);
    let input = tone(400.0, 0.3, 4800);
    let output = run(&mut chain, &input, 128);
    let latency = chain.latency();
    assert!(latency > 0);
    assert_eq!(output[latency..], input[..4800 - latency]);
}

#[test]
fn input_gain_is_taken_off_again() {
    let mut spec = effect(vec![step("drive", &[("gainDb", 0.0)])]);
    spec.input_db = 12.0;
    spec.level_db = -6.0;
    let input = tone(440.0, 0.002, 9600);
    let output = run(&mut chain(&spec), &input, 128);
    assert_near(
        rms_db(&output[4800..]) - rms_db(&input[4800..]),
        -6.0,
        0.05,
        "level",
    );
}

#[test]
fn silence_stays_silent_and_broken_input_recovers() {
    let silent: Vec<_> = STEPS
        .iter()
        .filter(|(name, _, _)| *name != "noise")
        .map(|(name, _, fields)| {
            StepSpec::new(name, |field| {
                let field = fields.iter().find(|f| f.name == field)?;
                Some(Value::Fixed(field.min.max(0.0).max(field.max.min(2.0))))
            })
            .unwrap()
        })
        .collect();
    let mut chain = chain(&effect(silent));
    assert!(run(&mut chain, &vec![0.0; 9600], 128)
        .iter()
        .all(|s| s.abs() < 1e-6));

    let mut broken = vec![f32::NAN, f32::INFINITY, -f32::INFINITY, 1e30, -1e30, 0.5];
    broken.resize(4800, 0.1);
    let output = run(&mut chain, &broken, 128);
    assert!(output.iter().all(|s| s.is_finite()));
}

#[test]
fn channels_are_independent_but_share_noise_and_gaps() {
    let mut chain = Chain::new(&weak_signal(0.2), RATE, 2, 1, false).unwrap();
    let mut left = tone(400.0, 0.3, 9600);
    let mut right = left.clone();
    chain.process(&mut [&mut left, &mut right], true);
    assert_eq!(left, right);
    let mut silent = vec![0.0; 9600];
    chain.reset();
    chain.process(&mut [&mut left, &mut silent], true);
    assert!(rms_db(&left) > rms_db(&silent) + 3.0);
}

#[test]
fn invalid_effects_are_refused() {
    let refused = |spec: &EffectSpec| Chain::new(spec, RATE, 1, 1, false).is_none();
    assert!(refused(&effect(Vec::new())));
    let mut wild = weak_signal(1.0);
    wild.params[0].value = 2.0;
    assert!(refused(&wild));
    let mut spec = effect(vec![step("drive", &[("gainDb", 3.0)])]);
    spec.steps[0].fields[0] = Value::Fixed(f32::NAN);
    assert!(refused(&spec));
    spec.steps[0].fields[0] = Value::Param {
        index: 0,
        from: 0.0,
        to: 1.0,
    };
    assert!(refused(&spec), "unknown parameter");
    assert!(StepSpec::new("reverb", |_| None).is_none());
    assert!(StepSpec::new("drive", |_| None).is_none());
}

/// `@quajs/audio-effects` compares the same files with its own table and its WASM build.
/// Set `UPDATE_FIXTURES=1` after an intended change.
fn compare_fixture(name: &str, actual: &[u8], same: impl Fn(&[u8]) -> bool) {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, actual).unwrap();
    }
    assert!(
        same(&std::fs::read(&path).unwrap()),
        "{name} is out of date"
    );
}

#[test]
fn the_step_table_is_the_shared_one() {
    let table: String = STEPS
        .iter()
        .map(|(name, _, fields)| {
            let fields: Vec<_> = fields
                .iter()
                .map(|f| {
                    let kind = if f.fixed { " fixed" } else { "" };
                    format!("{} {} {}{kind}", f.name, f.min, f.max)
                })
                .collect();
            format!("{name}: {}\n", fields.join(", "))
        })
        .collect();
    compare_fixture("steps.txt", table.as_bytes(), |expected| {
        expected == table.as_bytes()
    });
}

#[test]
fn the_reference_samples_are_unchanged() {
    // Every step once, with a change on the way.
    let mut spec = weak_signal(0.8);
    spec.input_db = 3.0;
    spec.level_db = -2.0;
    spec.steps.extend([
        step("bandpass", &[("frequency", 1200.0), ("q", 0.3)]),
        step("notch", &[("frequency", 2000.0), ("q", 4.0)]),
        step(
            "peaking",
            &[("frequency", 900.0), ("gainDb", 4.0), ("q", 1.0)],
        ),
        step(
            "lowshelf",
            &[("frequency", 200.0), ("gainDb", 3.0), ("q", 0.7)],
        ),
        step(
            "highshelf",
            &[("frequency", 3000.0), ("gainDb", -4.0), ("q", 0.7)],
        ),
        step(
            "compress",
            &[
                ("thresholdDb", -24.0),
                ("ratio", 3.0),
                ("attackMs", 8.0),
                ("releaseMs", 120.0),
            ],
        ),
        step("crush", &[("bits", 10.0), ("sampleRate", 16_000.0)]),
        step("wow", &[("rateHz", 3.0), ("depth", 0.4)]),
        step(
            "echo",
            &[("delayMs", 20.0), ("levelDb", -9.0), ("repeats", 2.0)],
        ),
    ]);
    let mut chain = Chain::new(&spec, RATE, 1, 7, true).unwrap();
    let mut samples: Vec<f32> = (0..3840)
        .map(|n| ((n % 110) as f32 / 110.0 - 0.5) * 0.5)
        .collect();
    let (before, after) = samples.split_at_mut(1920);
    chain.process(&mut [before], true);
    chain.set_param(0, 0.1, 0.03);
    chain.set_amount(0.9, 0.0);
    chain.process(&mut [after], true);
    let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
    compare_fixture("reference.f32", &bytes, |expected| {
        expected.len() == bytes.len()
            && expected
                .chunks_exact(4)
                .zip(&samples)
                .all(|(e, s)| (f32::from_le_bytes(e.try_into().unwrap()) - s).abs() < 1e-4)
    });
}
