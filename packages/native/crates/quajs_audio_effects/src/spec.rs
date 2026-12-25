//! What a chain is built from. The TypeScript package `@quajs/audio-effects` checks the
//! same step names, fields and limits for authors; its tests compare both tables.

pub const MAX_STEPS: usize = 16;
pub const MAX_PARAMS: usize = 8;
pub const MAX_CHANNELS: usize = 8;
pub const MAX_GAIN_DB: f32 = 40.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepKind {
    Highpass,
    Lowpass,
    Bandpass,
    Notch,
    Peaking,
    Lowshelf,
    Highshelf,
    Compress,
    Drive,
    Crush,
    Wow,
    Echo,
    Noise,
    Dropout,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Field {
    pub name: &'static str,
    pub min: f32,
    pub max: f32,
    /// Shapes the memory of the step, so it cannot follow a parameter.
    pub fixed: bool,
}

const fn field(name: &'static str, min: f32, max: f32) -> Field {
    Field {
        name,
        min,
        max,
        fixed: false,
    }
}

const fn fixed(name: &'static str, min: f32, max: f32) -> Field {
    Field {
        name,
        min,
        max,
        fixed: true,
    }
}

const FREQUENCY: Field = field("frequency", 10.0, 20_000.0);
const GAIN: Field = field("gainDb", -MAX_GAIN_DB, MAX_GAIN_DB);
const Q: Field = field("q", 0.1, 20.0);
const CUT: &[Field] = &[FREQUENCY, fixed("order", 2.0, 4.0)];
const BAND: &[Field] = &[FREQUENCY, Q];
const BELL: &[Field] = &[FREQUENCY, GAIN, Q];

/// Name and fields of every step, in the order in which values are passed.
pub const STEPS: [(&str, StepKind, &[Field]); 14] = [
    ("highpass", StepKind::Highpass, CUT),
    ("lowpass", StepKind::Lowpass, CUT),
    ("bandpass", StepKind::Bandpass, BAND),
    ("notch", StepKind::Notch, BAND),
    ("peaking", StepKind::Peaking, BELL),
    ("lowshelf", StepKind::Lowshelf, BELL),
    ("highshelf", StepKind::Highshelf, BELL),
    (
        "compress",
        StepKind::Compress,
        &[
            field("thresholdDb", -60.0, 0.0),
            field("ratio", 1.0, 20.0),
            field("attackMs", 0.01, 2000.0),
            field("releaseMs", 0.01, 9000.0),
        ],
    ),
    ("drive", StepKind::Drive, &[field("gainDb", 0.0, 40.0)]),
    (
        "crush",
        StepKind::Crush,
        &[
            field("bits", 1.0, 24.0),
            field("sampleRate", 500.0, 48_000.0),
        ],
    ),
    (
        "wow",
        StepKind::Wow,
        &[field("rateHz", 0.1, 20.0), field("depth", 0.0, 1.0)],
    ),
    (
        "echo",
        StepKind::Echo,
        &[
            fixed("delayMs", 1.0, 5000.0),
            field("levelDb", -60.0, 0.0),
            fixed("repeats", 1.0, 8.0),
        ],
    ),
    (
        "noise",
        StepKind::Noise,
        &[field("levelDb", -80.0, 0.0), fixed("color", 0.0, 2.0)],
    ),
    (
        "dropout",
        StepKind::Dropout,
        &[field("amount", 0.0, 1.0), field("lengthMs", 5.0, 2000.0)],
    ),
];

/// Position of a noise color in the `color` field.
pub fn noise_color(name: &str) -> Option<f32> {
    ["white", "pink", "brown"]
        .iter()
        .position(|color| *color == name)
        .map(|index| index as f32)
}

/// A field of a step: a number, or a range that follows a parameter from its lowest
/// to its highest value.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Value {
    Fixed(f32),
    Param { index: usize, from: f32, to: f32 },
}

#[derive(Clone, Debug, PartialEq)]
pub struct StepSpec {
    pub kind: StepKind,
    /// One value per field of [`STEPS`].
    pub fields: Vec<Value>,
}

impl StepSpec {
    /// Look up a step by name. `read` returns the value of a field.
    pub fn new(name: &str, mut read: impl FnMut(&str) -> Option<Value>) -> Option<Self> {
        let (_, kind, fields) = STEPS.iter().find(|(step, _, _)| *step == name)?;
        Some(Self {
            kind: *kind,
            fields: fields
                .iter()
                .map(|field| read(field.name))
                .collect::<Option<_>>()?,
        })
    }

    fn is_valid(&self, params: usize) -> bool {
        let Some((_, _, fields)) = STEPS.iter().find(|(_, kind, _)| *kind == self.kind) else {
            return false;
        };
        fields.len() == self.fields.len()
            && fields.iter().zip(&self.fields).all(|(field, value)| {
                let in_range = |v: f32| (field.min..=field.max).contains(&v);
                match *value {
                    Value::Fixed(v) => in_range(v),
                    Value::Param { index, from, to } => {
                        !field.fixed && index < params && in_range(from) && in_range(to)
                    }
                }
            })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ParamSpec {
    pub min: f32,
    pub max: f32,
    pub value: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EffectSpec {
    pub params: Vec<ParamSpec>,
    /// 0 is the clean sound, 1 the treated one.
    pub amount: f32,
    /// Gain before the steps, taken off again after them.
    pub input_db: f32,
    pub level_db: f32,
    pub steps: Vec<StepSpec>,
}

impl EffectSpec {
    /// Read `inputDb, levelDb, amount, count, (min, max, value)*, count, (step, (param, from, to)*)*`
    /// as `packAudioLiveEffect` of `@quajs/audio-effects` writes it. A fixed value has the
    /// parameter -1.
    pub fn read(numbers: &mut impl Iterator<Item = f64>) -> Option<Self> {
        let mut next = || numbers.next().map(|number| number as f32);
        let (input_db, level_db, amount) = (next()?, next()?, next()?);
        let params = (0..next()? as usize)
            .map(|_| {
                Some(ParamSpec {
                    min: next()?,
                    max: next()?,
                    value: next()?,
                })
            })
            .collect::<Option<_>>()?;
        let steps = (0..next()? as usize)
            .map(|_| {
                let (_, kind, fields) = STEPS.get(next()? as usize)?;
                let fields = fields
                    .iter()
                    .map(|_| {
                        let (param, from, to) = (next()?, next()?, next()?);
                        Some(if param < 0.0 {
                            Value::Fixed(from)
                        } else {
                            Value::Param {
                                index: param as usize,
                                from,
                                to,
                            }
                        })
                    })
                    .collect::<Option<_>>()?;
                Some(StepSpec {
                    kind: *kind,
                    fields,
                })
            })
            .collect::<Option<_>>()?;
        Some(Self {
            params,
            amount,
            input_db,
            level_db,
            steps,
        })
    }

    /// Whether the same processor can run both. Values may differ.
    pub fn has_same_structure(&self, other: &Self) -> bool {
        self.steps == other.steps
            && self.input_db == other.input_db
            && self.level_db == other.level_db
            && self.params.len() == other.params.len()
            && self
                .params
                .iter()
                .zip(&other.params)
                .all(|(a, b)| a.min == b.min && a.max == b.max)
    }

    pub fn is_valid(&self) -> bool {
        !self.steps.is_empty()
            && self.steps.len() <= MAX_STEPS
            && self.params.len() <= MAX_PARAMS
            && (0.0..=1.0).contains(&self.amount)
            && self.input_db.abs() <= MAX_GAIN_DB
            && self.level_db.abs() <= MAX_GAIN_DB
            && self.params.iter().all(|param| {
                param.min.is_finite()
                    && param.max.is_finite()
                    && param.min < param.max
                    && (param.min..=param.max).contains(&param.value)
            })
            && self
                .steps
                .iter()
                .all(|step| step.is_valid(self.params.len()))
    }
}
