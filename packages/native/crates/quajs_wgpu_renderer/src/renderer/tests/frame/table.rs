//! Tables and sticky headers as the player sees and presses them.
use quaui::prelude::*;

use super::*;
use crate::input::{NativePointerEvent, NativePointerEventPhase};
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::projection::view::ViewProjection;
use crate::render_graph::{DrawCommand, DrawCommandParams};
use crate::renderer::state::{FocusAction, FocusResult};
use crate::stage_layout::{resolve_stage_layout, StageClientPoint, StageClientRectOrigin};

/// A list of 40 pixel rows in a viewport of 200 at the top left of the stage.
fn files(scroll_y: f64) -> Element {
    let head = table_row()
        .id("head")
        .header()
        .h(40)
        .sticky()
        .top(0)
        .child(table_cell("Name").id("name").on_click("sort"))
        .child(table_cell("Size").id("size").bg(rgb(0xffffff)).border(2));
    let rows = (0..10).map(|i| {
        table_row()
            .id(format!("row-{i}"))
            .h(40)
            .on_click(format!("open-{i}"))
            .child(table_cell(format!("{i}")))
            .child(table_cell("1 KB"))
    });
    scroll()
        .id("files")
        .size(300, 200)
        .scroll_y(scroll_y)
        .child(table().grid_cols(2).child(head).children(rows))
}

fn state(root: Element) -> NativeRendererState {
    let root = root.compile_in(1920.0, 1080.0).unwrap().root.unwrap();
    let view = ViewProjection {
        ui: Some(UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(UiOverlaySurfaceProjection::new("ui/files").with_root(root)),
            ..UiOverlayProjection::new("menu")
        }])),
        ..Default::default()
    };
    let size = StageContainerInput {
        width: Some(1920.0),
        height: Some(1080.0),
        ..Default::default()
    };
    let mut state = NativeRendererState::new();
    state.prepare_frame(resolve_stage_layout(None, size), &view);
    state
}

fn click(state: &mut NativeRendererState, x: f64, y: f64) -> Option<String> {
    let mut send = |phase| {
        let point = StageClientPoint {
            client_x: x,
            client_y: y,
        };
        let event = NativePointerEvent::new(phase, point, StageClientRectOrigin::default());
        state.pointer_event(event)
    };
    send(NativePointerEventPhase::Press);
    let release = send(NativePointerEventPhase::Release);
    release
        .and_then(|resolution| resolution.intent_to_dispatch)
        .and_then(|hit| hit.intent.action)
}

fn command<'a>(state: &'a NativeRendererState, id: &str) -> &'a DrawCommand {
    let graph = &state.frame().unwrap().graph;
    let id = format!("ui:menu:{id}");
    graph.commands().iter().find(|c| c.id == id).unwrap()
}

#[test]
fn rows_and_header_cells_take_clicks_and_a_sticky_header_covers_rows() {
    let mut top = state(files(0.0));
    assert_eq!(click(&mut top, 50.0, 60.0).as_deref(), Some("open-0"));
    assert_eq!(click(&mut top, 200.0, 20.0), None);

    let mut scrolled = state(files(100.0));
    assert_eq!(command(&scrolled, "head").bounds.y, 0.0);
    assert_eq!(click(&mut scrolled, 200.0, 20.0), None);
    assert_eq!(click(&mut scrolled, 50.0, 20.0).as_deref(), Some("sort"));
    assert_eq!(click(&mut scrolled, 50.0, 60.0).as_deref(), Some("open-3"));
}

#[test]
fn a_controller_reaches_header_cells_and_rows() {
    let mut state = state(files(0.0));
    let mut pad = |action| match state.navigate_focus(action) {
        FocusResult::Intent(hit) => hit.intent.action,
        _ => None,
    };
    pad(FocusAction::Next);
    assert_eq!(pad(FocusAction::Activate).as_deref(), Some("sort"));
    pad(FocusAction::Next);
    assert_eq!(pad(FocusAction::Activate).as_deref(), Some("open-0"));
}

#[test]
fn a_cell_paints_its_own_box_under_its_text() {
    let state = state(files(0.0));
    let DrawCommandParams::Panel(cell) = &command(&state, "size").params else {
        panic!("a cell with a background needs a box");
    };
    assert_eq!((cell.fill_color.as_str(), cell.border.width), ("#ffffff", 2.0));
    let DrawCommandParams::Text(text) = &command(&state, "size:text").params else {
        panic!("the text of the cell is missing");
    };
    assert_eq!((text.text.as_str(), text.padding.left), ("Size", 2.0));
    let commands = state.frame().unwrap().graph.commands();
    let at = |id: &str| commands.iter().position(|c| c.id == id).unwrap();
    assert!(at("ui:menu:size") < at("ui:menu:size:text"));
}
