use super::command::{turn, LogicalRect, RoundedClip};

pub(crate) const CROSSFADE_WGSL: &str = "fn transition(uv: vec2<f32>) -> vec4<f32> { return mix(sampleFrom(uv), sampleTo(uv), progress); }";

/// CSS blend modes evaluated on straight sRGB colors, then source-over
/// composited using the source and backdrop alpha.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum CompositeBlendMode {
    #[default]
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

impl CompositeBlendMode {
    /// Unknown CSS values have the initial (normal) behavior.
    pub fn from_css(value: &str) -> Self {
        match value.trim().to_ascii_lowercase().as_str() {
            "multiply" => Self::Multiply,
            "screen" => Self::Screen,
            "overlay" => Self::Overlay,
            "darken" => Self::Darken,
            "lighten" => Self::Lighten,
            "color-dodge" => Self::ColorDodge,
            "color-burn" => Self::ColorBurn,
            "hard-light" => Self::HardLight,
            "soft-light" => Self::SoftLight,
            "difference" => Self::Difference,
            "exclusion" => Self::Exclusion,
            "hue" => Self::Hue,
            "saturation" => Self::Saturation,
            "color" => Self::Color,
            "luminosity" => Self::Luminosity,
            _ => Self::Normal,
        }
    }
}

/// Background filter order matches renderer-web: after blur, brightness,
/// contrast, saturate, hue-rotate, grayscale, sepia (then native invert).
#[derive(Clone, Debug, PartialEq)]
pub struct CompositeColorFilter {
    pub brightness: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub hue_rotate_radians: f32,
    pub grayscale: f32,
    pub sepia: f32,
    pub invert: f32,
}

/// `[red, green, blue]` rows of `[r, g, b, offset]` for straight-alpha sRGB.
/// Each result is clamped to `0..=1`, as after every CSS filter function.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ColorMatrix(pub [[f32; 4]; 3]);

impl ColorMatrix {
    /// The one matrix that equals `matrices` applied in turn, or `None` when
    /// there is none because a clamp in between can change the result.
    pub fn chain(matrices: &[Self]) -> Option<Self> {
        let (first, rest) = matrices.split_first()?;
        rest.iter().try_fold(*first, |inner, outer| {
            // Extremes of a linear row over the unit cube.
            let in_range = inner.0.iter().all(|[r, g, b, offset]| {
                let low: f32 = [r, g, b].map(|v| v.min(0.0)).iter().sum();
                let high: f32 = [r, g, b].map(|v| v.max(0.0)).iter().sum();
                low + offset >= -1e-4 && high + offset <= 1.0 + 1e-4
            });
            in_range.then(|| {
                Self(outer.0.map(|row| {
                    std::array::from_fn(|column| {
                        let sum: f32 = (0..3).map(|i| row[i] * inner.0[i][column]).sum();
                        sum + if column == 3 { row[3] } else { 0.0 }
                    })
                }))
            })
        })
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum CompositeMaskMode {
    #[default]
    Alpha,
    Luminance,
}

impl Default for CompositeColorFilter {
    fn default() -> Self {
        Self {
            brightness: 1.0,
            contrast: 1.0,
            saturation: 1.0,
            hue_rotate_radians: 0.0,
            grayscale: 0.0,
            sepia: 0.0,
            invert: 0.0,
        }
    }
}

impl CompositeColorFilter {
    pub fn is_identity(&self) -> bool {
        (self.brightness - 1.0).abs() <= 1e-5
            && (self.contrast - 1.0).abs() <= 1e-5
            && (self.saturation - 1.0).abs() <= 1e-5
            && self.hue_rotate_radians.abs() <= 1e-5
            && self.grayscale.abs() <= 1e-5
            && self.sepia.abs() <= 1e-5
            && self.invert.abs() <= 1e-5
    }

    fn matrices(&self) -> Vec<ColorMatrix> {
        use quaui::UiSurfaceFilterFunction as F;
        if self.is_identity() {
            return Vec::new();
        }
        let style = quaui::UiSurfaceResolvedStyle {
            filter: Some(vec![
                F::Brightness(self.brightness.into()),
                F::Contrast(self.contrast.into()),
                F::Saturate(self.saturation.into()),
                F::HueRotate(f64::from(self.hue_rotate_radians).to_degrees()),
                F::Grayscale(self.grayscale.into()),
                F::Sepia(self.sepia.into()),
                F::Invert(self.invert.into()),
            ]),
            ..Default::default()
        };
        quaui::paint::resolve_filter(&style)
            .into_iter()
            .filter_map(|step| match step {
                quaui::paint::FilterStep::Color(matrix) => {
                    Some(ColorMatrix(matrix.map(|row| row.map(|value| value as f32))))
                }
                quaui::paint::FilterStep::Blur(_) => None,
            })
            .collect()
    }
}

pub fn is_identity_composite_transform([a, b, c, d, tx, ty]: [f64; 6]) -> bool {
    (a - 1.0).abs() <= 1e-6
        && b.abs() <= 1e-6
        && c.abs() <= 1e-6
        && (d - 1.0).abs() <= 1e-6
        && tx.abs() <= 1e-6
        && ty.abs() <= 1e-6
}

/// Source-alpha shadow applied after the subtree's color filters. The CSS
/// drop-shadow blur length is a Gaussian standard deviation in logical units.
#[derive(Clone, Debug, PartialEq)]
pub struct CompositeDropShadow {
    pub offset: [f64; 2],
    pub sigma: f64,
    pub color: String,
}

/// Transient isolated stacking context. Filters and opacity apply once to
/// its complete subtree. Blend is evaluated against its parent's backdrop.
#[derive(Clone, Debug, PartialEq)]
pub struct DrawCompositeGroup {
    pub transition_shader: Option<CompositeShader>,
    pub layer_shader: Option<CompositeShader>,
    pub character_lighting: Option<CompositeCharacterLighting>,
    /// Local logical affine transform [a,b,c,d,tx,ty], applied after compositing.
    pub transform: [f64; 6],
    /// The picture is too large for the canvas. It is painted in tiles when
    /// the frame is submitted, so pointers still meet one picture.
    pub(crate) oversized: bool,
    /// Clips of the composited picture, in the space around the group. Only
    /// groups with a layer shader or a transform need them. Elsewhere the
    /// clips of the group's draws are enough.
    pub clip_bounds: Vec<LogicalRect>,
    pub rounded_clips: Vec<RoundedClip>,
    pub blur_radius: f64,
    pub id: String,
    pub opacity: f32,
    pub z_index: i32,
    pub blend_mode: CompositeBlendMode,
    pub color_filter: CompositeColorFilter,
    /// CSS color filter functions in written order, after the blur.
    pub color_matrices: Vec<ColorMatrix>,
    pub drop_shadow: Option<CompositeDropShadow>,
    pub mask_resource_id: Option<String>,
    pub mask_mode: CompositeMaskMode,
    pub mask_bounds: Option<LogicalRect>,
    pub mask_layout: super::mask::MaskLayout,
    pub mask_scale: f64,
    pub mask_rotation: f64,
}

impl Default for DrawCompositeGroup {
    fn default() -> Self {
        Self {
            transition_shader: None,
            layer_shader: None,
            character_lighting: None,
            transform: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            oversized: false,
            clip_bounds: Vec::new(),
            rounded_clips: Vec::new(),
            blur_radius: 0.0,
            id: String::new(),
            opacity: 1.0,
            z_index: 0,
            blend_mode: CompositeBlendMode::Normal,
            color_filter: CompositeColorFilter::default(),
            color_matrices: Vec::new(),
            drop_shadow: None,
            mask_resource_id: None,
            mask_mode: CompositeMaskMode::Alpha,
            mask_bounds: None,
            mask_layout: Default::default(),
            mask_scale: 1.0,
            mask_rotation: 0.0,
        }
    }
}

/// Grading of the composed sprite. Bounds are the full unclipped sprite box;
/// normalized shading coordinates rotate with the character, not the viewport.
#[derive(Clone, Debug, PartialEq)]
pub struct CompositeCharacterLighting {
    pub ambient: [f32; 3],
    pub shade_color: [f32; 3],
    pub from: [f32; 2],
    pub to: [f32; 2],
    pub bounds: LogicalRect,
    pub rotation_radians: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CompositeShader {
    pub bounds: LogicalRect,
    pub source: std::sync::Arc<str>,
    pub progress: f32,
    pub params: [f32; 4],
}

impl DrawCompositeGroup {
    /// Every color step of this group, in the order it is applied.
    pub fn color_steps(&self) -> Vec<ColorMatrix> {
        let mut steps = self.color_filter.matrices();
        steps.extend_from_slice(&self.color_matrices);
        steps
    }

    fn recolors(&self) -> bool {
        !self.color_filter.is_identity() || !self.color_matrices.is_empty()
    }

    /// The group of a UI node's filter pass that must finish before the pass
    /// in the node's own group `id` starts.
    pub(crate) fn filter_id(id: &str, index: usize) -> String {
        format!("{id}:filter-{index}")
    }

    pub fn requires_post_process(&self) -> bool {
        self.transition_shader.is_some()
            || self.layer_shader.is_some()
            || self.character_lighting.is_some()
            || self.is_moved()
            || self.blur_radius >= 0.001
            || (self.opacity - 1.0).abs() > 1e-5
            || self.blend_mode != CompositeBlendMode::Normal
            || self.recolors()
            || self.drop_shadow.is_some()
            || self.mask_resource_id.is_some()
    }

    pub fn is_pure_opacity_only(&self) -> bool {
        self.transition_shader.is_none()
            && self.layer_shader.is_none()
            && self.character_lighting.is_none()
            && !self.is_moved()
            && self.blur_radius < 0.001
            && self.blend_mode == CompositeBlendMode::Normal
            && !self.recolors()
            && self.drop_shadow.is_none()
            && self.mask_resource_id.is_none()
    }

    pub fn requires_heavy_composite_shader(&self) -> bool {
        self.blur_radius >= 0.001
            || self.blend_mode != CompositeBlendMode::Normal
            || self.recolors()
            || self.drop_shadow.is_some()
            || self.mask_resource_id.is_some()
            || self.character_lighting.is_some()
    }

    pub(crate) fn apply_presence(commands: &mut [super::DrawCommand], id: String, opacity: f32) {
        if opacity >= 1.0 || commands.is_empty() {
            return;
        }
        let group = Self {
            id,
            opacity: opacity.clamp(0.0, 1.0),
            z_index: commands.iter().map(|c| c.z_index).min().unwrap(),
            ..Default::default()
        };
        for command in commands {
            command.prepend_group(&group);
        }
    }

    pub(crate) fn shader(
        id: String,
        z_index: i32,
        bounds: LogicalRect,
        fx: &quaui::LayerShader,
    ) -> Self {
        Self {
            id,
            z_index,
            layer_shader: Some(CompositeShader {
                source: std::sync::Arc::from(fx.wgsl.as_str()),
                bounds,
                progress: fx.progress,
                params: fx.params,
            }),
            ..Default::default()
        }
    }
}

impl DrawCompositeGroup {
    pub(crate) fn with_clips(mut self, clips: &[LogicalRect], rounded: &[RoundedClip]) -> Self {
        self.clip_bounds = clips.to_vec();
        self.rounded_clips = rounded.to_vec();
        self
    }

    /// Whether the picture is composited elsewhere than its draws place it.
    pub fn is_moved(&self) -> bool {
        !is_identity_composite_transform(self.transform)
    }

    /// Turn the picture clockwise about `center`, then move it by `offset`.
    pub(crate) fn rotation([x, y]: [f64; 2], degrees: f64, offset: [f64; 2]) -> [f64; 6] {
        let (sin, cos) = turn(degrees);
        [
            cos,
            sin,
            -sin,
            cos,
            x - cos * x + sin * y + offset[0],
            y - sin * x - cos * y + offset[1],
        ]
    }

    /// Where a point of the group's draws is in the space around the group.
    pub(crate) fn outer_point(&self, [x, y]: [f64; 2]) -> [f64; 2] {
        let [a, b, c, d, tx, ty] = self.transform;
        [a * x + c * y + tx, b * x + d * y + ty]
    }

    /// The inverse of [`outer_point`](Self::outer_point), if there is one.
    pub(crate) fn local_point(&self, [x, y]: [f64; 2]) -> Option<[f64; 2]> {
        let [a, b, c, d, tx, ty] = self.transform;
        let determinant = a * d - b * c;
        let (x, y) = (x - tx, y - ty);
        (determinant.abs() >= 1e-12)
            .then(|| [(d * x - c * y) / determinant, (a * y - b * x) / determinant])
    }
}
