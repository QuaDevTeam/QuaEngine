use quaui::prelude::*;

use super::*;
use crate::render_graph::{DrawCommand, DrawCompositeGroup, MediaOrigin};

fn commands(element: Element) -> Vec<DrawCommand> {
    let root = element.compile().unwrap().root.unwrap();
    let ui = UiProjection::new(vec![UiOverlayProjection {
        surface: Some(UiOverlaySurfaceProjection::new("ui/test").with_root(root)),
        ..UiOverlayProjection::new("test")
    }]);
    build_ui_commands(&test_layout(), &ui)
}

fn find<'a>(commands: &'a [DrawCommand], id: &str) -> &'a DrawCommand {
    commands.iter().find(|command| command.id == id).unwrap()
}

/// What the color steps of a group make of white.
fn white_through(group: &DrawCompositeGroup) -> f32 {
    group.color_steps().iter().fold(1.0, |value, step| {
        let [r, g, b, offset] = step.0[0];
        ((r + g + b) * value + offset).clamp(0.0, 1.0)
    })
}

#[test]
fn filters_apply_to_the_subtree_in_written_order() {
    let commands = commands(
        panel()
            .id("card")
            .size(200, 100)
            .bg(rgb(0xffffff))
            .opacity(0.5)
            .invert(1)
            .blur(4)
            .brightness(0.5)
            .contrast(2)
            .child(panel().id("child").size(20, 10).bg(rgb(0xffffff))),
    );
    for id in ["ui:test:card", "ui:test:child"] {
        // Outermost first. A blur starts a pass, and opacity comes last.
        let [outer, inner] = find(&commands, id).composite_groups.as_slice() else {
            panic!("{id} should be in two filter passes")
        };
        assert_eq!((outer.id.as_str(), outer.opacity), ("ui:test:card", 0.5));
        assert_eq!((outer.blur_radius, outer.color_steps().len()), (4.0, 2));
        assert_eq!(white_through(outer), 0.5);
        assert_eq!((inner.blur_radius, inner.opacity), (0.0, 1.0));
        assert_eq!(white_through(inner), 0.0);
    }
}

#[test]
fn a_lone_picture_is_filtered_while_it_is_sampled() {
    let picture = |order: fn(Element) -> Element| {
        let commands = commands(order(image("photo.png").id("photo").size(100, 100)));
        let command = find(&commands, "ui:test:photo");
        assert!(command.composite_groups.is_empty());
        let DrawCommandParams::Image(params) = &command.params else {
            panic!("expected image params")
        };
        let [r, g, b, offset] = params.color_matrix.unwrap().0[0];
        r + g + b + offset
    };
    assert_eq!(picture(|e| e.brightness(0.5).invert(1)), 0.5);
    assert_eq!(picture(|e| e.invert(1).brightness(0.5)), 0.0);
}

#[test]
fn background_images_keep_their_natural_size_and_repeat_by_default() {
    let params = |element: Element| {
        let commands = commands(element.id("wall").size(400, 300).bg_image("tile.png"));
        match &find(&commands, "ui:test:wall:background-image").params {
            DrawCommandParams::Image(params) => params.clone(),
            params => panic!("expected image params, got {params:?}"),
        }
    };
    let default = params(panel());
    assert_eq!(default.fit, MediaFit::None);
    assert_eq!(default.origin, MediaOrigin { x: 0.0, y: 0.0 });
    assert_eq!(default.sampling.repeat, Some([true, true]));
    let row = params(panel().bg_repeat(BackgroundRepeat::RepeatX));
    assert_eq!(row.sampling.repeat, Some([true, false]));
}

#[test]
fn a_scaled_node_magnifies_its_text_borders_and_descendants() {
    let commands = commands(
        panel()
            .id("card")
            .at(100, 100)
            .size(200, 100)
            .scale(2)
            .origin(0, 0)
            .border(3)
            .border_color(rgb(0xffffff))
            .rounded(8)
            .child(
                text("Hi")
                    .id("label")
                    .at(110, 120)
                    .size(80, 20)
                    .text_size(16),
            ),
    );
    let card = find(&commands, "ui:test:card");
    // The border adds to the authored width, as with `content-box`.
    assert_eq!((card.bounds.x, card.bounds.width), (100.0, 412.0));
    let DrawCommandParams::Panel(panel) = &card.params else {
        panic!("expected panel params")
    };
    assert_eq!((panel.border.width, panel.corner_radius), (6.0, 16.0));
    let label = find(&commands, "ui:test:label");
    assert_eq!((label.bounds.x, label.bounds.y), (120.0, 140.0));
    let DrawCommandParams::Text(text) = &label.params else {
        panic!("expected text params")
    };
    assert_eq!(text.font_size, 32.0);
}
