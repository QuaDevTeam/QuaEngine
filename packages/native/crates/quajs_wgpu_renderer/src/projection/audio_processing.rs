use super::audio::{
    AudioAutomationCurveProjection, AudioListenerProjection, AudioProcessingStageProjection,
    AudioSpatialProjection,
};

pub fn valid_audio_spatial(spatial: &AudioSpatialProjection) -> bool {
    matches!(spatial.panning_model.as_str(), "hrtf" | "equalpower")
        && matches!(
            spatial.distance_model.as_str(),
            "linear" | "inverse" | "exponential"
        )
        && range(spatial.x, -100_000.0, 100_000.0)
        && range(spatial.y, -100_000.0, 100_000.0)
        && range(spatial.z, -100_000.0, 100_000.0)
        && range(spatial.orientation_x, -100_000.0, 100_000.0)
        && range(spatial.orientation_y, -100_000.0, 100_000.0)
        && range(spatial.orientation_z, -100_000.0, 100_000.0)
        && range(spatial.ref_distance, 0.0001, 10_000.0)
        && range(spatial.max_distance, spatial.ref_distance, 100_000.0)
        && range(spatial.rolloff_factor, 0.0, 100.0)
        && range(spatial.cone_inner_angle, 0.0, 360.0)
        && range(spatial.cone_outer_angle, 0.0, 360.0)
        && range(spatial.cone_outer_gain, 0.0, 1.0)
        && spatial.room.as_ref().is_none_or(|room| {
            range(room.size_meters, 1.0, 60.0)
                && range(room.decay_ms, 50.0, 8_000.0)
                && range(room.damping, 0.0, 1.0)
                && range(room.level, 0.0, 1.0)
        })
}

pub fn valid_audio_listener(listener: &AudioListenerProjection) -> bool {
    [
        listener.position_x,
        listener.position_y,
        listener.position_z,
        listener.forward_x,
        listener.forward_y,
        listener.forward_z,
        listener.up_x,
        listener.up_y,
        listener.up_z,
    ]
    .iter()
    .all(|v| range(*v, -100_000.0, 100_000.0))
}

/// Bounds both DSP cost and coefficient inputs before resource loading/playback.
pub fn valid_audio_processing(stages: &[AudioProcessingStageProjection]) -> bool {
    stages.len() <= 3
        && stages.iter().all(|stage| {
            !stage.id.is_empty()
                && stage.id.len() <= 256
                && range(stage.gain_db, -120.0, 120.0)
                && stage.eq.len() <= 16
                && stage.eq.iter().all(|band| {
                    matches!(
                        band.band_type.as_deref().unwrap_or("peaking"),
                        "lowpass"
                            | "highpass"
                            | "bandpass"
                            | "lowshelf"
                            | "highshelf"
                            | "peaking"
                            | "notch"
                            | "allpass"
                    ) && range(band.frequency, 0.0, 192_000.0)
                        && band.gain_db.is_none_or(|v| range(v, -120.0, 120.0))
                        && band.q.is_none_or(|v| range(v, 0.0, 1000.0))
                        && band.detune.is_none_or(|v| range(v, -4800.0, 4800.0))
                })
                && stage.automation.len() <= 64
                && stage.automation.iter().all(|item| {
                    let limits = if item.property_path == "gainDb" {
                        Some((-120.0, 120.0))
                    } else {
                        eq_property(&item.property_path)
                            .filter(|(i, _)| *i < stage.eq.len())
                            .map(|(_, prop)| match prop {
                                "frequency" => (0.0, 192_000.0),
                                "q" => (0.0, 1000.0),
                                "detune" => (-4800.0, 4800.0),
                                _ => (-120.0, 120.0),
                            })
                    };
                    let Some((min, max)) = limits else {
                        return false;
                    };
                    valid_audio_curve(&item.curve, min, max)
                })
        })
}

pub(super) fn valid_audio_curve(
    curve: &AudioAutomationCurveProjection,
    min: f64,
    max: f64,
) -> bool {
    let points = &curve.points;
    points.last().is_some_and(|last| {
        points.len() <= 1024
            && points.iter().all(|p| {
                range(p.at, 0.0, 86_400_000.0)
                    && range(p.value, min, max)
                    && p.easing.as_ref().is_none_or(|s| s.len() <= 128)
            })
            && points.windows(2).all(|p| p[0].at < p[1].at)
            && curve
                .duration
                .is_none_or(|v| range(v, last.at, 86_400_000.0))
    })
}

pub fn eq_property(path: &str) -> Option<(usize, &str)> {
    let (index, property) = path.strip_prefix("eq[")?.split_once("].")?;
    if !matches!(property, "frequency" | "gainDb" | "q" | "detune") {
        return None;
    }
    Some((index.parse().ok()?, property))
}

fn range(value: f64, min: f64, max: f64) -> bool {
    value.is_finite() && (min..=max).contains(&value)
}
