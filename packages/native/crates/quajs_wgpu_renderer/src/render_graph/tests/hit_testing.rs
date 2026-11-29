use super::support::test_layout;
use super::*;

#[test]
fn hit_tests_topmost_interactive_command() {
    let mut graph = RenderGraph::new(test_layout());
    graph.extend([
        DrawCommand::new(
            "panel",
            RenderPlane::Safe,
            DrawCommandKind::RoundedRect,
            LogicalRect {
                x: 0.0,
                y: 0.0,
                width: 500.0,
                height: 300.0,
            },
        )
        .interactive(true),
        DrawCommand::new(
            "button",
            RenderPlane::Safe,
            DrawCommandKind::UiSurface,
            LogicalRect {
                x: 100.0,
                y: 100.0,
                width: 200.0,
                height: 80.0,
            },
        )
        .z_index(10)
        .interactive(true),
        DrawCommand::new(
            "toast",
            RenderPlane::Overlay,
            DrawCommandKind::UiSurface,
            LogicalRect {
                x: 120.0,
                y: 120.0,
                width: 100.0,
                height: 40.0,
            },
        ),
    ]);

    assert_eq!(graph.hit_test(150.0, 130.0).unwrap().id, "button");
    assert_eq!(graph.hit_test(10.0, 10.0).unwrap().id, "panel");
    assert!(graph.hit_test(800.0, 800.0).is_none());
}

#[test]
fn hit_test_respects_command_clip_bounds() {
    let mut graph = RenderGraph::new(test_layout());
    graph.extend([DrawCommand::new(
        "button",
        RenderPlane::Safe,
        DrawCommandKind::UiSurface,
        LogicalRect {
            x: 40.0,
            y: 40.0,
            width: 160.0,
            height: 120.0,
        },
    )
    .clip_bounds([LogicalRect {
        x: 20.0,
        y: 20.0,
        width: 220.0,
        height: 80.0,
    }])
    .interactive(true)]);

    assert_eq!(graph.hit_test(80.0, 80.0).unwrap().id, "button");
    assert!(graph.hit_test(80.0, 130.0).is_none());
}

#[test]
fn transparent_transformed_buttons_receive_hits_inside_their_css_border_box() {
    let mut graph = RenderGraph::new(test_layout());
    let mut button = DrawCommand::new(
        "button",
        RenderPlane::Safe,
        DrawCommandKind::UiSurface,
        LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 20.0,
            height: 10.0,
        },
    )
    .interactive(true);
    button.composite_groups.push(DrawCompositeGroup {
        id: "fading".into(),
        opacity: 0.0,
        transform: [1.0, 0.0, 0.0, 1.0, 8.0, 4.0],
        ..Default::default()
    });
    graph.push(button);
    assert_eq!(graph.hit_test(8.0, 4.0).unwrap().id, "button");
    assert!(graph.hit_test(28.0, 6.0).is_none());
    assert!(graph.hit_test(16.0, 14.0).is_none());
}
