/// Backdrop blur samples the preceding paint in its backdrop root with a
/// two-dimensional Gaussian, then blends the result over the quad.
///
/// Vertex layout is identical to every other pass (position + uv + color +
/// effect0..2).  `effect0.x` carries the blur radius in **physical pixels**.
/// The backdrop texture UVs are derived from `@builtin(position)` so the
/// sample always reads the matching screen pixel regardless of the quad's own
/// vertex UVs.
pub(super) const BACKDROP_BLUR_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv:       vec2<f32>,
    @location(2) color:    vec4<f32>,
    @location(3) effect0:  vec4<f32>,
    @location(4) effect1:  vec4<f32>,
    @location(5) effect2:  vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv:      vec2<f32>,
    @location(1) color:   vec4<f32>,
    @location(2) effect0: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding:    vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var backdrop_sampler: sampler;

@group(1) @binding(1)
var backdrop_texture: texture_2d<f32>;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv      = input.uv;
    output.color   = input.color;
    output.effect0 = input.effect0;
    return output;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    // The preceding two-pass Gaussian supplies a dense, premultiplied blur.
    let screen_uv = input.position.xy / max(frame.target_size, vec2<f32>(1.0));
    let blurred = textureSample(backdrop_texture, backdrop_sampler, screen_uv);

    // Modulate by the command opacity (stored in vertex color.a) so presence
    // transitions work the same way they do for other Safe-plane draws.
    return vec4<f32>(blurred.rgb / max(blurred.a, 0.00001), blurred.a * input.color.a);
}
"#;

pub(super) const SOLID_COLOR_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(2) color: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.color = input.color;
    return output;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    return input.color;
}
"#;

pub(super) const GRADIENT_FILL_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) effect0: vec4<f32>,
    @location(4) effect1: vec4<f32>,
    @location(5) effect2: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect0: vec4<f32>,
    @location(3) effect1: vec4<f32>,
    @location(4) effect2: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    output.effect1 = input.effect1;
    output.effect2 = input.effect2;
    return output;
}

// CSS interpolates gradient stops in premultiplied sRGB. The pipeline uses
// straight-alpha source-over, so unpremultiply only after interpolation.
fn gradient_mix(start: vec4<f32>, end: vec4<f32>, progress: f32) -> vec4<f32> {
    let alpha = mix(start.a, end.a, progress);
    let rgb = mix(start.rgb * start.a, end.rgb * end.a, progress);
    return vec4<f32>(rgb / max(alpha, 0.000001), alpha);
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    let gradient_mode = input.effect1.w;
    if (gradient_mode > 3.5 && gradient_mode < 4.5) {
        let global_progress = dot(input.uv - vec2<f32>(0.5), input.effect1.xy) + input.effect1.z;
        if (global_progress < input.effect2.x && input.effect2.z < 0.5) {
            discard;
        }
        if (global_progress >= input.effect2.y && input.effect2.w < 0.5) {
            discard;
        }
        let progress = clamp(
            (global_progress - input.effect2.x) / max(input.effect2.y - input.effect2.x, 0.000001),
            0.0,
            1.0,
        );
        return gradient_mix(input.color, input.effect0, progress);
    }
    if (gradient_mode > 4.5) {
        let global_progress = distance(input.uv, input.effect1.xy) * input.effect1.z;
        if (global_progress < input.effect2.x && input.effect2.z < 0.5) {
            discard;
        }
        if (global_progress >= input.effect2.y && input.effect2.w < 0.5) {
            discard;
        }
        let progress = clamp(
            (global_progress - input.effect2.x) / max(input.effect2.y - input.effect2.x, 0.000001),
            0.0,
            1.0,
        );
        return gradient_mix(input.color, input.effect0, progress);
    }
    return input.color;
}
"#;

pub(super) const BOX_SHADOW_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) effect0: vec4<f32>,
    @location(4) effect1: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect0: vec4<f32>,
    @location(3) effect1: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    output.effect1 = input.effect1;
    return output;
}

fn rounded_distance(point: vec2<f32>, half_size: vec2<f32>, radius: f32) -> f32 {
    let safe_radius = min(radius, min(half_size.x, half_size.y));
    let q = abs(point) - (half_size - vec2<f32>(safe_radius));
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - safe_radius;
}

fn erf_approx(value: f32) -> f32 {
    let sign = select(-1.0, 1.0, value >= 0.0);
    let x = abs(value);
    let t = 1.0 / (1.0 + 0.3275911 * x);
    let polynomial = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    return sign * (1.0 - polynomial * exp(-x * x));
}

fn gaussian_tail(distance: f32, sigma: f32) -> f32 {
    if (sigma <= 0.001) {
        return select(0.0, 1.0, distance < 0.0);
    }
    return 0.5 * (1.0 - erf_approx(distance / (1.41421356237 * sigma)));
}

fn gaussian_cdf(distance: f32, sigma: f32) -> f32 {
    if (sigma <= 0.001) {
        return select(0.0, 1.0, distance >= 0.0);
    }
    return 0.5 * (1.0 + erf_approx(distance / (1.41421356237 * sigma)));
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    let mode = input.effect0.x;
    if (mode < 0.5) {
        return input.color;
    }

    let source_size = vec2<f32>(
        max(input.effect1.z, 1.0),
        max(-input.effect1.w, 1.0),
    );
    let source_point = input.uv * source_size;
    let sigma = input.effect0.y;
    let source_radius = max(input.effect0.z, 0.0);
    let spread = input.effect0.w;
    let offset = input.effect1.xy;
    let source_half = source_size * 0.5;
    let source_distance = rounded_distance(source_point - source_half, source_half, source_radius);
    let source_aa = max(fwidth(source_distance), 0.75);

    if (mode < 1.5) {
        let shape_half = source_half + vec2<f32>(spread);
        let shape_center = source_half + offset;
        let shape_radius = max(source_radius + spread, 0.0);
        let distance = rounded_distance(source_point - shape_center, shape_half, shape_radius);
        let outside_source = smoothstep(-source_aa, source_aa, source_distance);
        return vec4<f32>(input.color.rgb, input.color.a * gaussian_tail(distance, sigma) * outside_source);
    }

    let hole_half = max(source_half - vec2<f32>(spread), vec2<f32>(0.5));
    let hole_center = source_half + offset;
    let hole_radius = max(source_radius - spread, 0.0);
    let hole_distance = rounded_distance(source_point - hole_center, hole_half, hole_radius);
    let inside_source = 1.0 - smoothstep(-source_aa, source_aa, source_distance);
    return vec4<f32>(input.color.rgb, input.color.a * gaussian_cdf(hole_distance, sigma) * inside_source);
}
"#;

pub(super) const TEXTURED_QUAD_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(5) effect2: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect2: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var texture_sampler: sampler;

@group(1) @binding(1)
var texture_source: texture_2d<f32>;
@group(1) @binding(2) var<uniform> canvas_uv: vec4<f32>;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect2 = input.effect2;
    return output;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    var uv = clamp(input.uv, vec2(0.0), vec2(1.0)) * canvas_uv.xy + canvas_uv.zw;
    var sample = textureSample(texture_source, texture_sampler, uv);
    if (input.effect2.z > 0.0 && input.effect2.w > 0.0) {
        uv = clamp(input.uv, input.effect2.xy, input.effect2.zw) * canvas_uv.xy + canvas_uv.zw;
        sample = textureSampleLevel(texture_source, texture_sampler, uv, 0.0);
    }
    if (any(uv < vec2(0.0)) || any(uv > vec2(1.0))) { sample = vec4(0.0); }
    sample = vec4<f32>(sample.rgb / max(sample.a, 0.000001), sample.a);
    return sample * input.color;
}
"#;

pub(super) const TEXTURED_QUAD_FILTERED_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) effect0: vec4<f32>,
    @location(4) effect1: vec4<f32>,
    @location(5) effect2: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect0: vec4<f32>,
    @location(3) effect1: vec4<f32>,
    @location(4) effect2: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var texture_sampler: sampler;

@group(1) @binding(1)
var texture_source: texture_2d<f32>;
@group(1) @binding(2) var<uniform> canvas_uv: vec4<f32>;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    output.effect1 = input.effect1;
    output.effect2 = input.effect2;
    return output;
}

// CSS hue-rotate matrix (W3C SVG filter spec).
fn hue_rotate(rgb: vec3<f32>, radians: f32) -> vec3<f32> {
    let c = cos(radians);
    let s = sin(radians);
    let r = dot(rgb, vec3<f32>(
        0.213 + c * 0.787 - s * 0.213,
        0.715 - c * 0.715 - s * 0.715,
        0.072 - c * 0.072 + s * 0.928));
    let g = dot(rgb, vec3<f32>(
        0.213 - c * 0.213 + s * 0.143,
        0.715 + c * 0.285 + s * 0.140,
        0.072 - c * 0.072 - s * 0.283));
    let b = dot(rgb, vec3<f32>(
        0.213 - c * 0.213 - s * 0.787,
        0.715 - c * 0.715 + s * 0.715,
        0.072 + c * 0.928 + s * 0.072));
    return vec3<f32>(r, g, b);
}

// CSS sepia matrix.
fn sepia(rgb: vec3<f32>, amount: f32) -> vec3<f32> {
    let r = dot(rgb, vec3<f32>(0.393, 0.769, 0.189));
    let g = dot(rgb, vec3<f32>(0.349, 0.686, 0.168));
    let b = dot(rgb, vec3<f32>(0.272, 0.534, 0.131));
    return mix(rgb, vec3<f32>(r, g, b), amount);
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    var uv = clamp(input.uv, vec2(0.0), vec2(1.0)) * canvas_uv.xy + canvas_uv.zw;
    var sample = textureSample(texture_source, texture_sampler, uv);
    if (input.effect2.z > 0.0 && input.effect2.w > 0.0) {
        // A sliced image/atlas frame owns only these texels. Full-texture mip
        // levels contain neighboring frames, so sample its clamped base level.
        uv = clamp(input.uv, input.effect2.xy, input.effect2.zw) * canvas_uv.xy + canvas_uv.zw;
        sample = textureSampleLevel(texture_source, texture_sampler, uv, 0.0);
    }
    if (any(uv < vec2(0.0)) || any(uv > vec2(1.0))) { sample = vec4(0.0); }
    // Texture filtering operates on premultiplied pixels. Color filters and
    // this pipeline's straight-alpha blend operate on the recovered RGB.
    sample = vec4<f32>(sample.rgb / max(sample.a, 0.000001), sample.a);
    if (input.effect1.x > 0.5) {
        var rgb = sample.rgb;
        // effect0: [brightness, saturation, contrast, grayscale]
        // effect1: [activation, sepia_amount, hue_rotate_radians, invert]
        let brightness    = max(input.effect0.x, 0.0);
        let saturation    = max(input.effect0.y, 0.0);
        let contrast      = max(input.effect0.z, 0.0);
        let grayscale_amt = clamp(input.effect0.w, 0.0, 1.0);
        let sepia_amt     = clamp(input.effect1.y, 0.0, 1.0);
        let hue_rad       = input.effect1.z;
        let invert_amt    = clamp(input.effect1.w, 0.0, 1.0);

        // 1. Invert
        rgb = mix(rgb, 1.0 - rgb, invert_amt);
        // 2. Grayscale
        let lum = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
        rgb = mix(rgb, vec3<f32>(lum), grayscale_amt);
        // 3. Sepia
        rgb = sepia(rgb, sepia_amt);
        // 4. Hue-rotate (skip if near identity to avoid trig cost)
        if (abs(hue_rad) > 0.001) {
            rgb = hue_rotate(rgb, hue_rad);
        }
        // 5. Saturate
        let lum2 = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
        rgb = mix(vec3<f32>(lum2), rgb, saturation);
        // 6. Brightness
        rgb = rgb * brightness;
        // 7. Contrast: (rgb - 0.5) * contrast + 0.5
        rgb = clamp((rgb - vec3<f32>(0.5)) * contrast + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0));

        return vec4<f32>(rgb, sample.a) * input.color;
    }
    return sample * input.color;
}
"#;

pub(super) const EMBED_COMPOSITE_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv:       vec2<f32>,
    @location(2) color:    vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv:    vec2<f32>,
    @location(1) color: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding:    vec2<f32>,
};

struct EmbedSurfaceUniforms {
    uv_transform: vec4<f32>,
    surface_params: vec4<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var embed_sampler: sampler;

@group(1) @binding(1)
var embed_texture: texture_2d<f32>;

@group(1) @binding(2)
var<uniform> surface: EmbedSurfaceUniforms;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    return output;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    var base_uv = clamp(input.uv, vec2<f32>(0.0), vec2<f32>(1.0));
    if (surface.surface_params.y > 0.5) {
        base_uv.y = 1.0 - base_uv.y;
    }
    let uv = base_uv * surface.uv_transform.xy + surface.uv_transform.zw;
    var sample = textureSampleLevel(embed_texture, embed_sampler, uv, 0.0);
    if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) {
        sample = vec4<f32>(0.0);
    }

    if (surface.surface_params.x > 1.5) {
        sample = vec4<f32>(sample.rgb, 1.0);
    } else if (surface.surface_params.x > 0.5) {
        sample = vec4<f32>(sample.rgb * sample.a, sample.a);
    }

    return sample * input.color.a;
}
"#;

pub(super) const EMBED_FILTERED_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv:       vec2<f32>,
    @location(2) color:    vec4<f32>,
    @location(3) effect0:  vec4<f32>,
    @location(4) effect1:  vec4<f32>,
    @location(5) effect2:  vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv:      vec2<f32>,
    @location(1) color:   vec4<f32>,
    @location(2) effect0: vec4<f32>,
    @location(3) effect1: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding:    vec2<f32>,
};

struct EmbedSurfaceUniforms {
    uv_transform: vec4<f32>,
    // x: alpha_mode (0 = premultiplied, 1 = straight, 2 = opaque)
    // y: flip_y (0 or 1), zw: reserved
    surface_params: vec4<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var embed_sampler: sampler;

@group(1) @binding(1)
var embed_texture: texture_2d<f32>;

@group(1) @binding(2)
var<uniform> surface: EmbedSurfaceUniforms;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    output.effect1 = input.effect1;
    return output;
}

fn embed_hue_rotate(rgb: vec3<f32>, radians: f32) -> vec3<f32> {
    let c = cos(radians);
    let s = sin(radians);
    return vec3<f32>(
        dot(rgb, vec3<f32>(0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928)),
        dot(rgb, vec3<f32>(0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283)),
        dot(rgb, vec3<f32>(0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072))
    );
}

fn embed_sepia(rgb: vec3<f32>, amount: f32) -> vec3<f32> {
    let transformed = vec3<f32>(
        dot(rgb, vec3<f32>(0.393, 0.769, 0.189)),
        dot(rgb, vec3<f32>(0.349, 0.686, 0.168)),
        dot(rgb, vec3<f32>(0.272, 0.534, 0.131)),
    );
    return mix(rgb, transformed, amount);
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    var base_uv = clamp(input.uv, vec2<f32>(0.0), vec2<f32>(1.0));
    if (surface.surface_params.y > 0.5) {
        base_uv.y = 1.0 - base_uv.y;
    }
    let uv = base_uv * surface.uv_transform.xy + surface.uv_transform.zw;
    var sample = textureSampleLevel(embed_texture, embed_sampler, uv, 0.0);
    if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) {
        sample = vec4<f32>(0.0);
    }

    // Normalize into premultiplied output once so Premultiplied, Straight, and
    // Opaque embed sources all composite through one hardware PremultipliedAlpha pipeline.
    if (surface.surface_params.x > 1.5) {
        sample = vec4<f32>(sample.rgb, 1.0);
    } else if (surface.surface_params.x > 0.5) {
        sample = vec4<f32>(sample.rgb * sample.a, sample.a);
    }

    if (input.effect1.x < 0.5) {
        return sample * input.color.a;
    }

    var rgb = select(vec3<f32>(0.0), sample.rgb / max(sample.a, 0.000001), sample.a > 0.000001);
    let brightness = max(input.effect0.x, 0.0);
    let saturation = max(input.effect0.y, 0.0);
    let contrast = max(input.effect0.z, 0.0);
    let grayscale_amt = clamp(input.effect0.w, 0.0, 1.0);
    let sepia_amt = clamp(input.effect1.y, 0.0, 1.0);
    let hue_rad = input.effect1.z;
    let invert_amt = clamp(input.effect1.w, 0.0, 1.0);

    rgb = mix(rgb, 1.0 - rgb, invert_amt);
    let lum = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3<f32>(lum), grayscale_amt);
    rgb = embed_sepia(rgb, sepia_amt);
    if (abs(hue_rad) > 0.001) {
        rgb = embed_hue_rotate(rgb, hue_rad);
    }
    let lum2 = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgb = mix(vec3<f32>(lum2), rgb, saturation);
    rgb = clamp((rgb * brightness - vec3<f32>(0.5)) * contrast + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0));
    return vec4<f32>(rgb * sample.a, sample.a) * input.color.a;
}
"#;

pub(super) const TEXT_ATLAS_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) effect0: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect0: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var text_atlas_sampler: sampler;

@group(1) @binding(1)
var text_atlas: texture_2d<f32>;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    return output;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    if (input.effect0.x < -0.5) {
        return input.color;
    }
    let mask = textureSample(text_atlas, text_atlas_sampler, input.uv).a;
    return vec4<f32>(input.color.rgb, input.color.a * mask);
}
"#;

pub(super) const TEXT_ATLAS_BLURRED_WGSL: &str = r#"
struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) effect0: vec4<f32>,
    @location(4) effect1: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) effect0: vec4<f32>,
    @location(3) effect1: vec4<f32>,
};

struct FrameUniforms {
    target_size: vec2<f32>,
    _padding: vec2<f32>,
};

@group(0) @binding(0)
var<uniform> frame: FrameUniforms;

@group(1) @binding(0)
var text_atlas_sampler: sampler;

@group(1) @binding(1)
var text_atlas: texture_2d<f32>;

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    let clip = vec2<f32>(
        (input.position.x / max(frame.target_size.x, 1.0)) * 2.0 - 1.0,
        1.0 - (input.position.y / max(frame.target_size.y, 1.0)) * 2.0,
    );
    output.position = vec4<f32>(clip, 0.0, 1.0);
    output.uv = input.uv;
    output.color = input.color;
    output.effect0 = input.effect0;
    output.effect1 = input.effect1;
    return output;
}

fn bounded_text_mask(uv: vec2<f32>, uv_min: vec2<f32>, uv_max: vec2<f32>) -> f32 {
    let inside = step(uv_min.x, uv.x)
        * step(uv_min.y, uv.y)
        * step(uv.x, uv_max.x)
        * step(uv.y, uv_max.y);
    let clamped_uv = clamp(uv, uv_min, uv_max);
    return textureSampleLevel(text_atlas, text_atlas_sampler, clamped_uv, 0.0).a * inside;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
    if (input.effect0.x < -0.5) {
        return input.color;
    }
    if (input.effect0.x < 0.5) {
        let mask = textureSample(text_atlas, text_atlas_sampler, input.uv).a;
        return vec4<f32>(input.color.rgb, input.color.a * mask);
    }

    let uv_min = input.effect0.zw;
    let uv_max = input.effect1.xy;
    let sigma_uv = fwidth(input.uv) * max(input.effect0.y, 0.5);
    let inner = sigma_uv * 1.1;
    let outer = sigma_uv * 2.4;
    let diagonal = outer * 0.70710678118;
    var mask = bounded_text_mask(input.uv, uv_min, uv_max) * 0.20;
    mask += bounded_text_mask(input.uv + vec2<f32>(inner.x, 0.0), uv_min, uv_max) * 0.14;
    mask += bounded_text_mask(input.uv - vec2<f32>(inner.x, 0.0), uv_min, uv_max) * 0.14;
    mask += bounded_text_mask(input.uv + vec2<f32>(0.0, inner.y), uv_min, uv_max) * 0.14;
    mask += bounded_text_mask(input.uv - vec2<f32>(0.0, inner.y), uv_min, uv_max) * 0.14;
    mask += bounded_text_mask(input.uv + vec2<f32>(outer.x, 0.0), uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv - vec2<f32>(outer.x, 0.0), uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv + vec2<f32>(0.0, outer.y), uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv - vec2<f32>(0.0, outer.y), uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv + diagonal, uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv - diagonal, uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv + vec2<f32>(diagonal.x, -diagonal.y), uv_min, uv_max) * 0.03;
    mask += bounded_text_mask(input.uv + vec2<f32>(-diagonal.x, diagonal.y), uv_min, uv_max) * 0.03;
    return vec4<f32>(input.color.rgb, input.color.a * mask);
}
"#;
