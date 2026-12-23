use super::support::{command, test_layout};
use super::*;

#[test]
fn sorts_commands_by_web_aligned_plane_order_and_z_index() {
    let mut graph = RenderGraph::new(test_layout());
    graph.extend([
        command("overlay", RenderPlane::Overlay, DrawCommandKind::Rect).z_index(-10),
        command("scene-front", RenderPlane::Scene, DrawCommandKind::Image).z_index(20),
        command("subject", RenderPlane::Subject, DrawCommandKind::Image),
        command("scene-back", RenderPlane::Scene, DrawCommandKind::Clear).z_index(-10),
        command("screen", RenderPlane::Screen, DrawCommandKind::UiSurface),
        command("safe", RenderPlane::Safe, DrawCommandKind::Text),
    ]);

    let ids: Vec<_> = graph
        .commands()
        .iter()
        .map(|command| command.id.as_str())
        .collect();

    assert_eq!(
        ids,
        vec![
            "scene-back",
            "scene-front",
            "subject",
            "safe",
            "overlay",
            "screen"
        ]
    );
}

#[test]
fn sorts_commands_with_extreme_internal_z_index_without_overflowing() {
    let mut graph = RenderGraph::new(test_layout());
    graph.extend([
        command("max", RenderPlane::Screen, DrawCommandKind::UiSurface).z_index(i32::MAX),
        command("min", RenderPlane::Scene, DrawCommandKind::Image).z_index(i32::MIN),
        command("normal", RenderPlane::Safe, DrawCommandKind::Text),
    ]);

    let ids: Vec<_> = graph
        .commands()
        .iter()
        .map(|command| command.id.as_str())
        .collect();

    assert_eq!(ids, vec!["min", "normal", "max"]);
}

#[test]
fn preserves_projection_order_for_commands_in_the_same_paint_layer() {
    let mut graph = RenderGraph::new(test_layout());
    graph.extend([
        command(
            "ui:settings:panel",
            RenderPlane::Screen,
            DrawCommandKind::RoundedRect,
        ),
        command(
            "ui:settings:close",
            RenderPlane::Screen,
            DrawCommandKind::RoundedRect,
        ),
        command(
            "ui:settings:field",
            RenderPlane::Screen,
            DrawCommandKind::RoundedRect,
        ),
    ]);

    let ids: Vec<_> = graph
        .commands()
        .iter()
        .map(|command| command.id.as_str())
        .collect();

    assert_eq!(
        ids,
        vec![
            "ui:settings:panel",
            "ui:settings:close",
            "ui:settings:field"
        ]
    );
}

#[test]
fn a_high_scene_z_does_not_outrank_a_negative_screen_z() {
    let mut graph = RenderGraph::new(test_layout());
    let mut scene = command("scene", RenderPlane::Scene, DrawCommandKind::Rect).z_index(i32::MAX);
    let mut screen =
        command("screen", RenderPlane::Screen, DrawCommandKind::Rect).z_index(i32::MIN);
    scene.interactive = true;
    screen.interactive = true;
    let (x, y) = (screen.bounds.x + 1.0, screen.bounds.y + 1.0);
    graph.extend([screen, scene]);
    assert_eq!(graph.commands()[1].id, "screen");
    assert_eq!(graph.hit_test(x, y).unwrap().id, "screen");
}

#[test]
fn a_nodes_group_does_not_move_the_main_command_with_the_same_id() {
    let mut graph = RenderGraph::new(test_layout());
    let group = DrawCompositeGroup {
        id: "ui:settings:card".into(),
        opacity: 0.5,
        ..Default::default()
    };
    let ids = [
        "ui:settings:card:box-shadow",
        "ui:settings:card:background-image",
        "ui:settings:card",
        "ui:settings:label",
    ];
    graph.extend(ids.map(|id| {
        let mut command = command(id, RenderPlane::Screen, DrawCommandKind::Rect);
        command.composite_groups.push(group.clone());
        command
    }));
    let order: Vec<_> = graph.commands().iter().map(|c| c.id.as_str()).collect();
    assert_eq!(order, ids);
}
