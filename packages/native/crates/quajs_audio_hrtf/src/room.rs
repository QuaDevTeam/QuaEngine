//! Room acoustics around the listener: six first-order wall reflections and a
//! diffuse eight-line feedback delay network.
//!
//! `packages/plugins/audio/src/room.ts` runs the same algorithm on one impulse to
//! build the Web convolution response. Change both together; their tests share
//! one table of expected energies.

const SPEED_OF_SOUND_MPS: f64 = 343.0;
const LINES: usize = 8;
const LINE_MS: [f64; LINES] = [19.1, 23.3, 29.7, 34.1, 37.9, 41.3, 47.7, 53.9];
const LEFT_SIGNS: [f64; LINES] = [1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0];
const RIGHT_SIGNS: [f64; LINES] = [1.0, 1.0, -1.0, -1.0, 1.0, 1.0, -1.0, -1.0];
const MAX_SIZE_M: f64 = 60.0;
const MAX_LINE_SCALE: f64 = 1.9;
/// Below about -80 dBFS nothing of the tail is left to hear.
const SILENCE: f64 = 1e-4;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoomParams {
    /// Longest side in meters.
    pub size_m: f64,
    /// Time for the tail to fall by 60 dB, in seconds.
    pub decay_s: f64,
    /// High-frequency absorption, 0 (tiles) to 1 (heavy curtains).
    pub damping: f64,
    /// Wet amplitude, 0 to 1.
    pub level: f64,
}

impl RoomParams {
    pub fn new(size_m: f64, decay_s: f64, damping: f64, level: f64) -> Self {
        Self {
            size_m: finite(size_m, 5.0).clamp(1.0, MAX_SIZE_M),
            decay_s: finite(decay_s, 0.4).clamp(0.05, 8.0),
            damping: finite(damping, 0.5).clamp(0.0, 1.0),
            level: finite(level, 0.0).clamp(0.0, 1.0),
        }
    }

    fn same_space(&self, other: &Self) -> bool {
        self.size_m == other.size_m
            && self.decay_s == other.decay_s
            && self.damping == other.damping
    }
}

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct Reflection {
    delay: [usize; 2],
    gain: [f64; 2],
}

#[derive(Clone, Debug)]
pub(crate) struct RoomDsp {
    sample_rate: f64,
    params: RoomParams,
    input: Vec<f32>,
    input_write: usize,
    reflections: [Reflection; 6],
    early_low: [f64; 2],
    late_tap: usize,
    longest_path: usize,
    lines: Vec<f32>,
    line_stride: usize,
    line_write: usize,
    line_delay: [usize; LINES],
    line_gain: [f64; LINES],
    line_low: [f64; LINES],
    late_gain: f64,
    absorb: f64,
    wet: f64,
    target_wet: f64,
    /// A different space waits here until the current one has faded out.
    pending: Option<RoomParams>,
    envelope: f64,
    /// Frames until the last audible input has reached every wall and line.
    travelling: usize,
}

impl RoomDsp {
    pub fn new(sample_rate: f64, params: RoomParams) -> Self {
        let seconds = |s: f64| (s * sample_rate).ceil() as usize + 64;
        let input_len = seconds(1.16 * MAX_SIZE_M / SPEED_OF_SOUND_MPS).next_power_of_two();
        let line_stride = seconds(LINE_MS[LINES - 1] * MAX_LINE_SCALE / 1000.0).next_power_of_two();
        let mut room = Self {
            sample_rate,
            params,
            input: vec![0.0; input_len],
            input_write: 0,
            reflections: [Reflection::default(); 6],
            early_low: [0.0; 2],
            late_tap: 0,
            longest_path: 0,
            lines: vec![0.0; line_stride * LINES],
            line_stride,
            line_write: 0,
            line_delay: [1; LINES],
            line_gain: [0.0; LINES],
            line_low: [0.0; LINES],
            late_gain: 0.0,
            absorb: 0.0,
            wet: 0.0,
            target_wet: 0.0,
            pending: None,
            envelope: 0.0,
            travelling: 0,
        };
        room.configure(params);
        room
    }

    /// Move to `params`, with `send` as the part of the source that reaches the room.
    pub fn update(&mut self, params: Option<RoomParams>, send: f64) {
        let Some(params) = params else {
            self.pending = None;
            self.target_wet = 0.0;
            return;
        };
        if params.same_space(&self.params) {
            self.pending = None;
            self.params = params;
        } else if self.is_silent() && self.wet <= SILENCE {
            self.pending = None;
            self.configure(params);
        } else {
            self.pending = Some(params);
        }
        self.target_wet = if self.pending.is_some() {
            0.0
        } else {
            params.level * send
        };
        if let Some(pending) = &mut self.pending {
            pending.level = params.level * send;
        }
    }

    /// Start at the target level, for a source that has not played yet.
    pub fn settle(&mut self) {
        self.wet = self.target_wet;
    }

    pub fn is_silent(&self) -> bool {
        let muted = self.wet.max(self.target_wet) <= SILENCE;
        self.envelope < SILENCE && (muted || self.travelling == 0)
    }

    /// Longest time the tail can stay audible after the source ends.
    pub fn tail_frames(&self) -> usize {
        let path = 1.16 * self.params.size_m / SPEED_OF_SOUND_MPS;
        ((self.params.decay_s + path) * self.sample_rate) as usize
    }

    pub fn reset(&mut self) {
        self.input.fill(0.0);
        self.lines.fill(0.0);
        self.early_low = [0.0; 2];
        self.line_low = [0.0; LINES];
        self.envelope = 0.0;
        self.travelling = 0;
    }

    fn configure(&mut self, params: RoomParams) {
        self.params = params;
        let size = params.size_m;
        let height = (0.45 * size).clamp(2.4, 12.0);
        let samples = |meters: f64| meters / SPEED_OF_SOUND_MPS * self.sample_rate;
        // Path there and back, far-ear lag in milliseconds, and gain per ear. The
        // listener stands off-center so that no two walls answer together.
        let walls: [(f64, [f64; 2], [f64; 2]); 6] = [
            (1.16 * size, [0.0, 0.65], [1.0, 0.35]),
            (0.84 * size, [0.65, 0.0], [0.35, 1.0]),
            (0.63 * size, [0.0, 0.11], [0.75, 0.75]),
            (0.87 * size, [0.17, 0.0], [0.6, 0.6]),
            (1.1 * height, [0.0, 0.07], [0.7, 0.7]),
            (0.9 * height, [0.05, 0.0], [0.7, 0.7]),
        ];
        let reflectivity = 1.0 - 0.5 * params.damping;
        for (reflection, (path, lag_ms, ears)) in self.reflections.iter_mut().zip(walls) {
            for ear in 0..2 {
                reflection.delay[ear] =
                    (samples(path) + lag_ms[ear] / 1000.0 * self.sample_rate).round() as usize;
                reflection.gain[ear] = reflectivity * ears[ear] / path.max(1.0);
            }
        }
        self.late_tap = samples(0.9 * size).round() as usize;
        self.absorb = 0.75 * params.damping;
        let scale = (size / 8.0).sqrt().clamp(0.45, MAX_LINE_SCALE);
        let mut energy = 0.0;
        for (line, base_ms) in LINE_MS.iter().enumerate() {
            let seconds = base_ms * scale / 1000.0;
            self.line_delay[line] = (seconds * self.sample_rate).round().max(1.0) as usize;
            self.line_gain[line] = 10.0_f64.powf(-3.0 * seconds / params.decay_s);
            energy += self.line_gain[line].powi(2) / LINES as f64;
        }
        self.longest_path = self
            .reflections
            .iter()
            .flat_map(|reflection| reflection.delay)
            .chain(self.line_delay.iter().map(|delay| self.late_tap + delay))
            .max()
            .unwrap_or(0);
        // A longer tail holds more energy, so it gets less gain.
        self.late_gain = 0.6 * (1.0 - energy).max(0.0).sqrt();
        self.reset();
    }

    #[inline]
    pub fn process(&mut self, mono: f64, smooth: f64) -> [f64; 2] {
        self.wet += (self.target_wet - self.wet) * smooth;
        if self.wet <= SILENCE {
            if let Some(next) = self.pending.take() {
                self.configure(next);
                self.target_wet = next.level;
            }
        }
        self.travelling = if mono.abs() > SILENCE {
            self.longest_path
        } else {
            self.travelling.saturating_sub(1)
        };
        let mask = self.input.len() - 1;
        self.input[self.input_write] = mono as f32;
        let tap = |delay: usize| {
            f64::from(self.input[self.input_write.wrapping_sub(delay.min(mask)) & mask])
        };

        let mut out = [0.0; 2];
        for ear in 0..2 {
            let mut sum = 0.0;
            for reflection in &self.reflections {
                sum += reflection.gain[ear] * tap(reflection.delay[ear]);
            }
            self.early_low[ear] += (sum - self.early_low[ear]) * (1.0 - 0.6 * self.absorb);
            out[ear] = self.early_low[ear];
        }

        let line_mask = self.line_stride - 1;
        let feed = tap(self.late_tap) / (LINES as f64).sqrt();
        let mut sum = 0.0;
        for line in 0..LINES {
            let read = self.line_write.wrapping_sub(self.line_delay[line]) & line_mask;
            let value = f64::from(self.lines[line * self.line_stride + read]);
            self.line_low[line] += (value - self.line_low[line]) * (1.0 - self.absorb);
            sum += self.line_low[line];
        }
        let mix = sum * 2.0 / LINES as f64;
        for line in 0..LINES {
            let value = self.line_low[line];
            out[0] += LEFT_SIGNS[line] * value * self.late_gain;
            out[1] += RIGHT_SIGNS[line] * value * self.late_gain;
            let next = feed + (value - mix) * self.line_gain[line];
            self.lines[line * self.line_stride + self.line_write] =
                if next.is_finite() { next as f32 } else { 0.0 };
        }
        self.input_write = (self.input_write + 1) & mask;
        self.line_write = (self.line_write + 1) & line_mask;

        let out = [out[0] * self.wet, out[1] * self.wet];
        // Hold for tens of milliseconds, so a gap between reflections is not the end.
        self.envelope = (self.envelope * 0.9998).max(out[0].abs()).max(out[1].abs());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn impulse(params: RoomParams, frames: usize) -> Vec<[f64; 2]> {
        let mut room = RoomDsp::new(48_000.0, params);
        room.update(Some(params), 1.0);
        room.settle();
        (0..frames)
            .map(|frame| room.process(if frame == 0 { 1.0 } else { 0.0 }, 0.01))
            .collect()
    }

    fn energy_db(response: &[[f64; 2]], from_ms: usize, to_ms: usize) -> [f64; 2] {
        let mut sum = [0.0; 2];
        for frame in &response[from_ms * 48..to_ms * 48] {
            sum[0] += frame[0].powi(2);
            sum[1] += frame[1].powi(2);
        }
        sum.map(|value| 10.0 * (value + 1e-20).log10())
    }

    /// The same table is in `packages/plugins/audio/test/audio-room.test.ts`.
    #[test]
    fn response_matches_the_web_impulse_table() {
        let response = impulse(RoomParams::new(5.0, 0.4, 0.5, 1.0), 48 * 420);
        let table = [
            (0, 10, -10.83, -10.83),
            (10, 14, -20.15, -15.70),
            (14, 40, -13.20, -14.14),
            (40, 80, -10.82, -10.78),
            (80, 160, -19.85, -20.17),
            (160, 320, -34.09, -34.26),
        ];
        for (from, to, left, right) in table {
            let actual = energy_db(&response, from, to);
            assert!(
                (actual[0] - left).abs() < 0.05 && (actual[1] - right).abs() < 0.05,
                "{from}-{to} ms: {actual:?}, expected [{left}, {right}]"
            );
        }
    }

    #[test]
    fn tail_falls_by_the_authored_decay_time() {
        for decay in [0.4, 1.5] {
            let response = impulse(RoomParams::new(8.0, decay, 0.0, 1.0), 48 * 1700);
            let early = energy_db(&response, 100, 150)[0];
            let step = (decay * 500.0) as usize;
            let late = energy_db(&response, 100 + step, 150 + step)[0];
            assert!(
                (early - late - 30.0).abs() < 4.0,
                "half the decay time must take about 30 dB: {early:.1} to {late:.1}"
            );
        }
    }

    #[test]
    fn ears_get_different_tails_of_similar_strength() {
        let response = impulse(RoomParams::new(12.0, 1.0, 0.3, 1.0), 48 * 600);
        let late = &response[48 * 100..];
        let cross: f64 = late.iter().map(|f| f[0] * f[1]).sum();
        let left: f64 = late.iter().map(|f| f[0] * f[0]).sum();
        let right: f64 = late.iter().map(|f| f[1] * f[1]).sum();
        assert!((cross / (left * right).sqrt()).abs() < 0.35);
        assert!((10.0 * (left / right).log10()).abs() < 2.0);
    }

    #[test]
    fn a_new_space_waits_until_the_old_one_has_faded() {
        let first = RoomParams::new(4.0, 0.3, 0.5, 0.4);
        let second = RoomParams::new(20.0, 2.0, 0.2, 0.5);
        let mut room = RoomDsp::new(48_000.0, first);
        room.update(Some(first), 1.0);
        room.settle();
        let tone = |i: usize| (i as f64 * 0.05).sin();
        let mut previous = [0.0; 2];
        let mut step: f64 = 0.0;
        for i in 0..48_000 {
            if i == 12_000 {
                room.update(Some(second), 1.0);
                assert_eq!(room.params, first);
            }
            let out = room.process(tone(i), 1.0 / 576.0);
            if i > 11_000 {
                step = step.max((out[0] - previous[0]).abs());
            }
            previous = out;
        }
        assert!(room.params.same_space(&second));
        assert!((room.wet - 0.5).abs() < 0.01);
        assert!(step < 0.08, "switching rooms must not click: {step}");
    }

    #[test]
    fn invalid_numbers_fall_back_to_a_bounded_room() {
        let params = RoomParams::new(f64::NAN, f64::INFINITY, -3.0, 9.0);
        assert_eq!(params, RoomParams::new(5.0, 0.4, 0.0, 1.0));
        assert!(impulse(params, 48_000).iter().all(|f| f[0].is_finite()));
    }

    #[test]
    fn a_click_still_on_its_way_to_the_walls_is_not_silence() {
        let hall = RoomParams::new(26.0, 1.9, 0.35, 0.6);
        let mut room = RoomDsp::new(48_000.0, hall);
        room.update(Some(hall), 1.0);
        room.settle();
        assert!(room.is_silent());
        assert_eq!(room.process(1.0, 0.01), [0.0; 2]);
        assert!(!room.is_silent());
        for _ in 0..200_000 {
            room.process(0.0, 0.01);
        }
        assert!(room.is_silent());
    }
}
