use quajs_audio_effects::{
    hash_name, noise_color, EffectControls, EffectRack, EffectSpec, NoCurve, ParamSpec, StepSpec,
    TrackEffect, Value,
};

/// What `packAudioLiveEffects` of `@quajs/audio-effects` writes in its test.
const PACKED: [f64; 26] = [
    1908180471.0,
    1.0,
    2367110464.0,
    0.25, // track, count, name, seconds
    0.0,
    3.0,
    0.5,
    1.0,
    0.0,
    8.0,
    2.0, // gains, amount, parameters
    2.0,
    1.0,
    0.0,
    8000.0,
    500.0,
    -1.0,
    4.0,
    4.0, // steps, low-pass
    12.0,
    -1.0,
    -40.0,
    -40.0,
    -1.0,
    2.0,
    2.0, // noise
];

fn step(name: &str, fields: &[(&str, Value)]) -> StepSpec {
    StepSpec::new(name, |field| {
        fields.iter().find(|(key, _)| *key == field).map(|f| f.1)
    })
    .unwrap()
}

#[test]
fn reads_the_effects_that_a_host_receives() {
    let distance = Value::Param {
        index: 0,
        from: 8000.0,
        to: 500.0,
    };
    let effect = TrackEffect {
        name: hash_name("muffled"),
        spec: EffectSpec {
            params: vec![ParamSpec {
                min: 0.0,
                max: 8.0,
                value: 2.0,
            }],
            amount: 0.5,
            input_db: 0.0,
            level_db: 3.0,
            steps: vec![
                step(
                    "lowpass",
                    &[("frequency", distance), ("order", Value::Fixed(4.0))],
                ),
                step(
                    "noise",
                    &[
                        ("levelDb", Value::Fixed(-40.0)),
                        ("color", Value::Fixed(noise_color("brown").unwrap())),
                    ],
                ),
            ],
        },
        seconds: 0.25,
        curves: Vec::new(),
    };
    assert_eq!(
        TrackEffect::from_packed(&PACKED),
        Some((hash_name("voice-1"), vec![effect]))
    );
    assert_eq!(TrackEffect::from_packed(&[7.0, 0.0]), Some((7, Vec::new())));
}

#[test]
fn refuses_numbers_that_do_not_fit() {
    let changed = |index: usize, value: f64| {
        let mut numbers = PACKED;
        numbers[index] = value;
        TrackEffect::from_packed(&numbers)
    };
    assert_eq!(TrackEffect::from_packed(&[]), None);
    assert_eq!(TrackEffect::from_packed(&PACKED[..PACKED.len() - 1]), None);
    assert_eq!(
        TrackEffect::from_packed(&[&PACKED[..], &[0.0]].concat()),
        None
    );
    assert_eq!(changed(1, 5.0), None, "too many effects");
    assert_eq!(changed(3, f64::NAN), None);
    assert_eq!(changed(11, 1e12), None, "a count beyond the data");
    assert_eq!(changed(12, 99.0), None, "an unknown step");
    assert_eq!(changed(15, 1e9), None, "a value beyond its limits");
}

#[test]
fn a_host_changes_effects_while_the_track_plays() {
    let level = |level: f32, seconds: f32| TrackEffect {
        name: 1,
        spec: EffectSpec {
            params: vec![ParamSpec {
                min: 0.0,
                max: 1.0,
                value: level,
            }],
            amount: 1.0,
            input_db: 0.0,
            level_db: 0.0,
            // Almost a volume control: the shelf is far below the test signal.
            steps: vec![step(
                "highshelf",
                &[
                    (
                        "gainDb",
                        Value::Param {
                            index: 0,
                            from: -40.0,
                            to: 0.0,
                        },
                    ),
                    ("frequency", Value::Fixed(10.0)),
                    ("q", Value::Fixed(0.7)),
                ],
            )],
        },
        seconds,
        curves: Vec::new(),
    };
    let controls = EffectControls::<NoCurve>::default();
    let mut rack = EffectRack::new(controls.clone());
    let mut frame = 0;
    let mut play = |frames: usize| {
        let mut loudest = 0.0_f32;
        for index in 0..frames {
            if index % 480 == 0 {
                rack.refresh();
            }
            let tone = (std::f32::consts::TAU * 1000.0 * frame as f32 / 48_000.0).sin();
            let mut samples = [tone, tone];
            rack.process(&mut samples, true);
            assert_eq!(samples[0], samples[1]);
            frame += 1;
            // Only the last period counts.
            if index + 48 >= frames {
                loudest = loudest.max(samples[0].abs());
            }
        }
        (loudest, rack.is_empty())
    };

    controls.sync(1, vec![level(0.0, 0.0)], 1.0);
    assert!(play(4800).1, "without a format, tracks stay clean");
    controls.set_format(48_000.0, 2);
    controls.sync(1, vec![level(0.0, 0.0)], 1.0);
    assert!(play(9600).0 < 0.02);
    controls.sync(1, vec![level(1.0, 0.2)], 1.0);
    let halfway = play(4800).0;
    assert!((0.05..0.2).contains(&halfway), "{halfway}");
    assert!(play(9600).0 > 0.95);
    controls.sync(1, Vec::new(), 1.0);
    assert_eq!(play(4800), (1.0, true));
}
