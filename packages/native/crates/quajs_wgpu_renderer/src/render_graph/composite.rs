use super::command::{LogicalRect, RoundedClip};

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
    pub blur_radius: f64,
    pub id: String,
    pub opacity: f32,
    pub z_index: i32,
    pub blend_mode: CompositeBlendMode,
    pub color_filter: CompositeColorFilter,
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
            blur_radius: 0.0,
            id: String::new(),
            opacity: 1.0,
            z_index: 0,
            blend_mode: CompositeBlendMode::Normal,
            color_filter: CompositeColorFilter::default(),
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
    /// Ancestor overflow clip in the same coordinate space as bounds.
    pub clip: Option<LogicalRect>,
    pub rounded_clips: Vec<RoundedClip>,
    pub bounds: LogicalRect,
    pub source: std::sync::Arc<str>,
    pub progress: f32,
    pub params: [f32; 4],
}

impl DrawCompositeGroup {
    pub fn requires_post_process(&self) -> bool {
        self.transition_shader.is_some()
            || self.layer_shader.is_some()
            || self.character_lighting.is_some()
            || !is_identity_composite_transform(self.transform)
            || self.blur_radius >= 0.001
            || (self.opacity - 1.0).abs() > 1e-5
            || self.blend_mode != CompositeBlendMode::Normal
            || !self.color_filter.is_identity()
            || self.drop_shadow.is_some()
            || self.mask_resource_id.is_some()
    }

    pub fn is_pure_opacity_only(&self) -> bool {
        self.transition_shader.is_none()
            && self.layer_shader.is_none()
            && self.character_lighting.is_none()
            && is_identity_composite_transform(self.transform)
            && self.blur_radius < 0.001
            && self.blend_mode == CompositeBlendMode::Normal
            && self.color_filter.is_identity()
            && self.drop_shadow.is_none()
            && self.mask_resource_id.is_none()
    }

    pub fn requires_heavy_composite_shader(&self) -> bool {
        self.blur_radius >= 0.001
            || self.blend_mode != CompositeBlendMode::Normal
            || !self.color_filter.is_identity()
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
                clip: None,
                rounded_clips: Vec::new(),
                bounds,
                progress: fx.progress,
                params: fx.params,
            }),
            ..Default::default()
        }
    }
}

impl DrawCompositeGroup {
    pub(crate) fn with_shader_clips(
        mut self,
        clips: &[LogicalRect],
        rounded: &[RoundedClip],
    ) -> Self {
        if let Some(shader) = &mut self.layer_shader {
            shader.rounded_clips = rounded.to_vec();
            shader.clip = clips.iter().copied().reduce(|a, b| {
                let x = a.x.max(b.x);
                let y = a.y.max(b.y);
                LogicalRect {
                    x,
                    y,
                    width: ((a.x + a.width).min(b.x + b.width) - x).max(0.0),
                    height: ((a.y + a.height).min(b.y + b.height) - y).max(0.0),
                }
            });
        }
        self
    }
}
