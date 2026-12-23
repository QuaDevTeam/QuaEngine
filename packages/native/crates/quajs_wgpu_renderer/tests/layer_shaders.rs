#![cfg(feature = "real-wgpu-native")]

use quajs_wgpu_renderer::renderer::{
    InMemoryWgpuNativeRenderRuntimeExecutor, NativeRenderer, RealWgpuNativeRenderRuntimeDevice,
    RealWgpuNativeRenderRuntimeTarget, WgpuNativeRenderBackend, WgpuNativeRenderBackendConfig,
};
use serde_json::{json, Value};

const SWAP: &str = "fn effect(uv: vec2<f32>) -> vec4<f32> { let c = sampleLayer(uv); return vec4(mix(c.rgb, c.brg, progress * params.x), c.a); }";

type Renderer = NativeRenderer<
    WgpuNativeRenderBackend<
        InMemoryWgpuNativeRenderRuntimeExecutor<RealWgpuNativeRenderRuntimeDevice>,
    >,
>;

fn renderer() -> Renderer {
    let instance = wgpu::Instance::default();
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    eprintln!("GPU {:?}", adapter.get_info());
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: quajs_wgpu_renderer::renderer::native_renderer_required_limits(
            adapter.limits(),
        ),
        ..Default::default()
    }))
    .unwrap();
    let target = RealWgpuNativeRenderRuntimeTarget::new(
        device,
        queue,
        wgpu::TextureFormat::Bgra8UnormSrgb,
        wgpu::Extent3d {
            width: 96,
            height: 54,
            depth_or_array_layers: 1,
        },
    );
    let executor = InMemoryWgpuNativeRenderRuntimeExecutor::with_device(
        RealWgpuNativeRenderRuntimeDevice::new(target),
    );
    NativeRenderer::new(WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        executor,
    ))
}

fn render(renderer: &mut Renderer, f: &Value) -> ([u8; 4], [u8; 4]) {
    renderer
        .prepare_and_render_json_str(&f.to_string())
        .unwrap();
    let capture = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();
    let pixel =
        |x| <[u8; 4]>::try_from(&capture.rgba8[(27 * 96 + x) * 4..(27 * 96 + x + 1) * 4]).unwrap();
    (pixel(24usize), pixel(72usize))
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn composes_animated_plane_element_and_nested_subtree_on_one_device() {
    let mut renderer = renderer();
    let area = |x, width| json!({"x":x,"y":0,"width":width,"height":1080});
    let fx = |target: Value, p: f64| json!({"id":"recolor","target":target,"wgsl":SWAP,"params":[1,0,0,0],"progress":p});
    let node = json!({"kind":"node","overlay":"menu","id":"group"});
    let element = json!({"kind":"element","id":"ui:menu:child"});
    let mut frame = json!({
        "layout":{"preset":"landscape"},"container":{"width":96,"height":54,"devicePixelRatio":1},
        "view":{"ui":{"visible":true,"overlays":[{"elementId":"menu","surface":{"key":"menu","root":{
            "kind":"Box","visible":true,"id":"root","bounds":area(0,1920),"style":{"backgroundColor":"#0000ff"},"children":[
                {"kind":"Box","visible":true,"id":"group","bounds":area(0,960),"opacity":0.5,"children":[
                    {"kind":"Box","visible":true,"id":"child","bounds":area(0,960),"style":{"backgroundColor":"#ff0000"}}
                ]},
                {"kind":"Box","visible":true,"id":"sibling","bounds":area(960,960),"style":{"backgroundColor":"#ff0000"}}
            ]
        }}}]}}
    });
    let original = render(&mut renderer, &frame);
    assert_eq!(original.1, [255, 0, 0, 255]);
    let approx = |a: [u8; 4], b: [u8; 4]| {
        assert!(
            a.into_iter().zip(b).all(|(x, y)| x.abs_diff(y) <= 2),
            "actual {a:?}, expected {b:?}"
        )
    };
    approx(original.0, [128, 0, 128, 255]);
    for (progress, expected) in [
        (0.0, [128, 0, 128, 255]),
        (0.5, [64, 64, 128, 255]),
        (1.0, [0, 128, 128, 255]),
    ] {
        frame["view"]["layerShaders"] = json!([fx(node.clone(), progress)]);
        let (left, right) = render(&mut renderer, &frame);
        approx(left, expected);
        assert_eq!(right, original.1);
    }
    frame["view"]["layerShaders"] = json!([fx(element, 1.0)]);
    approx(render(&mut renderer, &frame).0, [0, 128, 128, 255]);
    frame["view"]["layerShaders"] = json!([fx(json!({"kind":"group","id":"ui:menu:group"}), 1.0)]);
    approx(render(&mut renderer, &frame).0, [0, 128, 128, 255]);
    let mut plane = fx(json!({"kind":"plane","id":"screen"}), 1.0);
    plane["id"] = json!("whole-plane");
    frame["view"]["layerShaders"] = json!([fx(node, 1.0), plane]);
    let (left, right) = render(&mut renderer, &frame);
    approx(left, [128, 0, 128, 255]);
    assert_eq!(right, [0, 255, 0, 255]);
    frame["view"]["layerShaders"] = json!([]);
    let group = &mut frame["view"]["ui"]["overlays"][0]["surface"]["root"]["children"][0];
    group["shaders"] = json!([
        {"wgsl": SWAP, "progress":1, "params":[1,0,0,0]},
        {"wgsl":"fn effect(uv: vec2<f32>) -> vec4<f32> { let c = sampleLayer(uv); return vec4(c.g, c.r, c.b, c.a); }"},
        {"wgsl":"invalid WGSL"}
    ]);
    assert_eq!(render(&mut renderer, &frame), original);
    frame["view"]["ui"]["overlays"][0]["surface"]["root"]["children"][0]["shaders"] = json!([]);
    assert_eq!(render(&mut renderer, &frame), original);
    // A shader can generate pixels from nothing. An ancestor overflow clip
    // must still apply to its output after the subtree has been shaded.
    let children = frame["view"]["ui"]["overlays"][0]["surface"]["root"]["children"]
        .as_array_mut()
        .unwrap();
    children.truncate(1);
    children[0]["opacity"] = json!(1);
    children[0]["clipChildren"] = json!(true);
    children[0]["children"][0]["bounds"] = area(0, 1920);
    children[0]["children"][0]["shaders"] =
        json!([{"wgsl":"fn effect(uv:vec2<f32>)->vec4<f32>{return vec4(0.,1.,0.,1.);}"}]);
    assert_eq!(
        render(&mut renderer, &frame),
        ([0, 255, 0, 255], [0, 0, 255, 255])
    );
    frame["view"]["ui"]["overlays"][0]["surface"]["root"]["children"][0]["style"] =
        json!({"borderRadius": 400});
    assert_eq!(render(&mut renderer, &frame).0, [0, 255, 0, 255]);
    let captured = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();
    let corner = (96 + 1) * 4;
    assert_eq!(&captured.rgba8[corner..corner + 4], &[0, 0, 255, 255]);
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn cg_endpoint_matches_settled_pixels_on_delayed_and_stopped_frames() {
    use quajs_wgpu_renderer::projection_runtime::NativeRendererProjectionRuntime;
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut renderer = renderer();
    for (name, color) in [("a", [255, 0, 0, 255]), ("b", [0, 0, 255, 255])] {
        renderer
            .backend_mut()
            .upload_decoded_texture_rgba8(
                format!("images:{name}.png"),
                RealWgpuDecodedTextureRgba8::new(1, 1, color),
            )
            .unwrap();
    }
    let track = |target: &str, property: &str, from, to| {
        json!({"target":target,"property":property,
        "interpolation":"number","keyframes":[{"at":0,"value":from},{"at":100,"value":to}]})
    };
    for shader in [false, true] {
        let mut background = json!({"mode":"layered","preparationId":"replace","layers":[
            {"id":"old","assetName":"a.png","opacity":1},{"id":"new","assetName":"b.png","opacity":0,"zIndex":1}
        ]});
        let tracks = if shader {
            background["layers"][1]["opacity"] = json!(1);
            background["shaderTransition"] = json!({"shader":{"wgsl":"fn transition(uv:vec2<f32>)->vec4<f32>{return mix(sampleFrom(uv),sampleTo(uv),progress);}","glsl":"unused"},
                "progress":0,"incomingLayerIds":["new"]});
            vec![track("backgroundTransition:replace", "progress", 0, 1)]
        } else {
            background["crossfade"] = json!({"progress":0,
                "from":{"mode":"layered","layers":[{"id":"old","assetName":"a.png","opacity":1}]},
                "to":{"mode":"layered","layers":[{"id":"new","assetName":"b.png","opacity":1}]}});
            vec![
                track("backgroundLayer:old", "opacity", 1, 0),
                track("backgroundLayer:new", "opacity", 0, 1),
                track("backgroundTransition:replace", "progress", 0, 1),
            ]
        };
        let mut frame = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54,"devicePixelRatio":1},
            "view":{"background":background,"animations":[{"id":"replace","startedAt":0,"state":"running","duration":100,
                "playbackRate":1,"fill":"forwards","resolvedTracks":tracks}]}});
        let mut runtime =
            NativeRendererProjectionRuntime::from_frame_json(&frame.to_string()).unwrap();
        let sample = |r: &mut Renderer, runtime: &mut NativeRendererProjectionRuntime, time| {
            let projected = runtime.project_at_epoch_ms(time).unwrap();
            let v: Value = serde_json::from_str(&projected.json).unwrap();
            render(r, &v).0
        };
        let mut samples = Vec::new();
        for t in [0., 50., 99., 100., 101., 160.] {
            samples.push(sample(&mut renderer, &mut runtime, t));
        }
        assert_eq!(samples[0], [255, 0, 0, 255]);
        assert_eq!(samples[1], [128, 0, 128, 255]);
        assert!(samples[2][0] <= 3 && samples[2][2] >= 252);
        assert_eq!(samples[3..], [[0, 0, 255, 255]; 3]);
        frame["view"]["animations"][0]["state"] = json!("stopped");
        frame["view"]["animations"][0]["endedAt"] = json!(101);
        runtime.replace_frame_json(&frame.to_string()).unwrap();
        assert_eq!(sample(&mut renderer, &mut runtime, 200.), samples[3]);
        frame["view"]["background"] = json!({"mode":"image","assetName":"b.png","layers":[]});
        for release in [false, true] {
            if release {
                frame["view"]["animations"] = json!([]);
            }
            runtime.replace_frame_json(&frame.to_string()).unwrap();
            assert_eq!(sample(&mut renderer, &mut runtime, 240.), samples[3]);
        }
        eprintln!("shader={shader} RGBA at 0,50,99,100,101,160ms: {samples:?}");
    }
    // Keep one shader attached to the result when fading from a translucent
    // layered picture. Applying it separately to just one side is visible.
    let mut group_frame = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54,"devicePixelRatio":1},
        "view":{"layerShaders":[{"id":"tint","target":{"kind":"group","id":"background:root"},"wgsl":SWAP,"progress":1,"params":[1,0,0,0]}],
            "background":{"mode":"layered","layers":[{"id":"a","assetName":"a.png"}]}}});
    assert_eq!(render(&mut renderer, &group_frame).0, [0, 255, 0, 255]);
    group_frame["view"]["background"]["crossfade"] = json!({"progress":0.5,
        "from":{"mode":"layered","opacity":0.5,"layers":[{"id":"a","assetName":"a.png"}]},
        "to":{"mode":"layered","layers":[{"id":"b","assetName":"b.png"}]}});
    let pictures = group_frame["view"]["background"]["crossfade"].clone();
    let tinted = render(&mut renderer, &group_frame).0;
    assert!(
        tinted
            .into_iter()
            .zip([128, 64, 0, 192])
            .all(|(a, b)| a.abs_diff(b) <= 1),
        "{tinted:?}"
    );
    let background = group_frame["view"]["background"].as_object_mut().unwrap();
    background.remove("crossfade");
    background.insert("shaderTransition".into(), json!({"progress":0.5,"incomingLayerIds":["b"],
        "shader":{"wgsl":"fn transition(uv:vec2<f32>)->vec4<f32>{return mix(sampleFrom(uv), sampleTo(uv), progress);}"},
        "pictures":pictures}));
    assert_eq!(render(&mut renderer, &group_frame).0, tinted);
    group_frame["view"]["layerShaders"] = json!([]);
    group_frame["view"]["background"]["shaderTransition"]["pictures"]["to"]["layers"] = json!([]);
    assert_eq!(render(&mut renderer, &group_frame).0, [64, 0, 0, 64]);
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn layered_background_scales_children_around_the_authored_origin() {
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut renderer = renderer();
    renderer
        .backend_mut()
        .upload_decoded_texture_rgba8(
            "images:red.png",
            RealWgpuDecodedTextureRgba8::new(1, 1, vec![255, 0, 0, 255]),
        )
        .unwrap();
    let mut frame = json!({
        "layout":{"preset":"landscape"},"container":{"width":96,"height":54,"devicePixelRatio":1},
        "view":{"background":{"mode":"layered","width":960,"height":1080,"origin":"left top",
          "x":960,"scale":0.5,"layers":[{"id":"paint","assetName":"red.png"}]}}
    });
    let mut draw = |f: &Value| {
        renderer
            .prepare_and_render_json_str(&f.to_string())
            .unwrap();
        renderer
            .backend()
            .runtime_executor()
            .device()
            .capture_frame_rgba8()
            .unwrap()
    };
    let capture = draw(&frame);
    let red = |x, y| capture.rgba8[(y * 96 + x) * 4] > 240u8;
    for (x, y, expected) in [
        (12usize, 8usize, false),
        (55, 8, true),
        (78, 8, false),
        (55, 36, false),
    ] {
        assert_eq!(red(x, y), expected, "pixel ({x}, {y})");
    }
    frame["view"]["layerShaders"] = json!([{
        "id":"split", "target":{"kind":"group","id":"background:root"},
        "wgsl":"fn effect(uv:vec2<f32>)->vec4<f32>{ let c=sampleLayer(uv); let t=step(0.5,uv.x); return vec4(c.r*t,c.r*(1.0-t),0.0,c.a); }"
    }]);
    let shaded = draw(&frame);
    for (x, expected) in [
        (55, [0, 255, 0, 255]),
        (66, [255, 0, 0, 255]),
        (78, [0, 0, 0, 0]),
    ] {
        let i = (8 * 96 + x) * 4;
        assert_eq!(&shaded.rgba8[i..i + 4], &expected, "shader UV at ({x}, 8)");
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn dissolves_two_main_images_with_the_same_draw_address() {
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut r = renderer();
    for (name, color) in [("red", [255, 0, 0, 255]), ("blue", [0, 0, 255, 255])] {
        r.backend_mut()
            .upload_decoded_texture_rgba8(
                format!("images:{name}.png"),
                RealWgpuDecodedTextureRgba8::new(1, 1, color),
            )
            .unwrap();
    }
    let f = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54},
        "view":{"background":{"mode":"layered","layers":[],"crossfade":{"progress":0.5,
          "from":{"mode":"image","assetName":"red.png"},"to":{"mode":"image","assetName":"blue.png"}}}}});
    assert_eq!(render(&mut r, &f).0, [128, 0, 128, 255]);
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn shader_can_generate_pixels_in_an_empty_node_and_plane() {
    let mut r = renderer();
    let red = "fn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(1.0, 0.0, 0.0, 1.0); }";
    let mut f = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54},
    "view":{"ui":{"visible":true,"overlays":[{"elementId":"menu","surface":{"key":"menu","root":{
       "kind":"Layer","id":"empty","visible":true,"bounds":{"x":0,"y":0,"width":960,"height":1080},
       "shaders":[{"wgsl":red,"progress":1}]
    }}}]}}});
    let (left, right) = render(&mut r, &f);
    assert_eq!(left, [255, 0, 0, 255]);
    assert_ne!(right, left);
    f["view"] = json!({"layerShaders":[{"id":"generate","target":{"kind":"plane","id":"overlay"},"wgsl":red,"progress":1}]});
    assert_eq!(render(&mut r, &f), ([255, 0, 0, 255], [255, 0, 0, 255]));
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn group_pan_reveals_content_authored_outside_the_stage() {
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut r = renderer();
    r.backend_mut()
        .upload_decoded_texture_rgba8(
            "images:red.png",
            RealWgpuDecodedTextureRgba8::new(1, 1, [255, 0, 0, 255]),
        )
        .unwrap();
    let frame = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54},
        "view":{"background":{"mode":"layered","x":-1000,"layers":[
            {"id":"enters","assetName":"red.png","x":1960,"width":960,"height":1080,"fit":"fill"}]}}});
    let (left, right) = render(&mut r, &frame);
    assert_eq!(left, [0, 0, 0, 0]);
    assert_eq!(right, [255, 0, 0, 255]);
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn presence_fade_flattens_overlapping_hud_content_before_applying_alpha() {
    let mut r = renderer();
    let frame = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54},
    "view":{"ui":{"visible":true,"overlays":[{"elementId":"hud","presenceOpacity":0.5,"surface":{"key":"hud","root":{
        "kind":"Box","id":"base","visible":true,"bounds":{"x":0,"y":0,"width":1920,"height":1080},"style":{"backgroundColor":"red"},
        "children":[{"kind":"Box","id":"cover","visible":true,"bounds":{"x":0,"y":0,"width":960,"height":1080},"style":{"backgroundColor":"blue"}}]
    }}}]}}});
    assert_eq!(render(&mut r, &frame), ([0, 0, 128, 128], [128, 0, 0, 128]));
    let mut dialogue = json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54},
        "view":{"dialogue":{"visible":true,"mode":"say","text":"Hello","speaker":"A"}}});
    let pixels = |r: &mut Renderer, frame: &Value| {
        r.prepare_and_render_json_str(&frame.to_string()).unwrap();
        r.backend()
            .runtime_executor()
            .device()
            .capture_frame_rgba8()
            .unwrap()
            .rgba8
    };
    let full = pixels(&mut r, &dialogue);
    assert!(full.iter().any(|v| *v > 100));
    dialogue["view"]["dialogue"]["presenceOpacity"] = json!(0.5);
    let faded = pixels(&mut r, &dialogue);
    assert!(full
        .iter()
        .zip(faded)
        .all(|(v, f)| (i16::from(*v) - 2 * i16::from(f)).abs() <= 2));
}

/// One device pixel is 20 stage pixels.
fn ui(root: Value) -> Value {
    json!({"layout":{"preset":"landscape"},"container":{"width":96,"height":54,"devicePixelRatio":1},
        "view":{"ui":{"visible":true,"overlays":[{"elementId":"menu","surface":{"key":"menu","root":root}}]}}})
}

fn capture(renderer: &mut Renderer, frame: &Value) -> impl Fn(usize, usize) -> [u8; 4] {
    render(renderer, frame);
    let captured = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();
    move |x, y| <[u8; 4]>::try_from(&captured.rgba8[(y * 96 + x) * 4..][..4]).unwrap()
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn filters_run_in_written_order() {
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut r = renderer();
    r.backend_mut()
        .upload_decoded_texture_rgba8(
            "images:white.png",
            RealWgpuDecodedTextureRgba8::new(1, 1, vec![255; 4]),
        )
        .unwrap();
    let half = |id: &str, x: i32, picture: bool, filter: Value| {
        let bounds = json!({"x":x,"y":0,"width":960,"height":1080});
        let mut node =
            json!({"kind":"Box","visible":true,"id":id,"bounds":bounds,"style":{"filter":filter}});
        if picture {
            node["kind"] = json!("Image");
            node["image"] = json!({"assetType":"images","assetName":"white.png"});
            node["style"]["objectFit"] = json!("fill");
        } else {
            node["children"] = json!([{"kind":"Box","visible":true,"id":format!("{id}-child"),
                "bounds":bounds,"style":{"backgroundColor":"#ffffff"}}]);
        }
        node
    };
    let dim = json!({"name":"brightness","value":0.5});
    let invert = json!({"name":"invert","value":1});
    let blur = json!({"name":"blur","value":1});
    for picture in [false, true] {
        for blurred in [false, true] {
            let steps = |a: &Value, b: &Value| {
                if blurred {
                    json!([a, blur, b])
                } else {
                    json!([a, b])
                }
            };
            let frame = ui(json!({"kind":"Box","visible":true,"id":"root",
                "bounds":{"x":0,"y":0,"width":1920,"height":1080},
                "children":[half("left", 0, picture, steps(&dim, &invert)),
                    half("right", 960, picture, steps(&invert, &dim))]}));
            let (left, right) = render(&mut r, &frame);
            // Chromium paints rgb(128, 128, 128) and black.
            assert!(
                left[..3].iter().all(|v| v.abs_diff(128) <= 1) && left[3] == 255,
                "picture={picture} blurred={blurred}: {left:?}"
            );
            assert_eq!(right, [0, 0, 0, 255], "picture={picture} blurred={blurred}");
        }
    }
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn backgrounds_repeat_at_their_natural_size_and_scale_with_the_node() {
    use quajs_wgpu_renderer::renderer::backend::wgpu::RealWgpuDecodedTextureRgba8;
    let mut r = renderer();
    // 480x480 stage pixels: 24 device pixels, red on the left, blue on the right.
    let pixels = (0..480 * 480)
        .flat_map(|i| {
            if i % 480 < 240 {
                [255, 0, 0, 255]
            } else {
                [0, 0, 255, 255]
            }
        })
        .collect::<Vec<u8>>();
    r.backend_mut()
        .upload_decoded_texture_rgba8(
            "images:tile.png",
            RealWgpuDecodedTextureRgba8::new(480, 480, pixels),
        )
        .unwrap();
    let (red, blue, none) = ([255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 0, 0]);
    let wall = |style: Value| {
        let mut style = style;
        style["backgroundImage"] = json!({"assetType":"images","assetName":"tile.png"});
        ui(json!({"kind":"Box","visible":true,"id":"wall",
            "bounds":{"x":0,"y":0,"width":1920,"height":1080},"style":style}))
    };
    let mut check = |style: Value, expected: &[(usize, usize, [u8; 4])]| {
        let pixel = capture(&mut r, &wall(style.clone()));
        for (x, y, color) in expected {
            assert_eq!(pixel(*x, *y), *color, "({x}, {y}) with {style}");
        }
    };
    check(
        json!({}),
        &[
            (5, 5, red),
            (17, 5, blue),
            (29, 30, red),
            (41, 50, blue),
            (77, 5, red),
            (89, 50, blue),
        ],
    );
    check(
        json!({"backgroundRepeat":"repeat-x"}),
        &[(5, 5, red), (89, 5, blue), (5, 30, none)],
    );
    check(
        json!({"backgroundRepeat":"no-repeat","backgroundPosition":{"x":1,"y":1}}),
        &[(5, 5, none), (77, 40, red), (89, 40, blue)],
    );
    check(
        json!({"scale":{"x":2,"y":2}}),
        &[
            (5, 5, red),
            (17, 5, red),
            (29, 5, blue),
            (41, 5, blue),
            (53, 50, red),
        ],
    );
}
