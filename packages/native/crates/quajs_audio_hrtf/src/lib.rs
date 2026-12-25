//! Cleanroom structural binaural HRTF DSP engine for QuaEngine.
//!
//! Implements a zero-dependency, real-time structural HRTF model (Brown & Duda
//! spherical-head diffraction + Woodworth-Schlosberg fractional-sample ITD +
//! elevation/front-back pinna spectral cues + Web Audio compatible distance
//! attenuation and directional source cones), air absorption, and an optional room.
//!
//! The ear filters are equalized to a source straight ahead, so a centered voice
//! keeps its level and tone and only its direction adds color. Processing does not
//! allocate, except once when a track first enters a room.

mod room;

pub use room::RoomParams;

use room::RoomDsp;
use std::f64::consts::{FRAC_PI_2, PI, TAU};

const HEAD_RADIUS_M: f64 = 0.0875;
const SPEED_OF_SOUND_MPS: f64 = 343.0;
const DELAY_BUF_LEN: usize = 256;
const DELAY_BUF_MASK: usize = DELAY_BUF_LEN - 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum PanningModel {
    #[default]
    Hrtf,
    EqualPower,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum DistanceModel {
    Linear,
    #[default]
    Inverse,
    Exponential,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ListenerParams {
    pub position: [f64; 3],
    pub forward: [f64; 3],
    pub up: [f64; 3],
}

impl Default for ListenerParams {
    fn default() -> Self {
        Self {
            position: [0.0, 0.0, 0.0],
            forward: [0.0, 0.0, -1.0],
            up: [0.0, 1.0, 0.0],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpatialParams {
    pub enabled: bool,
    pub panning_model: PanningModel,
    pub distance_model: DistanceModel,
    pub position: [f64; 3],
    pub orientation: [f64; 3],
    pub ref_distance: f64,
    pub max_distance: f64,
    pub rolloff_factor: f64,
    pub cone_inner_angle: f64,
    pub cone_outer_angle: f64,
    pub cone_outer_gain: f64,
    pub baked_binaural: bool,
    pub room: Option<RoomParams>,
}

impl Default for SpatialParams {
    fn default() -> Self {
        Self {
            enabled: false,
            panning_model: PanningModel::Hrtf,
            distance_model: DistanceModel::Inverse,
            position: [0.0, 0.0, -1.0],
            orientation: [0.0, 0.0, 1.0],
            ref_distance: 1.0,
            max_distance: 10_000.0,
            rolloff_factor: 1.0,
            cone_inner_angle: 360.0,
            cone_outer_angle: 360.0,
            cone_outer_gain: 0.0,
            baked_binaural: false,
            room: None,
        }
    }
}

impl ListenerParams {
    /// Read `[position, forward, up]` as nine values.
    pub fn from_packed(values: &[f64]) -> Option<Self> {
        let v: &[f64; 9] = values.try_into().ok()?;
        v.iter().all(|value| value.is_finite()).then_some(Self {
            position: [v[0], v[1], v[2]],
            forward: [v[3], v[4], v[5]],
            up: [v[6], v[7], v[8]],
        })
    }
}

impl SpatialParams {
    /// Read the flat form in which the Godot and Unity hosts pass a source:
    /// `[enabled, equal power, distance model (0 linear, 1 inverse, 2 exponential),
    /// x, y, z, orientation x, y, z, reference distance, maximum distance, rolloff,
    /// inner angle, outer angle, outer gain, baked binaural,
    /// room size in m, room decay in ms, room damping, room level]`.
    /// A room level of 0 stands for no room.
    pub fn from_packed(values: &[f64]) -> Option<Self> {
        let v: &[f64; 20] = values.try_into().ok()?;
        if !v.iter().all(|value| value.is_finite()) {
            return None;
        }
        let ref_distance = v[9].max(0.001);
        Some(Self {
            enabled: v[0] > 0.5,
            panning_model: if v[1] > 0.5 {
                PanningModel::EqualPower
            } else {
                PanningModel::Hrtf
            },
            distance_model: match v[2] as i32 {
                0 => DistanceModel::Linear,
                2 => DistanceModel::Exponential,
                _ => DistanceModel::Inverse,
            },
            position: [v[3], v[4], v[5]],
            orientation: [v[6], v[7], v[8]],
            ref_distance,
            max_distance: v[10].max(ref_distance),
            rolloff_factor: v[11].max(0.0),
            cone_inner_angle: v[12].clamp(0.0, 360.0),
            cone_outer_angle: v[13].clamp(0.0, 360.0),
            cone_outer_gain: v[14].clamp(0.0, 1.0),
            baked_binaural: v[15] > 0.5,
            room: (v[19] > 0.0).then(|| RoomParams::new(v[16], v[17] / 1000.0, v[18], v[19])),
        })
    }

    /// Helper for polar coordinates matching Web Audio right-handed space
    /// (`azimuth_deg`: 0 front, -90 left, +90 right, +/-180 back).
    pub fn from_polar(azimuth_deg: f64, elevation_deg: f64, distance: f64) -> Self {
        let az = azimuth_deg.to_radians();
        let el = elevation_deg.clamp(-90.0, 90.0).to_radians();
        let r = distance.max(0.01);
        let cos_el = el.cos();
        Self {
            enabled: true,
            position: [r * cos_el * az.sin(), r * el.sin(), -r * cos_el * az.cos()],
            ..Self::default()
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct FirstOrderFilter {
    b0: f64,
    b1: f64,
    a1: f64,
    x1: f64,
    y1: f64,
}

impl FirstOrderFilter {
    fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            a1: 0.0,
            x1: 0.0,
            y1: 0.0,
        }
    }

    /// Brown & Duda (1998) spherical head shadow transfer function:
    /// `H(s) = (alpha * s + w0) / (s + w0)` discretized via bilinear transform.
    fn set_head_shadow(&mut self, alpha: f64, sample_rate: f64) {
        let w0 = 2.0 * SPEED_OF_SOUND_MPS / HEAD_RADIUS_M;
        let k = 2.0 * sample_rate;
        let inv_a0 = 1.0 / (k + w0);
        self.b0 = (alpha * k + w0) * inv_a0;
        self.b1 = (w0 - alpha * k) * inv_a0;
        self.a1 = (w0 - k) * inv_a0;
    }

    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.b1 * self.x1 - self.a1 * self.y1;
        self.x1 = x;
        self.y1 = if y.is_finite() { y } else { 0.0 };
        self.y1
    }

    fn reset(&mut self) {
        self.x1 = 0.0;
        self.y1 = 0.0;
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct BiquadFilter {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl BiquadFilter {
    fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn set_high_shelf(&mut self, freq: f64, gain_db: f64, sample_rate: f64) {
        let f = freq.clamp(40.0, sample_rate * 0.45);
        let a_amp = 10.0_f64.powf(gain_db / 40.0);
        let w = TAU * f / sample_rate;
        let (s, c) = w.sin_cos();
        let alpha = s * 0.5 * 2.0_f64.sqrt();
        let two_sqrt_a_alpha = 2.0 * a_amp.sqrt() * alpha;

        let b0 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * c + two_sqrt_a_alpha);
        let b1 = -2.0 * a_amp * ((a_amp - 1.0) + (a_amp + 1.0) * c);
        let b2 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * c - two_sqrt_a_alpha);
        let a0 = (a_amp + 1.0) - (a_amp - 1.0) * c + two_sqrt_a_alpha;
        let a1 = 2.0 * ((a_amp - 1.0) - (a_amp + 1.0) * c);
        let a2 = (a_amp + 1.0) - (a_amp - 1.0) * c - two_sqrt_a_alpha;

        let inv = 1.0 / a0;
        self.b0 = b0 * inv;
        self.b1 = b1 * inv;
        self.b2 = b2 * inv;
        self.a1 = a1 * inv;
        self.a2 = a2 * inv;
    }

    fn set_peaking(&mut self, freq: f64, q: f64, gain_db: f64, sample_rate: f64) {
        let f = freq.clamp(40.0, sample_rate * 0.45);
        let a_amp = 10.0_f64.powf(gain_db / 40.0);
        let w = TAU * f / sample_rate;
        let (s, c) = w.sin_cos();
        let alpha = s / (2.0 * q.max(0.25));

        let b0 = 1.0 + alpha * a_amp;
        let b1 = -2.0 * c;
        let b2 = 1.0 - alpha * a_amp;
        let a0 = 1.0 + alpha / a_amp;
        let a1 = -2.0 * c;
        let a2 = 1.0 - alpha / a_amp;

        let inv = 1.0 / a0;
        self.b0 = b0 * inv;
        self.b1 = b1 * inv;
        self.b2 = b2 * inv;
        self.a1 = a1 * inv;
        self.a2 = a2 * inv;
    }

    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        if y.is_finite() {
            y
        } else {
            0.0
        }
    }

    fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

#[derive(Clone, Debug)]
struct EarDsp {
    delay_buf: [f64; DELAY_BUF_LEN],
    write_idx: usize,
    current_delay: f64,
    target_delay: f64,
    current_gain: f64,
    target_gain: f64,
    head_shadow: FirstOrderFilter,
    front_back_shelf: BiquadFilter,
    pinna_notch: BiquadFilter,
    concha_peak: BiquadFilter,
}

impl EarDsp {
    fn new() -> Self {
        Self {
            delay_buf: [0.0; DELAY_BUF_LEN],
            write_idx: 0,
            current_delay: 0.0,
            target_delay: 0.0,
            current_gain: 1.0,
            target_gain: 1.0,
            head_shadow: FirstOrderFilter::identity(),
            front_back_shelf: BiquadFilter::identity(),
            pinna_notch: BiquadFilter::identity(),
            concha_peak: BiquadFilter::identity(),
        }
    }

    fn reset(&mut self) {
        self.delay_buf.fill(0.0);
        self.write_idx = 0;
        self.head_shadow.reset();
        self.front_back_shelf.reset();
        self.pinna_notch.reset();
        self.concha_peak.reset();
    }

    #[inline]
    fn write_and_read_delayed(&mut self, x: f64, smooth: f64) -> f64 {
        self.delay_buf[self.write_idx] = x;
        self.current_delay += (self.target_delay - self.current_delay) * smooth;
        let delay = self.current_delay.clamp(1.0, (DELAY_BUF_LEN - 4) as f64);
        let d_int = delay.floor() as usize;
        let frac = delay - d_int as f64;
        // Cubic interpolation; a linear one would dull the far ear between samples.
        let at = |back: usize| self.delay_buf[self.write_idx.wrapping_sub(back) & DELAY_BUF_MASK];
        let (y0, y1, y2, y3) = (at(d_int - 1), at(d_int), at(d_int + 1), at(d_int + 2));
        let c1 = 0.5 * (y2 - y0);
        let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
        let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
        let delayed = y1 + frac * (c1 + frac * (c2 + frac * c3));
        self.write_idx = (self.write_idx + 1) & DELAY_BUF_MASK;
        delayed
    }

    #[inline]
    fn process_hrtf(&mut self, mono: f64, smooth: f64) -> f64 {
        self.current_gain += (self.target_gain - self.current_gain) * smooth;
        let delayed = self.write_and_read_delayed(mono, smooth);
        let shadowed = self.head_shadow.process(delayed);
        let fb = self.front_back_shelf.process(shadowed);
        let pinna = self.pinna_notch.process(fb);
        let concha = self.concha_peak.process(pinna);
        concha * self.current_gain
    }
}

/// Real-time stateful binaural HRTF / EqualPower spatial audio processor.
#[derive(Clone, Debug)]
pub struct HrtfProcessor {
    sample_rate: f64,
    smooth_coeff: f64,
    spatial: SpatialParams,
    listener: ListenerParams,
    left: EarDsp,
    right: EarDsp,
    air: BiquadFilter,
    room: Option<Box<RoomDsp>>,
    eq_left_gain: f64,
    eq_right_gain: f64,
    target_eq_left_gain: f64,
    target_eq_right_gain: f64,
    initialized: bool,
}

impl HrtfProcessor {
    pub fn new(sample_rate: u32) -> Self {
        let sr = (sample_rate.max(8_000)) as f64;
        // ~12 ms exponential smoothing time constant to eliminate parameter zipper noise.
        let smooth_coeff = 1.0 - (-1.0 / (sr * 0.012)).exp();
        Self {
            sample_rate: sr,
            smooth_coeff,
            spatial: SpatialParams::default(),
            listener: ListenerParams::default(),
            left: EarDsp::new(),
            right: EarDsp::new(),
            air: BiquadFilter::identity(),
            room: None,
            eq_left_gain: 1.0,
            eq_right_gain: 1.0,
            target_eq_left_gain: 1.0,
            target_eq_right_gain: 1.0,
            initialized: false,
        }
    }

    pub fn sample_rate(&self) -> f64 {
        self.sample_rate
    }

    pub fn reset(&mut self) {
        self.left.reset();
        self.right.reset();
        self.air.reset();
        if let Some(room) = &mut self.room {
            room.reset();
        }
        self.initialized = false;
    }

    pub fn update(&mut self, spatial: SpatialParams, listener: ListenerParams) {
        self.spatial = spatial;
        self.listener = listener;
        self.recompute_targets();
        if !self.initialized {
            self.left.current_delay = self.left.target_delay;
            self.right.current_delay = self.right.target_delay;
            self.left.current_gain = self.left.target_gain;
            self.right.current_gain = self.right.target_gain;
            self.eq_left_gain = self.target_eq_left_gain;
            self.eq_right_gain = self.target_eq_right_gain;
            if let Some(room) = &mut self.room {
                room.settle();
            }
            self.initialized = true;
        }
    }

    pub fn is_active(&self) -> bool {
        self.spatial.enabled && !self.spatial.baked_binaural
    }

    /// Frames of silence to feed after the source ends so that the room can ring out.
    pub fn tail_frames(&self) -> usize {
        match &self.room {
            Some(room) if self.is_active() => room.tail_frames(),
            _ => 0,
        }
    }

    /// True once nothing of the room is left to hear.
    pub fn tail_is_silent(&self) -> bool {
        self.room.as_ref().is_none_or(|room| room.is_silent())
    }

    /// Process a single input stereo (or duplicated mono) frame into binaural `[L, R]`.
    #[inline]
    pub fn process_frame(&mut self, in_left: f32, in_right: f32) -> [f32; 2] {
        if !self.is_active() {
            return [in_left, in_right];
        }
        let mono = 0.5 * (f64::from(in_left) + f64::from(in_right));
        let wet = match &mut self.room {
            Some(room) => room.process(mono, self.smooth_coeff),
            None => [0.0; 2],
        };
        let mono = self.air.process(mono);
        let dry = match self.spatial.panning_model {
            PanningModel::EqualPower => {
                self.eq_left_gain +=
                    (self.target_eq_left_gain - self.eq_left_gain) * self.smooth_coeff;
                self.eq_right_gain +=
                    (self.target_eq_right_gain - self.eq_right_gain) * self.smooth_coeff;
                [mono * self.eq_left_gain, mono * self.eq_right_gain]
            }
            PanningModel::Hrtf => {
                let l = self.left.process_hrtf(mono, self.smooth_coeff);
                let r = self.right.process_hrtf(mono, self.smooth_coeff);
                [l, r]
            }
        };
        [(dry[0] + wet[0]) as f32, (dry[1] + wet[1]) as f32]
    }

    /// Process interleaved stereo `[L0, R0, L1, R1, ...]` in place.
    pub fn process_interleaved_stereo(&mut self, buffer: &mut [f32]) {
        if !self.is_active() {
            return;
        }
        for frame in buffer.as_chunks_mut::<2>().0 {
            let out = self.process_frame(frame[0], frame[1]);
            frame[0] = out[0];
            frame[1] = out[1];
        }
    }

    fn recompute_targets(&mut self) {
        if !self.is_active() {
            self.left.target_delay = 0.0;
            self.right.target_delay = 0.0;
            self.left.target_gain = 1.0;
            self.right.target_gain = 1.0;
            self.target_eq_left_gain = 1.0;
            self.target_eq_right_gain = 1.0;
            if let Some(room) = &mut self.room {
                room.update(None, 0.0);
            }
            return;
        }

        let fwd = normalize_or(self.listener.forward, [0.0, 0.0, -1.0]);
        let up_in = normalize_or(self.listener.up, [0.0, 1.0, 0.0]);
        let right_axis = normalize_or(cross(fwd, up_in), [1.0, 0.0, 0.0]);
        let up_axis = normalize_or(cross(right_axis, fwd), [0.0, 1.0, 0.0]);

        let rel = [
            self.spatial.position[0] - self.listener.position[0],
            self.spatial.position[1] - self.listener.position[1],
            self.spatial.position[2] - self.listener.position[2],
        ];
        let dist = (rel[0] * rel[0] + rel[1] * rel[1] + rel[2] * rel[2]).sqrt();
        let safe_dist = dist.max(1e-4);

        let x_local = dot(rel, right_axis);
        let y_local = dot(rel, up_axis);
        let z_local = -dot(rel, fwd); // Web Audio convention: -Z is front, +Z is back

        let azimuth = x_local.atan2(-z_local); // 0 = front, +PI/2 = right, -PI/2 = left
        let horizontal = x_local.hypot(z_local);
        let elevation = y_local.atan2(horizontal); // -PI/2..+PI/2

        let dist_gain = compute_distance_gain(
            self.spatial.distance_model,
            safe_dist,
            self.spatial.ref_distance,
            self.spatial.max_distance,
            self.spatial.rolloff_factor,
        );
        let cone_gain = compute_cone_gain(
            rel,
            self.spatial.orientation,
            self.spatial.cone_inner_angle,
            self.spatial.cone_outer_angle,
            self.spatial.cone_outer_gain,
        );
        let total_gain = (dist_gain * cone_gain).clamp(0.0, 4.0);

        // A room answers with nearly the same strength wherever the source stands, so
        // a distant voice is mostly room. A short reference distance marks a quiet
        // source held close, such as a whisper, which hardly reaches the walls.
        let room_send = self.spatial.ref_distance.clamp(0.0, 1.0)
            * dist_gain.min(1.0).sqrt()
            * (0.5 + 0.5 * cone_gain);
        if self.room.is_none() {
            if let Some(params) = self.spatial.room {
                self.room = Some(Box::new(RoomDsp::new(self.sample_rate, params)));
            }
        }
        if let Some(room) = &mut self.room {
            room.update(self.spatial.room, room_send);
        }
        self.air
            .set_high_shelf(5_000.0, air_absorption_db(safe_dist), self.sample_rate);

        // EqualPower pan target: pan in [-1, 1] from sin(azimuth)
        let sin_az = (x_local / safe_dist).clamp(-1.0, 1.0);
        let pan_norm = 0.5 * (sin_az + 1.0); // 0 = hard left, 0.5 = center, 1 = hard right
        self.target_eq_left_gain = total_gain * (pan_norm * FRAC_PI_2).cos();
        self.target_eq_right_gain = total_gain * (pan_norm * FRAC_PI_2).sin();

        // Incidence angle from each ear axis:
        // alpha_r = 0 when directly to the right (+X), PI when directly to the left (-X).
        let alpha_r = sin_az.acos();
        let alpha_l = PI - alpha_r;

        // Woodworth-Schlosberg continuous spherical head ITD (in samples):
        let delay_l_s = woodworth_delay_seconds(alpha_l);
        let delay_r_s = woodworth_delay_seconds(alpha_r);
        let min_delay = delay_l_s.min(delay_r_s);
        // One extra sample on both sides gives the interpolation its newer neighbor.
        self.left.target_delay = 1.0 + ((delay_l_s - min_delay) * self.sample_rate).max(0.0);
        self.right.target_delay = 1.0 + ((delay_r_s - min_delay) * self.sample_rate).max(0.0);

        // Near-field proximity ILD boost (Brungart / Duda-Martens spherical parallax):
        // At r <= 1.0m, ipsilateral ear is noticeably closer to the source than contralateral ear.
        let near_factor = if safe_dist < 1.0 {
            ((1.0 - safe_dist) / 0.85).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let ear_r_dist = (x_local - HEAD_RADIUS_M)
            .hypot(y_local)
            .hypot(z_local)
            .max(0.04);
        let ear_l_dist = (x_local + HEAD_RADIUS_M)
            .hypot(y_local)
            .hypot(z_local)
            .max(0.04);
        let near_gain_l = 1.0 + near_factor * ((safe_dist / ear_l_dist).clamp(0.4, 1.85) - 1.0);
        let near_gain_r = 1.0 + near_factor * ((safe_dist / ear_r_dist).clamp(0.4, 1.85) - 1.0);

        // Long waves bend around the head: a distant source is only slightly louder at
        // the near ear in the bass. The head shadow adds the difference higher up.
        // Broadband ILD + Brown-Duda frequency-dependent head shadow:
        let shadow_alpha_l = head_shadow_alpha(alpha_l);
        let shadow_alpha_r = head_shadow_alpha(alpha_r);
        let ild_l = (1.0 + 0.1 * alpha_l.cos()) * near_gain_l;
        let ild_r = (1.0 + 0.1 * alpha_r.cos()) * near_gain_r;

        self.left.target_gain = total_gain * ild_l;
        self.right.target_gain = total_gain * ild_r;
        self.left
            .head_shadow
            .set_head_shadow(shadow_alpha_l, self.sample_rate);
        self.right
            .head_shadow
            .set_head_shadow(shadow_alpha_r, self.sample_rate);

        // Front-back & elevation pinna spectral cues:
        // cos(azimuth): +1 front, -1 back; sin(elevation): +1 above, -1 below.
        let front_back = azimuth.cos();
        let sin_el = elevation.sin();

        // 0 straight ahead, 1 straight behind. The front shelf cancels the head shadow
        // that both ears share there; behind, the outer ears hide about 5 dB of treble.
        let behind = 0.5 * (1.0 - front_back);
        let fb_shelf_db = 2.0 - 5.0 * behind + 1.5 * sin_el;
        // Primary pinna notch N1 shifts upward with elevation (5.6 kHz below, 8.2 kHz at
        // ear level, 10.8 kHz overhead) and stays shallow in front, where it would lisp.
        let notch_freq = 8_200.0 + 2_600.0 * sin_el - 600.0 * behind;
        let notch_depth_db = -3.0 - 5.0 * behind + 1.5 * sin_el.max(0.0);
        // Concha resonance around 4.2 kHz: a little presence in front and above.
        let concha_freq = 4_200.0 + 450.0 * sin_el;
        let concha_db = front_back + sin_el;

        let sr = self.sample_rate;
        self.left
            .front_back_shelf
            .set_high_shelf(3_100.0, fb_shelf_db, sr);
        self.right
            .front_back_shelf
            .set_high_shelf(3_100.0, fb_shelf_db, sr);
        self.left.pinna_notch.set_peaking(
            notch_freq * (1.0 + 0.02 * sin_az),
            3.2,
            notch_depth_db,
            sr,
        );
        self.right.pinna_notch.set_peaking(
            notch_freq * (1.0 - 0.02 * sin_az),
            3.2,
            notch_depth_db,
            sr,
        );
        self.left
            .concha_peak
            .set_peaking(concha_freq, 1.6, concha_db, sr);
        self.right
            .concha_peak
            .set_peaking(concha_freq, 1.6, concha_db, sr);
    }
}

/// Offline binaural renderer: converts mono or stereo PCM into interleaved stereo `f32` PCM.
pub fn render_binaural_f32(
    input: &[f32],
    channels: usize,
    sample_rate: u32,
    spatial: &SpatialParams,
    listener: &ListenerParams,
) -> Vec<f32> {
    let ch = channels.max(1);
    let frames = input.len() / ch;
    let mut out = Vec::with_capacity(frames * 2);
    let mut processor = HrtfProcessor::new(sample_rate);
    processor.update(*spatial, *listener);
    for frame in 0..frames {
        let base = frame * ch;
        let l = input[base];
        let r = if ch >= 2 { input[base + 1] } else { l };
        let stereo = processor.process_frame(l, r);
        out.push(stereo[0]);
        out.push(stereo[1]);
    }
    out
}

/// Encode interleaved stereo `f32` samples (`[-1.0, 1.0]`) into a standard RIFF PCM16 WAV buffer.
pub fn encode_stereo_wav_pcm16(stereo_f32: &[f32], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (stereo_f32.len() * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);
    let mut out = Vec::with_capacity(44 + stereo_f32.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&2u16.to_le_bytes()); // Stereo
    out.extend_from_slice(&sample_rate.to_le_bytes());
    let byte_rate = sample_rate.saturating_mul(4);
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes()); // block align = 2ch * 2bytes
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &sample in stereo_f32 {
        let clamped = if sample.is_finite() {
            sample.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let q = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&q.to_le_bytes());
    }
    out
}

fn woodworth_delay_seconds(alpha_rad: f64) -> f64 {
    let a = alpha_rad.clamp(0.0, PI);
    let path_m = if a <= FRAC_PI_2 {
        HEAD_RADIUS_M * (1.0 - a.cos())
    } else {
        HEAD_RADIUS_M * (1.0 + (a - FRAC_PI_2))
    };
    path_m / SPEED_OF_SOUND_MPS
}

fn head_shadow_alpha(alpha_rad: f64) -> f64 {
    // Brown-Duda alpha(theta): 2 facing the ear, 0.78 for a source straight ahead and
    // 0.14 in the deepest shadow. The boost at the near ear is capped to stay smooth.
    let theta_min = 150.0_f64.to_radians();
    let alpha_min = 0.14;
    let scaled = (alpha_rad.clamp(0.0, PI) / theta_min).min(1.0) * PI;
    ((1.0 + alpha_min * 0.5) + (1.0 - alpha_min * 0.5) * scaled.cos()).min(1.7)
}

/// Treble lost on the way, stronger than in real air so that a few meters are heard.
fn air_absorption_db(distance: f64) -> f64 {
    -(0.55 * (distance - 1.0).max(0.0)).min(10.0)
}

fn compute_distance_gain(
    model: DistanceModel,
    distance: f64,
    ref_distance: f64,
    max_distance: f64,
    rolloff: f64,
) -> f64 {
    let ref_d = ref_distance.max(1e-4);
    let max_d = max_distance.max(ref_d);
    let roll = rolloff.max(0.0);
    match model {
        DistanceModel::Linear => {
            let d = distance.clamp(ref_d, max_d);
            let span = (max_d - ref_d).max(1e-6);
            (1.0 - roll * (d - ref_d) / span).clamp(0.0, 1.0)
        }
        DistanceModel::Inverse => {
            let d = distance.max(ref_d);
            ref_d / (ref_d + roll * (d - ref_d))
        }
        DistanceModel::Exponential => {
            let d = distance.max(ref_d);
            (d / ref_d).powf(-roll)
        }
    }
}

fn compute_cone_gain(
    source_from_listener: [f64; 3],
    source_orientation: [f64; 3],
    inner_deg: f64,
    outer_deg: f64,
    outer_gain: f64,
) -> f64 {
    if inner_deg >= 360.0 && outer_deg >= 360.0 {
        return 1.0;
    }
    let dir_to_listener = normalize_or(
        [
            -source_from_listener[0],
            -source_from_listener[1],
            -source_from_listener[2],
        ],
        [0.0, 0.0, 1.0],
    );
    let orient = normalize_or(source_orientation, [0.0, 0.0, 1.0]);
    let cos_angle = dot(dir_to_listener, orient).clamp(-1.0, 1.0);
    let angle_deg = cos_angle.acos().to_degrees() * 2.0;
    let inner = inner_deg.clamp(0.0, 360.0);
    let outer = outer_deg.clamp(inner, 360.0);
    if angle_deg <= inner {
        1.0
    } else if angle_deg >= outer {
        outer_gain.clamp(0.0, 1.0)
    } else {
        let t = (angle_deg - inner) / (outer - inner).max(1e-6);
        1.0 + (outer_gain.clamp(0.0, 1.0) - 1.0) * t
    }
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn normalize_or(v: [f64; 3], fallback: [f64; 3]) -> [f64; 3] {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len.is_finite() && len > 1e-8 {
        [v[0] / len, v[1] / len, v[2] / len]
    } else {
        fallback
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn impulse_signal(len: usize) -> Vec<f32> {
        let mut s = vec![0.0f32; len];
        s[32] = 1.0;
        s
    }

    fn broadband_signal(len: usize, sample_rate: u32) -> Vec<f32> {
        let sr = sample_rate as f32;
        (0..len)
            .map(|i| {
                let t = i as f32 / sr;
                0.3 * (TAU as f32 * 400.0 * t).sin()
                    + 0.35 * (TAU as f32 * 3500.0 * t).sin()
                    + 0.35 * (TAU as f32 * 7500.0 * t).sin()
            })
            .collect()
    }

    fn channel_energy(stereo: &[f32], ch: usize) -> f64 {
        stereo
            .as_chunks::<2>()
            .0
            .iter()
            .skip(128)
            .map(|f| f64::from(f[ch]) * f64::from(f[ch]))
            .sum()
    }

    fn peak_index(stereo: &[f32], ch: usize) -> usize {
        stereo
            .as_chunks::<2>()
            .0
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| a[ch].abs().total_cmp(&b[ch].abs()))
            .map(|(idx, _)| idx)
            .unwrap_or(0)
    }

    #[test]
    fn left_hrtf_source_produces_measurable_ild_and_itd() {
        let sr = 48_000;
        let spatial = SpatialParams::from_polar(-90.0, 0.0, 1.0);
        let listener = ListenerParams::default();

        let broadband = broadband_signal(4096, sr);
        let out = render_binaural_f32(&broadband, 1, sr, &spatial, &listener);
        let el = channel_energy(&out, 0);
        let er = channel_energy(&out, 1);
        assert!(
            el > er * 2.5,
            "left HRTF source must produce strong ILD: L={el:.3}, R={er:.3}"
        );

        let imp = impulse_signal(512);
        let imp_out = render_binaural_f32(&imp, 1, sr, &spatial, &listener);
        let peak_l = peak_index(&imp_out, 0);
        let peak_r = peak_index(&imp_out, 1);
        assert!(
            peak_r >= peak_l + 20,
            "left HRTF source must arrive significantly earlier at left ear (ITD ~0.65ms = ~31 samples): L={peak_l}, R={peak_r}"
        );
    }

    #[test]
    fn right_hrtf_source_is_symmetric_to_left() {
        let sr = 48_000;
        let broadband = broadband_signal(4096, sr);
        let listener = ListenerParams::default();
        let left_out = render_binaural_f32(
            &broadband,
            1,
            sr,
            &SpatialParams::from_polar(-60.0, 10.0, 1.2),
            &listener,
        );
        let right_out = render_binaural_f32(
            &broadband,
            1,
            sr,
            &SpatialParams::from_polar(60.0, 10.0, 1.2),
            &listener,
        );
        assert!((channel_energy(&left_out, 0) - channel_energy(&right_out, 1)).abs() < 1e-3);
        assert!((channel_energy(&left_out, 1) - channel_energy(&right_out, 0)).abs() < 1e-3);
    }

    #[test]
    fn front_vs_back_produces_pinna_high_frequency_cue() {
        let sr = 48_000;
        let hf: Vec<f32> = (0..4096)
            .map(|i| (TAU as f32 * 5200.0 * (i as f32 / sr as f32)).sin())
            .collect();
        let listener = ListenerParams::default();
        let front = render_binaural_f32(
            &hf,
            1,
            sr,
            &SpatialParams::from_polar(0.0, 0.0, 1.2),
            &listener,
        );
        let back = render_binaural_f32(
            &hf,
            1,
            sr,
            &SpatialParams::from_polar(180.0, 0.0, 1.2),
            &listener,
        );
        assert!(
            channel_energy(&front, 0) > channel_energy(&back, 0) * 1.6,
            "front 5.2 kHz energy must exceed rear pinna-shadowed energy"
        );
    }

    #[test]
    fn near_field_whisper_has_stronger_ild_than_far_source() {
        let sr = 48_000;
        let sig = broadband_signal(4096, sr);
        let listener = ListenerParams::default();
        let near = render_binaural_f32(
            &sig,
            1,
            sr,
            &SpatialParams::from_polar(-85.0, -4.0, 0.28),
            &listener,
        );
        let far = render_binaural_f32(
            &sig,
            1,
            sr,
            &SpatialParams::from_polar(-85.0, -4.0, 3.0),
            &listener,
        );
        let near_ratio = channel_energy(&near, 0) / channel_energy(&near, 1).max(1e-9);
        let far_ratio = channel_energy(&far, 0) / channel_energy(&far, 1).max(1e-9);
        assert!(
            near_ratio > far_ratio * 1.4,
            "near-field whisper ILD ratio ({near_ratio:.2}) must exceed far ratio ({far_ratio:.2})"
        );
    }

    #[test]
    fn baked_binaural_and_disabled_spatial_bypass_processing() {
        let sr = 48_000;
        let stereo_in = vec![0.25f32, -0.75, 0.5, 0.1, -0.2, 0.9];
        let mut spatial = SpatialParams::from_polar(-90.0, 0.0, 0.5);
        spatial.baked_binaural = true;
        let out = render_binaural_f32(&stereo_in, 2, sr, &spatial, &ListenerParams::default());
        assert_eq!(out, stereo_in);
    }

    #[test]
    fn encodes_valid_stereo_pcm16_wav_header() {
        let wav = encode_stereo_wav_pcm16(&[0.0, 0.5, -0.5, 1.0], 48_000);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(u16::from_le_bytes([wav[22], wav[23]]), 2);
        assert_eq!(
            u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]),
            48_000
        );
        assert_eq!(wav.len(), 44 + 8);
    }
}
