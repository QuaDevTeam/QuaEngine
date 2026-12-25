//! Live effects of one track, from the projection to the shared rack.
use quajs_audio_effects::{hash_name, Curve, TrackEffect};
use quajs_wgpu_renderer::projection::audio::AudioAutomationCurveProjection;
use quajs_wgpu_renderer::projection::audio_effects::AudioEffectProjection;

use super::dsp::curve_value;

pub(super) type EffectControls = quajs_audio_effects::EffectControls<EffectCurve>;
pub(super) type EffectRack = quajs_audio_effects::EffectRack<EffectCurve>;

#[derive(PartialEq)]
pub(super) struct EffectCurve(AudioAutomationCurveProjection);

impl Curve for EffectCurve {
    fn value(&self, elapsed_ms: f64) -> Option<f32> {
        curve_value(&self.0, elapsed_ms, false).map(|value| value as f32)
    }
}

/// Bring the effects to the state of the track.
pub(super) fn sync_effects(
    controls: &EffectControls,
    track_id: &str,
    effects: &[AudioEffectProjection],
    speed: f32,
) {
    let effects = effects.iter().filter_map(track_effect).collect();
    controls.sync(hash_name(track_id), effects, speed);
}

fn track_effect(effect: &AudioEffectProjection) -> Option<TrackEffect<EffectCurve>> {
    Some(TrackEffect {
        name: hash_name(&effect.name),
        spec: effect.spec()?,
        seconds: effect.duration_ms.unwrap_or(0.0) as f32 / 1000.0,
        curves: effect
            .automation
            .iter()
            .map(|item| {
                let param = effect.param_index(&item.property_path);
                (param, EffectCurve(item.curve.clone()))
            })
            .collect(),
    })
}
