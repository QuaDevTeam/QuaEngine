#![cfg(feature = "real-wgpu-native")]
//! A turned node must look like its upright picture, turned. The upright
//! capture is moved to the expected place here, without the renderer's help.

use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
use quajs_wgpu_renderer::renderer::{
    InMemoryWgpuNativeRenderRuntimeExecutor, NativeRenderer, RealWgpuNativeRenderRuntimeDevice,
    RealWgpuNativeRenderRuntimeTarget, WgpuNativeRenderBackend, WgpuNativeRenderBackendConfig,
};
use quaui::prelude::*;
use serde_json::json;

/// Four logical units for each pixel of a 1920 by 1080 stage.
const UNITS: f64 = 4.0;
const WIDTH: usize = 480;
const HEIGHT: usize = 270;
const PAGE: [u8; 4] = [0x20, 0x30, 0x40, 0xff];

type Pixel = [u8; 4];

struct Gpu(
    NativeRenderer<
        WgpuNativeRenderBackend<
            InMemoryWgpuNativeRenderRuntimeExecutor<RealWgpuNativeRenderRuntimeDevice>,
        >,
    >,
);

struct Picture(Vec<u8>);

impl Picture {
    fn pixel(&self, x: usize, y: usize) -> Pixel {
        let start = (y * WIDTH + x) * 4;
        self.0[start..start + 4].try_into().unwrap()
    }

    /// The color at a point, or `None` next to an edge, where a turned picture
    /// is blended.
    fn flat(&self, [x, y]: [f64; 2]) -> Option<Pixel> {
        let inside = x >= 2.0 && y >= 2.0 && x < WIDTH as f64 - 2.0 && y < HEIGHT as f64 - 2.0;
        if !inside {
            return None;
        }
        let (x, y) = (x as usize, y as usize);
        let color = self.pixel(x, y);
        (x - 2..=x + 2)
            .flat_map(|x| (y - 2..=y + 2).map(move |y| (x, y)))
            .all(|(x, y)| near(self.pixel(x, y), color))
            .then_some(color)
    }
}

fn near(a: Pixel, b: Pixel) -> bool {
    a.into_iter().zip(b).all(|(a, b)| a.abs_diff(b) <= 3)
}

/// `point` turned clockwise about `center`, in pixels.
fn turned(point: [f64; 2], center: [f64; 2], degrees: f64) -> [f64; 2] {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let (x, y) = (point[0] - center[0], point[1] - center[1]);
    [center[0] + x * cos - y * sin, center[1] + x * sin + y * cos]
}

impl Gpu {
    fn new() -> Self {
        let instance = wgpu::Instance::default();
        let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
        let limits =
            quajs_wgpu_renderer::renderer::native_renderer_required_limits(adapter.limits());
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            required_limits: limits,
            ..Default::default()
        }))
        .unwrap();
        let target = RealWgpuNativeRenderRuntimeTarget::new(
            device,
            queue,
            wgpu::TextureFormat::Bgra8UnormSrgb,
            wgpu::Extent3d {
                width: WIDTH as u32,
                height: HEIGHT as u32,
                depth_or_array_layers: 1,
            },
        );
        let mut renderer = NativeRenderer::new(WgpuNativeRenderBackend::with_runtime_executor(
            WgpuNativeRenderBackendConfig::default(),
            InMemoryWgpuNativeRenderRuntimeExecutor::with_device(
                RealWgpuNativeRenderRuntimeDevice::new(target),
            ),
        ));
        // Four different quarters, so no turn looks like another one.
        let quarters = [
            [255, 0, 0, 255],
            [0, 255, 0, 255],
            [0, 0, 255, 255],
            [255, 255, 0, 255],
        ];
        let tile: Vec<u8> = (0..64 * 64)
            .flat_map(|i| quarters[(i / 64 / 32) * 2 + i % 64 / 32])
            .collect();
        renderer
            .backend_mut()
            .upload_decoded_texture_rgba8(
                "images:tile.png",
                RealWgpuDecodedTextureRgba8::new(64, 64, tile),
            )
            .unwrap();
        Self(renderer)
    }

    fn paint(&mut self, element: Element) -> Picture {
        let root = stack()
            .id("root")
            .size(1920, 1080)
            .bg("#203040")
            .child(element);
        let root = root.compile().unwrap().root.unwrap();
        let frame = json!({
            "layout": {"preset": "landscape"},
            "container": {"width": WIDTH, "height": HEIGHT, "devicePixelRatio": 1},
            "view": {"ui": {"visible": true, "overlays": [
                {"elementId": "test", "surface": {"key": "test", "root": root}}
            ]}}
        });
        self.0
            .prepare_and_render_json_str(&frame.to_string())
            .unwrap();
        let device = self.0.backend().runtime_executor().device();
        Picture(device.capture_frame_rgba8().unwrap().rgba8)
    }
}

/// Compare a picture with `expected(x, y)` for pixel centers, skipping `None`.
fn compare(name: &str, picture: &Picture, expected: impl Fn([f64; 2]) -> Option<Pixel>) {
    let (mut compared, mut painted) = (0, 0);
    for y in 0..HEIGHT {
        for x in 0..WIDTH {
            let Some(color) = expected([x as f64 + 0.5, y as f64 + 0.5]) else {
                continue;
            };
            let actual = picture.pixel(x, y);
            assert!(
                near(actual, color),
                "{name} at {x}, {y}: {actual:?} is not {color:?}"
            );
            compared += 1;
            painted += usize::from(!near(color, PAGE));
        }
    }
    assert!(compared > WIDTH * HEIGHT / 3, "{name}: {compared} compared");
    assert!(painted > 500, "{name}: only {painted} are not the page");
}

/// Everything a box can paint, and an inner clip.
fn card() -> Element {
    unplaced_card().at(800, 400)
}

fn unplaced_card() -> Element {
    div()
        .id("card")
        .border_box()
        .size(400, 240)
        .bg("#808080")
        .bg_image("tile.png")
        .border(16)
        .border_color("#00ffff")
        .shadow(48, 24, 0, "#ff00ff")
        .child(
            div()
                .id("window")
                .size(120, 80)
                .ml(200)
                .mt(80)
                .overflow_hidden()
                .child(div().id("wide").size(600, 600).bg("#ffffff")),
        )
}

/// The center of the card and its top left corner, in pixels.
const CENTER: [f64; 2] = [1000.0 / UNITS, 520.0 / UNITS];
const CORNER: [f64; 2] = [800.0 / UNITS, 400.0 / UNITS];

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_node_turns_as_one_picture() {
    let mut gpu = Gpu::new();
    let swap = "fn effect(uv: vec2<f32>) -> vec4<f32> { let c = sampleLayer(uv); return vec4(c.g * (0.8 + uv.x * 0.2), c.r, c.b, c.a); }";
    let rounded = || card().rounded(40).overflow_hidden();
    let effects = || card().invert(1).opacity(0.5);
    let shaded = || rounded().shader(LayerShader::new(swap));
    let photo = || image("tile.png").id("photo").size(400, 240).at(800, 400);
    let cases: [(&str, &dyn Fn() -> Element); 5] = [
        ("card", &card),
        ("rounded", &rounded),
        ("effects", &effects),
        ("shader", &shaded),
        ("photo", &photo),
    ];
    for (name, element) in cases {
        let upright = gpu.paint(element());
        for (origin, pivot) in [((0.5, 0.5), CENTER), ((0.0, 0.0), CORNER)] {
            let mut turn = |degrees: f64| {
                let element = element().rotate(degrees).origin(origin.0, origin.1);
                gpu.paint(element)
            };
            // A right angle moves whole pixels.
            compare(name, &turn(90.0), |point| {
                let [x, y] = turned(point, pivot, -90.0);
                let inside = x >= 0.0 && y >= 0.0 && x < WIDTH as f64 && y < HEIGHT as f64;
                Some(if inside {
                    upright.pixel(x as usize, y as usize)
                } else {
                    PAGE
                })
            });
            compare(name, &turn(-33.0), |point| {
                upright.flat(turned(point, pivot, 33.0))
            });
        }
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn turned_nodes_nest_and_stay_inside_upright_clips() {
    let mut gpu = Gpu::new();
    let upright = gpu.paint(card());
    // The holder is centered on the card and turns it back by 30 degrees.
    let held = |radius: f64| {
        div()
            .id("clip")
            .size(280, 200)
            .at(860, 420)
            .rounded(radius)
            .overflow_hidden()
            .child(
                div()
                    .id("holder")
                    .size(280, 200)
                    .rotate(63)
                    .child(unplaced_card().absolute().left(-60).top(-20).rotate(-30)),
            )
    };
    for radius in [0.0, 60.0] {
        let picture = gpu.paint(held(radius));
        let radius = radius / UNITS;
        compare("nested", &picture, |point| {
            // The distance into the clip, whose half size is 35 by 25 pixels.
            let [x, y] =
                [0, 1].map(|axis| (point[axis] - CENTER[axis]).abs() - [35.0, 25.0][axis] + radius);
            let outside = x.max(0.0).hypot(y.max(0.0)) + x.max(y).min(0.0) - radius;
            if outside.abs() < 1.5 {
                None
            } else if outside > 0.0 {
                Some(PAGE)
            } else {
                upright.flat(turned(point, CENTER, -33.0))
            }
        });
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_node_at_the_edge_turns_without_losing_a_part() {
    let mut gpu = Gpu::new();
    let upright = gpu.paint(card());
    // The upright box starts at -140, so 140 units of it are off the stage.
    let moved = gpu.paint(unplaced_card().at(-60, 400).rotate(-90));
    let center = [140.0 / UNITS, 520.0 / UNITS];
    compare("edge", &moved, |point| {
        let [x, y] = turned(point, center, 90.0);
        let [x, y] = [x + CENTER[0] - center[0], y];
        let inside = x >= 0.0 && y >= 0.0 && x < WIDTH as f64 && y < HEIGHT as f64;
        inside.then(|| upright.pixel(x as usize, y as usize))
    });
}

/// `element` in front of white stripes.
fn striped(element: Element) -> Element {
    let stripes = (0..12).map(|i| {
        div()
            .w(40)
            .h(1080)
            .mr(40)
            .id(format!("stripe{i}"))
            .bg("#ffffff")
    });
    stack()
        .id("scene")
        .size(960, 1080)
        .child(row().id("stripes").size(960, 1080).children(stripes))
        .child(element)
}

fn glass() -> Element {
    div()
        .id("glass")
        .size(240, 240)
        .backdrop_blur(60)
        .child(div().id("dot").size(40, 40).bg("#ff0000"))
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_backdrop_blur_turns_but_not_what_is_behind_it() {
    let mut gpu = Gpu::new();
    let scene = |degrees: f64| striped(glass().at(360, 420).rotate(degrees));
    let upright = gpu.paint(scene(0.0));
    let quarter = gpu.paint(scene(90.0));
    let eighth = gpu.paint(scene(45.0));
    // The glass is 60 pixels wide around (120, 135).
    for (x, y) in [(110, 130), (100, 150), (130, 155), (120, 135)] {
        assert!(near(quarter.pixel(x, y), upright.pixel(x, y)), "{x}, {y}");
    }
    let gray = |pixel: Pixel| pixel[0] > 90 && pixel[0] < 220 && pixel[0].abs_diff(pixel[1]) < 40;
    // Past the upright box, inside the turned one.
    assert!(gray(eighth.pixel(120, 172)), "{:?}", eighth.pixel(120, 172));
    assert!(!gray(upright.pixel(120, 172)));
    // In the corner of the upright box, outside the turned one.
    assert!(
        !gray(eighth.pixel(146, 161)),
        "{:?}",
        eighth.pixel(146, 161)
    );
    assert_eq!(quarter.pixel(146, 109), [255, 0, 0, 255]);
}

fn same(name: &str, a: &Picture, b: &Picture) {
    for y in 0..HEIGHT {
        for x in 0..WIDTH {
            let (a, b) = (a.pixel(x, y), b.pixel(x, y));
            assert!(near(a, b), "{name} at {x}, {y}: {a:?} is not {b:?}");
        }
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_backdrop_blur_inside_a_turned_node_shows_what_is_behind_the_node() {
    let mut gpu = Gpu::new();
    let holder = |id: &str| div().id(id).size(240, 240);
    let placed = |element: Element| striped(element.at(360, 420));
    let clear = || div().id("glass").size(240, 240).backdrop_blur(60);
    // The holders have the size of the glass, so they turn it like itself.
    for degrees in [90.0, 45.0, -20.0] {
        let alone = gpu.paint(placed(glass().rotate(degrees)));
        let held = gpu.paint(placed(holder("a").rotate(degrees).child(glass())));
        same("held", &held, &alone);
        // Every turn samples the picture inside again, so leave the dot out.
        let alone = gpu.paint(placed(clear().rotate(degrees)));
        let nested = holder("b").rotate(degrees - 70.0).child(clear());
        let nested = gpu.paint(placed(holder("a").rotate(70).child(nested)));
        same("nested", &nested, &alone);
    }
    // A square turned by a right angle blurs the same as an upright one. The
    // holder paints below the glass, and the glass has a clip.
    let scene = |degrees: f64| {
        let window = holder("window")
            .rounded(40)
            .overflow_hidden()
            .child(glass());
        placed(
            holder("a")
                .bg("#00ff0040")
                .rotate(degrees)
                .child(window.child(div().id("after").size(40, 40).ml(160).bg("#0000ff"))),
        )
    };
    let upright = gpu.paint(scene(0.0));
    let quarter = gpu.paint(scene(90.0));
    let mut compared = 0;
    for y in 105..165 {
        for x in 90..150 {
            let color = upright.pixel(x, y);
            // The dots turn with the holder.
            let near_dot = |pixel: Pixel| pixel[0].abs_diff(pixel[2]) > 40;
            if near_dot(color) || near_dot(quarter.pixel(x, y)) {
                continue;
            }
            let corner = (x as f64 + 0.5 - 120.0).abs() + (y as f64 + 0.5 - 135.0).abs() > 50.0;
            if !corner {
                let turned = quarter.pixel(x, y);
                assert!(near(turned, color), "{x}, {y}: {turned:?} {color:?}");
                compared += 1;
            }
        }
    }
    assert!(compared > 2000, "{compared}");

    // Opacity isolates the holder, so nothing is behind the glass in it.
    let turned = || holder("a").rotate(45);
    let isolated = gpu.paint(placed(turned().opacity(0.5).child(clear())));
    let empty = gpu.paint(placed(turned()));
    same("isolated", &isolated, &empty);
    let open = gpu.paint(placed(turned().child(clear())));
    assert!(!near(open.pixel(120, 135), empty.pixel(120, 135)));
}

const BLOCKS: [Pixel; 3] = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]];

/// Colored blocks, each 200 units long, between borders 16 units wide.
fn banner(blocks: usize, height: f64) -> Element {
    let block = |i: usize| {
        let [r, g, b, _] = BLOCKS[i % BLOCKS.len()];
        div()
            .id(format!("block{i}"))
            .size(200, height)
            .bg(format!("#{r:02x}{g:02x}{b:02x}"))
    };
    row()
        .id("banner")
        .size(blocks as f64 * 200.0 + 32.0, height + 32.0)
        .border_box()
        .border(16)
        .border_color("#00ffff")
        .children((0..blocks).map(block))
}

/// The color of a banner at a point from its top left corner in pixels, or
/// `None` within `edge` of a color change.
fn banner_color([x, y]: [f64; 2], blocks: usize, height: f64, edge: f64) -> Option<Pixel> {
    let (x, y) = (x * UNITS, y * UNITS);
    let (width, height) = (blocks as f64 * 200.0 + 32.0, height + 32.0);
    let color = |x: f64, y: f64| {
        let outside = x.min(y).min(width - x).min(height - y);
        if outside < 0.0 {
            PAGE
        } else if outside < 16.0 {
            [0, 255, 255, 255]
        } else {
            BLOCKS[((x - 16.0) / 200.0) as usize % BLOCKS.len()]
        }
    };
    let here = color(x, y);
    let edge = edge * UNITS;
    [(-edge, -edge), (edge, -edge), (-edge, edge), (edge, edge)]
        .into_iter()
        .all(|(dx, dy)| color(x + dx, y + dy) == here)
        .then_some(here)
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_banner_larger_than_the_stage_is_painted_whole() {
    let mut gpu = Gpu::new();
    // The banners are centered on the stage. The last one is also higher than
    // the stage, so it needs tiles both ways.
    let center = [960.0 / UNITS, 540.0 / UNITS];
    for (blocks, height, degrees) in [
        (15, 200.0, 7.0),
        (15, 200.0, 90.0),
        (15, 200.0, 45.0),
        (15, 1200.0, 90.0),
        (15, 1400.0, -20.0),
    ] {
        let size = [blocks as f64 * 200.0 + 32.0, height + 32.0];
        let start = [960.0 - size[0] / 2.0, 540.0 - size[1] / 2.0];
        let element = || {
            banner(blocks, height)
                .at(start[0], start[1])
                .rotate(degrees)
        };
        let local = |point: [f64; 2]| {
            let [x, y] = turned(point, center, -degrees);
            [x - start[0] / UNITS, y - start[1] / UNITS]
        };
        let edge = if degrees == 90.0 { 0.0 } else { 1.5 };
        let expected = |point: [f64; 2]| banner_color(local(point), blocks, height, edge);
        let picture = gpu.paint(element());
        compare(&format!("{height} at {degrees}"), &picture, expected);

        // Effects apply once, also where two tiles meet.
        let faded = gpu.paint(element().invert(1).opacity(0.5));
        let mut seen = std::collections::BTreeMap::new();
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                let Some(color) = expected([x as f64 + 0.5, y as f64 + 0.5]) else {
                    continue;
                };
                let actual = faded.pixel(x, y);
                let first = *seen.entry(color).or_insert(actual);
                assert!(near(actual, first), "{x}, {y}: {actual:?} is not {first:?}");
            }
        }
        assert!(seen.len() >= 4, "{seen:?}");
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_blur_has_no_seam_between_tiles() {
    let mut gpu = Gpu::new();
    // Two layers are more than one quad, so they turn as a picture.
    let bar = div()
        .id("bar")
        .size(3000, 200)
        .at(-540, 440)
        .bg("#ffffff")
        .child(div().id("line").size(3000, 40).mt(40).bg("#ff0000"));
    let picture = gpu.paint(bar.blur(30).rotate(90));
    for x in 0..WIDTH {
        let color = picture.pixel(x, 0);
        for y in 0..HEIGHT {
            let actual = picture.pixel(x, y);
            assert!(near(actual, color), "{x}, {y}: {actual:?} is not {color:?}");
        }
    }
    assert!(!near(picture.pixel(240, 0), PAGE));
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn one_quad_turns_whole_wherever_its_upright_box_is() {
    let mut gpu = Gpu::new();
    let bar = || div().id("bar").size(3000, 80).bg("#ff0000");
    let photo = || image("tile.png").id("bar").size(3000, 80);
    let elements: [&dyn Fn() -> Element; 2] = [&bar, &photo];
    for element in elements {
        // Upright, all of the first one and most of the second are off stage.
        for top in [-400.0, 500.0] {
            let picture = gpu.paint(element().at(-540, top).rotate(90));
            for y in 0..HEIGHT {
                for (x, painted) in [(229, false), (230, true), (249, true), (250, false)] {
                    let is_page = near(picture.pixel(x, y), PAGE);
                    assert_eq!(is_page, !painted, "{top}: {x}, {y}");
                }
            }
        }
        // A clip around it is no box of its own.
        let window = div().id("window").size(400, 400).at(400, 400);
        let window = window.overflow_hidden();
        let upright = element().w(200);
        let picture = gpu.paint(window.child(upright.absolute().left(100).top(160).rotate(90)));
        for (y, painted) in [(124, false), (126, true), (173, true), (176, false)] {
            let is_page = near(picture.pixel(150, y), PAGE);
            assert_eq!(is_page, !painted, "clipped: {y}");
        }
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn a_box_past_the_edge_of_the_stage_keeps_its_shape() {
    let mut gpu = Gpu::new();
    let element = |blocks: usize| {
        banner(blocks, 200.0)
            .rounded(40)
            .shadow(0, 40, 0, "#ff00ff")
            .child(text("MMMM").id("text").absolute().left(40).top(60))
    };
    let whole = gpu.paint(element(4).at(400, 400));
    // Move it by whole pixels past the left and the right edge.
    for (x, moved) in [(-200.0, -150), (1600.0, 300)] {
        let cut = gpu.paint(element(4).at(x, 400));
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                let source = x as i64 - moved;
                if !(90..WIDTH as i64).contains(&source) {
                    continue;
                }
                let (a, b) = (cut.pixel(x, y), whole.pixel(source as usize, y));
                assert!(near(a, b), "{moved}: {x}, {y}: {a:?} is not {b:?}");
            }
        }
    }
}
