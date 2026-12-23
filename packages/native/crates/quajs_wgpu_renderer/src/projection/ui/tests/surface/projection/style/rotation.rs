use quaui::prelude::*;

use super::*;
use crate::projection::ui::surface::{tile_pictures, Canvas};
use crate::projection::view::{build_view_render_graph, ViewProjection};
use crate::render_graph::{DrawCommand, DrawCompositeGroup, LogicalRect, RenderGraph};

const RED: u32 = 0xff0000;

fn view(children: impl IntoIterator<Item = Element>) -> ViewProjection {
    let root = stack().id("root").size(1920, 1080).children(children);
    let root = root.compile().unwrap().root.unwrap();
    ViewProjection {
        ui: Some(UiProjection::new(vec![UiOverlayProjection {
            surface: Some(UiOverlaySurfaceProjection::new("ui/test").with_root(root)),
            ..UiOverlayProjection::new("test")
        }])),
        ..Default::default()
    }
}

fn graph(children: impl IntoIterator<Item = Element>) -> RenderGraph {
    build_view_render_graph(test_layout(), &view(children))
}

fn find<'a>(graph: &'a RenderGraph, id: &str) -> &'a DrawCommand {
    let id = format!("ui:test:{id}");
    graph
        .commands()
        .iter()
        .find(|command| command.id == id)
        .unwrap_or_else(|| panic!("no {id}"))
}

fn at([x, y]: [f64; 2]) -> [f64; 2] {
    [(x * 1e6).round() / 1e6, (y * 1e6).round() / 1e6]
}

#[test]
fn a_plain_quad_turns_without_a_group() {
    let graph = graph([
        image("photo.png")
            .id("photo")
            .size(200, 100)
            .at(400, 300)
            .rotate(90),
        div()
            .id("bar")
            .size(200, 100)
            .at(800, 300)
            .bg(rgb(RED))
            .rotate(90)
            .opacity(0.5),
        // A round corner, a border or a label is more than one quad.
        div()
            .id("round")
            .size(200, 100)
            .at(1200, 300)
            .bg(rgb(RED))
            .rounded(8)
            .rotate(90),
        text("label")
            .id("text")
            .size(200, 100)
            .at(400, 600)
            .rotate(90),
    ]);
    for id in ["photo", "bar"] {
        let command = find(&graph, id);
        assert_eq!(command.params.rotation_degrees(), 90.0);
        assert!(!command
            .composite_groups
            .iter()
            .any(|group| group.is_moved()));
    }
    assert_eq!(find(&graph, "photo").stage_bounds().height, 200.0);
    for id in ["round", "text"] {
        let command = find(&graph, id);
        assert_eq!(command.params.rotation_degrees(), 0.0);
        assert!(command.composite_groups[0].is_moved());
    }
}

#[test]
fn a_node_turns_with_all_it_paints_about_its_origin() {
    let card = || {
        div()
            .id("card")
            .size(200, 100)
            .at(400, 300)
            .bg(rgb(RED))
            .border_box()
            .border(2)
            .bg_image("tile.png")
            .shadow(0, 4, 8, rgb(0))
            .child(div().id("child").size(20, 10).bg(rgb(RED)))
    };
    let upright = graph([card()]);
    assert!(upright
        .commands()
        .iter()
        .all(|command| command.composite_groups.is_empty()));

    for (card, corner) in [
        (card().rotate(90), [550.0, 250.0]),
        (card().rotate(90).origin(0, 0), [400.0, 300.0]),
    ] {
        let graph = graph([card]);
        let group = &find(&graph, "card").composite_groups[0];
        let mut parts = 0;
        for command in graph.commands() {
            if command.id.starts_with("ui:test:card") || command.id == "ui:test:child" {
                parts += 1;
                assert_eq!(
                    command.composite_groups.as_slice(),
                    std::slice::from_ref(group)
                );
                assert_eq!(command.params.rotation_degrees(), 0.0);
            }
        }
        assert!(parts >= 5, "only {parts} parts");
        // The top left corner of the box ends at the top right.
        let bounds = find(&graph, "card").bounds;
        assert_eq!(at(group.outer_point([bounds.x, bounds.y])), corner);
        let child = find(&graph, "child").stage_bounds();
        assert_eq!((child.width, child.height), (10.0, 20.0));
    }
}

#[test]
fn clips_around_a_turned_node_stay_upright() {
    let graph = graph([div()
        .id("window")
        .size(400, 400)
        .at(100, 100)
        .rounded(20)
        .overflow_hidden()
        .child(
            div()
                .id("card")
                .size(200, 100)
                .bg(rgb(RED))
                .border_box()
                .border(1)
                .rounded(5)
                .overflow_hidden()
                .rotate(45)
                .child(div().id("child").size(300, 300).bg(rgb(RED))),
        )]);
    let window = find(&graph, "window");
    let child = find(&graph, "child");
    let group = &child.composite_groups[0];
    assert_eq!(group.clip_bounds, [window.bounds]);
    assert_eq!(group.rounded_clips.len(), 1);
    assert_eq!(group.rounded_clips[0].bounds, window.bounds);
    let card = find(&graph, "card");
    assert!(card.clip_bounds.is_empty() && card.rounded_clips.is_empty());
    // Inside the card, the clip turns with it.
    assert_eq!(child.clip_bounds.len(), 1);
    assert_eq!(child.rounded_clips.len(), 1);
    assert_eq!(child.rounded_clips[0].bounds, card.bounds);
}

#[test]
fn rotation_composes_with_nesting_effects_and_shaders() {
    let graph = graph([div()
        .id("outer")
        .size(400, 200)
        .at(600, 400)
        .bg(rgb(RED))
        .border_box()
        .border(1)
        .rotate(90)
        .blur(4)
        .opacity(0.5)
        .shader(LayerShader::new("effect"))
        .child(
            div()
                .id("inner")
                .size(100, 50)
                .bg(rgb(RED))
                .border_box()
                .border(1)
                .rotate(90)
                .scale(2)
                .origin(0, 0),
        )]);
    let [effects, shader, inner] = find(&graph, "inner").composite_groups.as_slice() else {
        panic!("expected three groups")
    };
    // One pass blurs, fades and turns the picture the shader made upright.
    assert_eq!((effects.blur_radius, effects.opacity), (4.0, 0.5));
    assert!(effects.is_moved() && !shader.is_moved() && inner.is_moved());
    assert!(shader.layer_shader.is_some());
    // Two quarter turns make a half turn.
    let bounds = find(&graph, "inner").stage_bounds();
    assert_eq!(
        (bounds.width.round(), bounds.height.round()),
        (200.0, 100.0)
    );
}

#[test]
fn an_upright_picture_past_the_edge_is_painted_further_in() {
    // A vertical label along the left edge of the stage.
    let graph = graph([div()
        .id("label")
        .size(300, 40)
        .at(-110, 500)
        .bg(rgb(RED))
        .border_box()
        .border(1)
        .rotate(-90)
        .child(text("CHAPTER ONE").id("text"))]);
    let label = find(&graph, "label");
    assert!(label.bounds.x >= 0.0);
    let bounds = label.stage_bounds();
    let round = |v: f64| (v * 1e6).round() / 1e6;
    assert_eq!(
        [bounds.x, bounds.y, bounds.width, bounds.height].map(round),
        [20.0, 370.0, 40.0, 300.0]
    );
    let text = find(&graph, "text");
    assert_eq!(text.composite_groups, label.composite_groups);
    assert!(text.bounds.x >= label.bounds.x);
}

#[test]
fn a_backdrop_blur_turns_outside_the_picture_it_is_behind() {
    let graph = graph([div()
        .id("glass")
        .size(200, 100)
        .at(400, 300)
        .rounded(10)
        .backdrop_blur(8)
        .border_box()
        .border(1)
        .rotate(30)
        .opacity(0.5)]);
    let blur = find(&graph, "glass:backdrop-blur");
    assert_eq!(blur.params.rotation_degrees(), 30.0);
    assert_eq!(blur.rounded_clips[0].rotation_degrees, 30.0);
    // The blur samples what is behind the group with its own id.
    assert_eq!(blur.composite_groups.len(), 1);
    assert_eq!(blur.composite_groups[0].id, "ui:test:glass");
    assert!(!blur.composite_groups[0].is_moved());
    let [outer, picture] = find(&graph, "glass").composite_groups.as_slice() else {
        panic!("expected two groups")
    };
    assert_eq!(outer, &blur.composite_groups[0]);
    assert!(picture.is_moved());
}

fn glass() -> Element {
    div()
        .id("glass")
        .size(100, 60)
        .rounded(10)
        .backdrop_blur(8)
        .bg(rgb(RED))
}

/// A child before the glass, the glass in a window, and a child after it.
fn holder() -> Element {
    div().id("holder").size(400, 200).at(400, 300).children([
        div().id("before").size(50, 50).bg(rgb(RED)),
        div()
            .id("window")
            .size(80, 80)
            .overflow_hidden()
            .child(glass()),
        div().id("after").size(50, 50).bg(rgb(RED)),
    ])
}

#[test]
fn a_backdrop_blur_inside_a_turned_node_splits_its_picture() {
    let upright = graph([holder()]);
    let graph = graph([holder().rotate(90)]);
    let blur = find(&graph, "glass:backdrop-blur");
    assert!(blur.composite_groups.is_empty());
    assert_eq!(blur.params.rotation_degrees(), 90.0);
    // The holder is centered at 600, 400. Its window clips the glass, turned.
    let expected = |id: &str| {
        let [x, y] = find(&upright, id).bounds.center();
        [600.0 - (y - 400.0), 400.0 + (x - 600.0)]
    };
    assert_eq!(at(blur.bounds.center()), expected("glass"));
    assert!(blur.clip_bounds.is_empty());
    let [round, window] = blur.rounded_clips.as_slice() else {
        panic!("expected two clips")
    };
    assert_eq!(round.bounds, blur.bounds);
    assert_eq!(at(window.bounds.center()), expected("window"));
    assert_eq!((round.radius, window.radius), (10.0, 0.0));
    assert_eq!(
        (round.rotation_degrees, window.rotation_degrees),
        (90.0, 90.0)
    );

    // The picture before the blur, the blur, then the picture after it.
    let position = |id: &str| {
        let id = format!("ui:test:{id}");
        graph.commands().iter().position(|command| command.id == id)
    };
    let order = ["before", "glass:backdrop-blur", "glass", "after"].map(position);
    assert!(order.is_sorted() && order[0].is_some(), "{order:?}");
    let group = |id: &str| find(&graph, id).composite_groups[0].clone();
    assert_ne!(group("before").id, group("glass").id);
    assert_eq!(group("glass"), group("after"));
    assert!(group("before").is_moved() && group("after").is_moved());
}

#[test]
fn an_inner_backdrop_blur_turns_with_every_ancestor() {
    let nested = graph([div()
        .id("outer")
        .size(600, 400)
        .at(300, 200)
        .rotate(60)
        .child(holder().rotate(30))]);
    let blur = find(&nested, "glass:backdrop-blur");
    assert!(blur.composite_groups.is_empty());
    assert_eq!(blur.params.rotation_degrees(), 90.0);
    // Both are centered at 600, 400.
    let once = graph([holder().rotate(90)]);
    let expected = find(&once, "glass:backdrop-blur");
    assert_eq!(at(blur.bounds.center()), at(expected.bounds.center()));
    // The label over the glass is where it would be as well.
    let center = |graph: &RenderGraph| at(find(graph, "glass").stage_bounds().center());
    assert_eq!(center(&nested), center(&once));
}

#[test]
fn an_isolated_node_keeps_its_backdrop_blur_inside() {
    for holder in [
        holder().opacity(0.5),
        holder().blur(4),
        holder().hover(|style| style.opacity(0.5)),
        holder().shader(LayerShader::new("effect")),
    ] {
        let graph = graph([holder.rotate(30)]);
        let blur = find(&graph, "glass:backdrop-blur");
        assert_eq!(blur.params.rotation_degrees(), 0.0);
        assert!(blur.composite_groups[0].is_moved());
        assert_eq!(
            blur.composite_groups,
            find(&graph, "after").composite_groups
        );
    }
}

fn banner(x: f64, y: f64) -> Element {
    div()
        .id("banner")
        .size(3000, 100)
        .at(x, y)
        .bg(rgb(RED))
        .border_box()
        .border(2)
        .child(div().id("end").size(20, 20).ml(2900).bg(rgb(RED)))
}

/// The commands of a graph as they are submitted.
fn tiled(graph: &RenderGraph) -> Vec<DrawCommand> {
    let mut commands = graph.commands().to_vec();
    tile_pictures(&mut commands, Canvas::new(&graph.layout));
    commands
}

fn picture(command: &DrawCommand) -> Option<&DrawCompositeGroup> {
    let mut groups = command.composite_groups.iter();
    groups.find(|group| group.is_moved())
}

#[test]
fn a_picture_larger_than_the_canvas_is_submitted_in_tiles() {
    let graph = graph([banner(-540.0, 490.0).rotate(10)]);
    let group = picture(find(&graph, "banner")).unwrap();
    assert!(group.oversized);
    // Pointers meet one whole picture, also further in than one canvas shows.
    let [x, y] = group.outer_point([1700.0, 540.0]);
    assert!(find(&graph, "banner").is_at(x, y));

    let commands = tiled(&graph);
    let mut ids: Vec<_> = commands.iter().map(|command| &command.id).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), commands.len());
    let tiles: Vec<_> = commands
        .iter()
        .filter(|command| command.id.ends_with("ui:test:banner"))
        .map(|command| (command.bounds, picture(command).unwrap()))
        .collect();
    assert_eq!(tiles.len(), 2);
    let mut edges = Vec::new();
    for (bounds, group) in &tiles {
        assert!(!group.oversized);
        // Every tile puts the banner at the same place on the stage.
        let start = group.outer_point([bounds.x, bounds.y]);
        let whole = picture(find(&graph, "banner")).unwrap();
        assert_eq!(at(start), at(whole.outer_point([-540.0, 490.0])));
        // What it shows is on its canvas, with a margin.
        let clip = group.rounded_clips[0];
        assert_eq!(clip.rotation_degrees.round(), 10.0);
        let [x, y] = group.local_point(clip.bounds.center()).unwrap();
        let half = clip.bounds.width / 2.0;
        assert!(x - half >= 1.0 && x + half <= 1919.0, "{x} and {half}");
        assert!(y - 50.0 >= 0.0 && y + 50.0 <= 1080.0);
        edges.push([x - half - bounds.x, x + half - bounds.x]);
    }
    assert_eq!(edges[0][1].round(), edges[1][0].round());
}

#[test]
fn a_large_picture_is_only_moved_when_the_visible_part_fits() {
    for (banner, rotated) in [
        (banner(1200.0, 490.0), 10),
        // Upright, it is as long as the stage is high.
        (banner(-540.0, 490.0), 90),
    ] {
        let graph = graph([banner.rotate(rotated)]);
        let commands = tiled(&graph);
        assert_eq!(commands.len(), graph.commands().len());
        for (command, whole) in commands.iter().zip(graph.commands()) {
            assert_eq!(command.id, whole.id);
            let Some(group) = picture(command) else {
                continue;
            };
            assert!(group.rounded_clips.is_empty() && !group.oversized);
            assert_eq!(
                at(command.stage_bounds().center()),
                at(whole.stage_bounds().center())
            );
        }
        assert_ne!(commands, graph.commands());
    }
    // One that is off the stage is not painted.
    let graph = graph([banner(-540.0, -900.0).rotate(5)]);
    let painted = tiled(&graph);
    assert!(painted.len() < graph.commands().len());
    assert!(!painted.iter().any(|command| command.id.contains("banner")));
}

#[test]
fn a_large_picture_inside_another_gets_its_own_tiles() {
    let wide = || div().size(3000, 200).bg(rgb(RED)).border_box().border(2);
    let graph = graph([wide()
        .id("outer")
        .at(-540, 440)
        .rotate(10)
        .child(wide().id("inner").rotate(10))]);
    let commands = tiled(&graph);
    let canvas = LogicalRect {
        width: 1920.0,
        height: 1080.0,
        ..Default::default()
    };
    let inner: Vec<_> = commands
        .iter()
        .filter(|command| command.id.ends_with("ui:test:inner"))
        .collect();
    assert_eq!(inner.len(), 4);
    let mut ids: Vec<_> = inner.iter().map(|command| &command.id).collect();
    ids.dedup();
    assert_eq!(ids.len(), 4);
    for command in inner {
        assert_eq!(command.composite_groups.len(), 2);
        assert!(!command.composite_groups.iter().any(|group| group.oversized));
        assert!(!command.bounds.intersection(canvas).is_empty());
    }
}
