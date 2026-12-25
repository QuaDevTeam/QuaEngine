use super::super::effects::sync_effects;
use super::*;
use quajs_wgpu_renderer::projection::audio::{
    AudioAutomationPointProjection, AudioAutomationProjection, AudioRoomProjection,
};
use quajs_wgpu_renderer::projection::audio_effects::AudioEffectProjection;
use rodio::buffer::SamplesBuffer;

fn band(kind: &str, frequency: f64, gain: f64) -> AudioEqBandProjection {
    AudioEqBandProjection {
        band_type: Some(kind.into()),
        frequency,
        gain_db: Some(gain),
        q: Some(1.0),
        detune: None,
    }
}
fn response(kind: &str, frequency: f64, gain: f64) -> f64 {
    let filter = Biquad::new(&band(kind, 1000.0, gain), 48000.0);
    let mut history = [0.0; 2];
    let mut power = 0.0;
    for i in 0..48000 {
        let x = (std::f64::consts::TAU * frequency * i as f64 / 48000.0).sin();
        let y = filter.sample(x, &mut history);
        if i >= 24000 {
            power += y * y;
        }
    }
    (power / 12000.0).sqrt()
}
#[test]
fn filters_change_spectrum_and_preserve_allpass_energy() {
    assert!(response("lowpass", 100.0, 0.0) > 0.99);
    assert!(response("lowpass", 10000.0, 0.0) < 0.01);
    assert!(response("highpass", 100.0, 0.0) < 0.02);
    assert!(response("highpass", 10000.0, 0.0) > 0.99);
    assert!(response("bandpass", 1000.0, 0.0) > 0.99);
    assert!(response("notch", 1000.0, 0.0) < 0.001);
    assert!((response("peaking", 1000.0, 6.0) - 10.0_f64.powf(6.0 / 20.0)).abs() < 0.001);
    assert!(response("lowshelf", 50.0, 6.0) > 1.98);
    assert!(response("highshelf", 15000.0, 6.0) > 1.98);
    for hz in [100.0, 1000.0, 10000.0] {
        assert!((response("allpass", hz, 0.0) - 1.0).abs() < 0.001);
    }
}
fn curve() -> AudioAutomationCurveProjection {
    AudioAutomationCurveProjection {
        points: vec![
            AudioAutomationPointProjection {
                at: 100.0,
                value: -20.0,
                easing: None,
            },
            AudioAutomationPointProjection {
                at: 1100.0,
                value: 0.0,
                easing: None,
            },
        ],
        duration: Some(1200.0),
        looped: false,
    }
}
#[test]
fn automation_uses_relative_time_linear_gain_and_loop_duration() {
    let mut c = curve();
    assert_eq!(curve_value(&c, 0.0, true), None);
    assert!((curve_value(&c, 600.0, true).unwrap() - 0.55).abs() < 1e-9);
    assert_eq!(curve_value(&c, 600.0, false), Some(-10.0));
    c.looped = true;
    assert_eq!(curve_value(&c, 1800.0, true), curve_value(&c, 600.0, true));
    c.points[1].easing = Some("ease-in".into());
    assert!(curve_value(&c, 600.0, true).unwrap() < 0.55);
}
#[test]
fn stereo_filters_keep_channel_histories_separate_and_update_without_restart() {
    let controls = ProcessingControls::default();
    let stage = AudioProcessingStageProjection {
        id: "track:t".into(),
        eq: vec![band("lowpass", 500.0, 0.0)],
        ..Default::default()
    };
    controls.update(&[stage.clone()]);
    let samples: Vec<f32> = (0..4800)
        .flat_map(|i| [if i == 0 { 1.0 } else { 0.0 }, 0.0])
        .collect();
    let source = SamplesBuffer::new(
        ChannelCount::new(2).unwrap(),
        SampleRate::new(48000).unwrap(),
        samples,
    );
    let mut processed = ProcessedSource::new(source, &[stage.clone()], controls.clone());
    let first: Vec<_> = processed.by_ref().take(256).collect();
    assert!(first.iter().step_by(2).any(|s| s.abs() > 0.0001));
    assert!(first.iter().skip(1).step_by(2).all(|s| *s == 0.0));
    let mut next = stage;
    next.gain_db = -120.0;
    next.eq.clear();
    controls.update(&[next]);
    assert!(processed.take(256).all(|s| s == 0.0));
}
#[test]
fn unrelated_gain_or_eq_updates_preserve_automation_epoch() {
    let controls = ProcessingControls::default();
    let mut stage = AudioProcessingStageProjection {
        id: "bus:master".into(),
        automation: vec![AudioAutomationProjection {
            target: "master".into(),
            property_path: "gainDb".into(),
            curve: curve(),
        }],
        ..Default::default()
    };
    controls.update(&[stage.clone()]);
    let before = controls.stages.lock().unwrap()[&stage.id].started;
    stage.gain_db = -3.0;
    controls.update(&[stage.clone()]);
    assert_eq!(before, controls.stages.lock().unwrap()[&stage.id].started);
    controls.retain(&[]);
    assert!(controls.stages.lock().unwrap().is_empty());
}

#[test]
fn processed_source_upmixes_mono_to_binaural_hrtf_and_updates_position_live() {
    let controls = ProcessingControls::default();
    let stage = AudioProcessingStageProjection {
        id: "track:voice-1".into(),
        ..Default::default()
    };
    controls.update(&[stage.clone()]);
    let mut left_spatial = AudioSpatialProjection::default();
    left_spatial.x = -1.0;
    left_spatial.z = 0.0;
    controls.update_spatial("voice-1", Some(&left_spatial), None);

    let mono: Vec<f32> = (0..8192)
        .map(|i| (std::f32::consts::TAU * 3500.0 * (i as f32 / 48000.0)).sin() * 0.5)
        .collect();
    let source = SamplesBuffer::new(
        ChannelCount::new(1).unwrap(),
        SampleRate::new(48000).unwrap(),
        mono,
    );
    let mut processed = ProcessedSource::new_for_track(
        source,
        "voice-1",
        &[stage],
        controls.clone(),
        TrackTail::default(),
        EffectControls::default(),
    );
    assert_eq!(processed.channels().get(), 2);

    let left_block: Vec<f32> = processed.by_ref().take(4096).collect();
    let el1: f64 = left_block
        .chunks_exact(2)
        .skip(256)
        .map(|f| f64::from(f[0]).powi(2))
        .sum();
    let er1: f64 = left_block
        .chunks_exact(2)
        .skip(256)
        .map(|f| f64::from(f[1]).powi(2))
        .sum();
    assert!(
        el1 > er1 * 2.0,
        "left HRTF source must steer energy to left ear: L={el1:.2} R={er1:.2}"
    );

    // Move live to right ear without restarting
    let mut right_spatial = AudioSpatialProjection::default();
    right_spatial.x = 1.0;
    right_spatial.z = 0.0;
    controls.update_spatial("voice-1", Some(&right_spatial), None);

    let right_block: Vec<f32> = processed.take(6000).collect();
    let el2: f64 = right_block
        .chunks_exact(2)
        .skip(1500)
        .map(|f| f64::from(f[0]).powi(2))
        .sum();
    let er2: f64 = right_block
        .chunks_exact(2)
        .skip(1500)
        .map(|f| f64::from(f[1]).powi(2))
        .sum();
    assert!(
        er2 > el2 * 2.0,
        "live spatial move to right ear must steer energy to right ear: L={el2:.2} R={er2:.2}"
    );
}

#[test]
fn room_rings_on_after_the_track_has_ended_for_the_engine() {
    let play = |room: Option<AudioRoomProjection>, cut_after: Option<usize>| {
        let controls = ProcessingControls::default();
        let spatial = AudioSpatialProjection {
            room,
            ..Default::default()
        };
        controls.update_spatial("voice-1", Some(&spatial), None);
        let source = SamplesBuffer::new(
            ChannelCount::new(1).unwrap(),
            SampleRate::new(48_000).unwrap(),
            vec![0.5; 4_800],
        );
        let tail = TrackTail::default();
        let mut processed = ProcessedSource::new_for_track(
            source,
            "voice-1",
            &[],
            controls,
            tail.clone(),
            EffectControls::default(),
        );
        assert_eq!(processed.current_span_len(), None);
        let mut ended_at = None;
        let mut frames = 0;
        while let Some(_left) = processed.next() {
            processed.next().expect("frames stay whole");
            frames += 1;
            if tail.is_ringing() && ended_at.is_none() {
                ended_at = Some(frames - 1);
            }
            if Some(frames) == cut_after {
                tail.cut();
            }
        }
        assert!(tail.is_ringing());
        (ended_at.unwrap_or(frames), frames)
    };
    let hall = AudioRoomProjection {
        size_meters: 26.0,
        decay_ms: 1_900.0,
        damping: 0.35,
        level: 0.6,
    };
    assert_eq!(play(None, None), (4_800, 4_800));
    assert_eq!(play(None, Some(1_000)), (1_000, 1_000));
    let (ended_at, frames) = play(Some(hall.clone()), None);
    assert_eq!(ended_at, 4_800);
    assert!((30_000..=100_000).contains(&frames), "{frames}");
    let (ended_at, frames) = play(Some(hall), Some(1_000));
    assert_eq!(ended_at, 1_000);
    assert!(frames > 20_000, "{frames}");
}

#[test]
fn exports_measured_spectra_for_web_audio_comparison() {
    let Ok(path) = std::env::var("QUA_NATIVE_AUDIO_AUDIT_OUTPUT") else {
        return;
    };
    let mut rows = Vec::new();
    for kind in [
        "lowpass",
        "highpass",
        "bandpass",
        "notch",
        "allpass",
        "peaking",
        "lowshelf",
        "highshelf",
    ] {
        for frequency in [100.0, 500.0, 1000.0, 5000.0, 15000.0] {
            rows.push(serde_json::json!({ "kind": kind, "frequency": frequency, "amplitude": response(kind, frequency, 6.0) }));
        }
    }
    std::fs::write(path, serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
}

fn effect(value: serde_json::Value) -> AudioEffectProjection {
    let mut effect = serde_json::json!({ "name": "fx", "ranges": {}, "params": { "amount": 1 } });
    effect
        .as_object_mut()
        .unwrap()
        .extend(value.as_object().unwrap().clone());
    serde_json::from_value(effect).unwrap()
}

/// A mono tone of 440 Hz with its effects, as the left channel of what the player gets.
struct Track {
    source: ProcessedSource<SamplesBuffer>,
    effects: EffectControls,
    tail: TrackTail,
}

impl Track {
    const RATE: u32 = 48_000;

    fn new(stages: &[AudioProcessingStageProjection], effects: &[AudioEffectProjection]) -> Self {
        Self::at_speed(stages, effects, 1.0)
    }

    fn at_speed(
        stages: &[AudioProcessingStageProjection],
        effects: &[AudioEffectProjection],
        speed: f32,
    ) -> Self {
        let processing = ProcessingControls::default();
        processing.update(stages);
        let controls = EffectControls::default();
        let tail = TrackTail::default();
        let source = ProcessedSource::new_for_track(
            SamplesBuffer::new(
                ChannelCount::new(1).unwrap(),
                SampleRate::new(Self::RATE).unwrap(),
                Self::tone(),
            ),
            "voice-1",
            stages,
            processing,
            tail.clone(),
            controls.clone(),
        );
        sync_effects(&controls, "voice-1", effects, speed);
        Self {
            source,
            effects: controls,
            tail,
        }
    }

    fn tone() -> Vec<f32> {
        (0..Self::RATE)
            .map(|i| (std::f32::consts::TAU * 440.0 * i as f32 / Self::RATE as f32).sin() * 0.25)
            .collect()
    }

    fn take(&mut self, frames: usize) -> Vec<f32> {
        self.source.by_ref().take(frames * 2).step_by(2).collect()
    }

    fn sync(&self, effects: &[AudioEffectProjection]) {
        sync_effects(&self.effects, "voice-1", effects, 1.0);
    }
}

fn largest(samples: impl IntoIterator<Item = f32>) -> f32 {
    samples
        .into_iter()
        .fold(0.0, |max, sample| max.max(sample.abs()))
}

#[test]
fn effects_run_between_the_eq_and_the_gain_of_the_track() {
    let drive = effect(serde_json::json!({ "steps": [{ "type": "drive", "gainDb": 24 }] }));
    let stage = AudioProcessingStageProjection {
        id: "track:voice-1".into(),
        gain_db: -20.0,
        ..Default::default()
    };
    let quiet = Track::new(&[stage], &[drive.clone()]).take(4800);
    let loud = Track::new(&[], &[drive.clone()]).take(4800);
    // Behind the gain, the drive would get a tenth of the level and stay clean.
    for (quiet, loud) in quiet.iter().zip(&loud) {
        assert!((quiet * 10.0 - loud).abs() < 1e-5);
    }

    let mut chain =
        quajs_audio_effects::Chain::new(&drive.spec().unwrap(), Track::RATE, 1, 0, false).unwrap();
    for (sample, tone) in loud.iter().zip(Track::tone()) {
        let mut frame = [tone];
        chain.process_frame(&mut frame, true);
        assert!((sample - frame[0]).abs() < 1e-6);
    }
}

#[test]
fn echoes_outlast_the_source_and_a_cut() {
    let echo = effect(serde_json::json!({
        "steps": [{ "type": "echo", "delayMs": 100, "levelDb": -6, "repeats": 2 }]
    }));
    let mut track = Track::new(&[], &[echo.clone()]);
    track.take(Track::RATE as usize);
    assert!(!track.tail.is_ringing());
    let tail = track.take(Track::RATE as usize);
    assert!(track.tail.is_ringing());
    assert!((9600..12_000).contains(&tail.len()), "{}", tail.len());
    assert!(largest(tail[100..4000].iter().copied()) > 0.1);

    let mut track = Track::new(&[], &[echo]);
    track.take(9600);
    track.tail.cut();
    assert!(largest(track.take(4000)) > 0.1);
    assert!(track.take(48_000).len() < 8000);
}

#[test]
fn noise_ends_with_the_source() {
    let noise = effect(serde_json::json!({
        "steps": [{ "type": "noise", "levelDb": -20, "color": "white" }, { "type": "echo", "delayMs": 300, "levelDb": -60, "repeats": 1 }]
    }));
    let mut track = Track::new(&[], &[noise]);
    track.take(Track::RATE as usize);
    let tail = track.take(12_000);
    assert!(largest(tail[2000..].iter().copied()) < 0.001);
}

#[test]
fn effects_join_change_and_leave_a_playing_track_without_clicks() {
    let filter = |cutoff: f64, options: serde_json::Value| {
        let mut value = serde_json::json!({
            "steps": [{ "type": "lowpass", "frequency": { "param": "cutoff", "from": 100, "to": 8000 }, "order": 2 }],
            "ranges": { "cutoff": [0, 1] },
            "params": { "amount": 1, "cutoff": cutoff },
        });
        let options = options.as_object().unwrap().clone();
        value.as_object_mut().unwrap().extend(options);
        effect(value)
    };
    let tone = Track::tone();
    let mut track = Track::new(&[], &[]);
    let mut out = track.take(4800);
    assert_eq!(out, tone[..4800]);
    track.sync(&[filter(1.0, serde_json::json!({}))]);
    out.extend(track.take(4800));
    track.sync(&[filter(0.0, serde_json::json!({ "durationMs": 100 }))]);
    out.extend(track.take(2400));
    let halfway = largest(out[out.len() - 480..].iter().copied());
    out.extend(track.take(4800));
    let muffled = largest(out[out.len() - 480..].iter().copied());
    assert!(halfway > 0.15 && muffled < 0.03, "{halfway} {muffled}");
    track.sync(&[]);
    out.extend(track.take(4800));
    let at = out.len() - 480;
    assert_eq!(out[at..], tone[at..out.len()]);
    let step = |samples: &[f32]| largest(samples.windows(2).map(|pair| pair[1] - pair[0]));
    assert!(step(&out) < step(&tone) * 1.1);
}

#[test]
fn curves_of_an_effect_begin_with_the_track_and_yield_to_a_value() {
    let gain = |level: f64, automation: serde_json::Value| {
        effect(serde_json::json!({
            "steps": [{ "type": "highshelf", "frequency": 10, "gainDb": { "param": "level", "from": -40, "to": 0 }, "q": 0.7 }],
            "ranges": { "level": [0, 1] },
            "params": { "amount": 1, "level": level },
            "automation": automation,
        }))
    };
    let curve = serde_json::json!([{
        "target": "voice-1", "propertyPath": "level", "curve": { "points": [{ "at": 0, "value": 0 }] }
    }]);
    let mut track = Track::new(&[], &[gain(1.0, curve)]);
    assert!(largest(track.take(9600)[4800..].iter().copied()) < 0.01);
    track.sync(&[gain(1.0, serde_json::json!([]))]);
    assert!(largest(track.take(9600)[4800..].iter().copied()) > 0.2);
}

#[test]
fn a_faster_track_keeps_the_sound_of_its_effect() {
    let filter = effect(serde_json::json!({
        "steps": [{ "type": "lowpass", "frequency": 440, "order": 4 }]
    }));
    let level = |speed| {
        let mut track = Track::at_speed(&[], &[filter.clone()], speed);
        largest(track.take(9600)[4800..].iter().copied())
    };
    // At double speed, 440 Hz are heard as 880 Hz and lie an octave above the cutoff.
    assert!(
        level(2.0) < level(1.0) / 5.0,
        "{} {}",
        level(2.0),
        level(1.0)
    );
}
