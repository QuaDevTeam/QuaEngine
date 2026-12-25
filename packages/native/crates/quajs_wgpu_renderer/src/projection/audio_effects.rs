//! Live effects of a track, as the audio plugin projects them.
use std::collections::BTreeMap;

use quajs_audio_effects::{
    noise_color, EffectSpec, ParamSpec, StepSpec, Value, MAX_STEPS, MAX_TRACK_EFFECTS,
};
use serde::{Deserialize, Serialize};

use super::audio::AudioAutomationProjection;
use super::audio_processing::valid_audio_curve;

const MAX_DURATION_MS: f64 = 600_000.0;
/// Every effect has this parameter: 0 is the clean sound, 1 the treated one.
pub const AMOUNT: &str = "amount";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
pub enum AudioEffectValueProjection {
    Number(f64),
    /// Follows a parameter from its lowest to its highest value.
    Param {
        param: String,
        from: f64,
        to: f64,
    },
    Name(String),
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AudioEffectStepProjection {
    #[serde(rename = "type")]
    pub step_type: String,
    #[serde(flatten)]
    pub fields: BTreeMap<String, AudioEffectValueProjection>,
}

/// Complete enough to be built without the definition of the game.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioEffectProjection {
    pub name: String,
    pub steps: Vec<AudioEffectStepProjection>,
    /// Lowest and highest value of each parameter except `amount`.
    pub ranges: BTreeMap<String, [f64; 2]>,
    /// Current value of each parameter.
    pub params: BTreeMap<String, f64>,
    #[serde(default)]
    pub input_db: f64,
    #[serde(default)]
    pub level_db: f64,
    /// How long a playing track takes to reach `params`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    /// Curves of single parameters, with the name of the parameter as `property_path`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub automation: Vec<AudioAutomationProjection>,
}

impl AudioEffectProjection {
    /// Index of a parameter in the processor. `amount` has none.
    pub fn param_index(&self, name: &str) -> Option<usize> {
        self.ranges.keys().position(|key| key == name)
    }

    /// What the processor is built from, or nothing if it could not run.
    pub fn spec(&self) -> Option<EffectSpec> {
        let params = self
            .ranges
            .iter()
            .map(|(name, [min, max])| {
                Some(ParamSpec {
                    min: *min as f32,
                    max: *max as f32,
                    value: *self.params.get(name)? as f32,
                })
            })
            .collect::<Option<_>>()?;
        let steps = self
            .steps
            .iter()
            .take(MAX_STEPS + 1)
            .map(|step| {
                StepSpec::new(&step.step_type, |field| match step.fields.get(field)? {
                    AudioEffectValueProjection::Number(value) => Some(Value::Fixed(*value as f32)),
                    AudioEffectValueProjection::Param { param, from, to } => Some(Value::Param {
                        index: self.param_index(param)?,
                        from: *from as f32,
                        to: *to as f32,
                    }),
                    AudioEffectValueProjection::Name(name) => noise_color(name).map(Value::Fixed),
                })
            })
            .collect::<Option<_>>()?;
        let spec = EffectSpec {
            params,
            amount: *self.params.get(AMOUNT)? as f32,
            input_db: self.input_db as f32,
            level_db: self.level_db as f32,
            steps,
        };
        spec.is_valid().then_some(spec)
    }
}

/// Bounds the cost and the inputs of the processors before playback.
pub fn valid_audio_effects(effects: &[AudioEffectProjection]) -> bool {
    effects.len() <= MAX_TRACK_EFFECTS
        && effects.iter().all(|effect| {
            !effect.name.is_empty()
                && effect.name.len() <= 64
                && effect.spec().is_some()
                && effect
                    .duration_ms
                    .is_none_or(|value| (0.0..=MAX_DURATION_MS).contains(&value))
                && effect.automation.len() <= 64
                && effect.automation.iter().all(|item| {
                    let range = if item.property_path == AMOUNT {
                        Some(&[0.0, 1.0])
                    } else {
                        effect.ranges.get(&item.property_path)
                    };
                    // Values outside the range of a parameter are limited to it.
                    range.is_some() && valid_audio_curve(&item.curve, -1e6, 1e6)
                })
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn effect() -> serde_json::Value {
        json!({
            "name": "weak-signal",
            "steps": [
                { "type": "lowpass", "frequency": { "param": "signal", "from": 1200, "to": 3400 }, "order": 2 },
                { "type": "noise", "levelDb": -30, "color": "pink" },
            ],
            "ranges": { "signal": [0, 1] },
            "params": { "signal": 0.4, "amount": 1 },
            "inputDb": 0,
            "levelDb": 3,
        })
    }

    fn valid(change: impl FnOnce(&mut serde_json::Value)) -> bool {
        let mut value = effect();
        change(&mut value);
        serde_json::from_value::<AudioEffectProjection>(value)
            .is_ok_and(|effect| valid_audio_effects(&[effect]))
    }

    #[test]
    fn builds_the_processor_from_the_state_of_the_plugin() {
        let effect: AudioEffectProjection = serde_json::from_value(effect()).unwrap();
        let spec = effect.spec().unwrap();
        assert_eq!(spec.level_db, 3.0);
        assert_eq!(spec.params[0].value, 0.4);
        assert_eq!(
            spec.steps[0].fields[0],
            Value::Param {
                index: 0,
                from: 1200.0,
                to: 3400.0
            }
        );
        assert_eq!(
            spec.steps[1].fields,
            [Value::Fixed(-30.0), Value::Fixed(1.0)]
        );
    }

    #[test]
    fn refuses_what_the_processor_cannot_run() {
        assert!(valid(|_| {}));
        assert!(!valid(|value| value["steps"][0]["type"] = json!("pitch")));
        assert!(!valid(
            |value| value["steps"][0]["frequency"]["param"] = json!("other")
        ));
        assert!(!valid(|value| value["steps"][1]["color"] = json!("green")));
        assert!(!valid(|value| value["steps"][1]["levelDb"] = json!(20)));
        assert!(!valid(|value| value["steps"] = json!([])));
        assert!(!valid(|value| value["params"] = json!({ "signal": 1 })));
        assert!(!valid(|value| value["durationMs"] = json!(-1)));
        let curve = |path: &str| json!([{ "target": "v", "propertyPath": path, "curve": { "points": [{ "at": 0, "value": 9 }] } }]);
        assert!(valid(|value| value["automation"] = curve("signal")));
        assert!(valid(|value| value["automation"] = curve("amount")));
        assert!(!valid(|value| value["automation"] = curve("other")));
        let effect: AudioEffectProjection = serde_json::from_value(effect()).unwrap();
        assert!(!valid_audio_effects(&vec![effect; MAX_TRACK_EFFECTS + 1]));
    }
}
