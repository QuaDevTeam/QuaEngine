use quaui::prelude::*;

use super::*;
use crate::frame::PreparedNativeFrame;
use crate::input::{
    NativePointerButton, NativePointerEvent, NativePointerEventPhase as Phase, RendererIntentHit,
};
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::projection::view::ViewProjection;
use crate::renderer::interaction_feedback::frame_with_interaction_feedback;
use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};

/// A stage with one element on it.
struct Screen(NativeRendererState);

impl Screen {
    fn new(element: Element) -> Self {
        let root = stack().id("root").size(1920, 1080).child(element);
        let root = root.compile().unwrap().root.unwrap();
        let mut state = NativeRendererState::new();
        state.prepare_frame(
            test_layout(),
            &ViewProjection {
                ui: Some(UiProjection::new(vec![UiOverlayProjection {
                    surface: Some(UiOverlaySurfaceProjection::new("ui/test").with_root(root)),
                    ..UiOverlayProjection::new("test")
                }])),
                ..Default::default()
            },
        );
        Self(state)
    }

    fn send(&mut self, phase: Phase, [x, y]: [f64; 2]) -> Option<RendererIntentHit> {
        let layout = test_layout();
        let event = NativePointerEvent {
            pointer_id: 1,
            phase,
            point: StageClientPoint {
                client_x: layout.viewport_x + x * layout.scale,
                client_y: layout.viewport_y + y * layout.scale,
            },
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        };
        self.0.pointer_event(event).unwrap().intent_to_dispatch
    }

    fn click(&mut self, point: [f64; 2]) -> Option<RendererIntentHit> {
        self.send(Phase::Press, point);
        self.send(Phase::Release, point)
    }

    fn painted(&self) -> PreparedNativeFrame {
        let frame = self.0.frame().unwrap();
        frame_with_interaction_feedback(frame, self.0.pointer_interaction()).unwrap()
    }
}

#[test]
fn pointer_positions_are_in_the_turned_node() {
    // The box is painted 100 wide and 200 high around (500, 350).
    let mut screen = Screen::new(
        div()
            .id("pad")
            .size(200, 100)
            .at(400, 300)
            .border_box()
            .border(1)
            .rotate(90)
            .on_pointer_down("down"),
    );
    let hit = screen.send(Phase::Press, [530.0, 270.0]).unwrap();
    let [x, y] = ["x", "y"].map(|axis| hit.intent.metadata[axis].as_f64().unwrap().round());
    assert_eq!([x, y], [20.0, 20.0]);
    assert!(screen.send(Phase::Press, [420.0, 350.0]).is_none());
}

#[test]
fn a_turned_slider_runs_down_the_screen() {
    let mut screen = Screen::new(
        slider(0, [("Low", "low"), ("Mid", "mid"), ("High", "high")])
            .id("volume")
            .size(200, 100)
            .at(400, 300)
            .rotate(90),
    );
    screen.send(Phase::Press, [500.0, 260.0]);
    let release = screen.send(Phase::Release, [500.0, 445.0]).unwrap();
    assert_eq!(release.intent.action.as_deref(), Some("high"));
}

#[test]
fn a_popup_leaves_the_clips_around_its_turned_control() {
    let mut screen = Screen::new(
        div()
            .id("window")
            .size(200, 60)
            .at(400, 300)
            .overflow_hidden()
            .child(
                select(0, [("One", "one"), ("Two", "two")])
                    .id("choice")
                    .size(200, 60)
                    .bg(rgb(0xff0000))
                    .rotate(180)
                    .child(text("One").id("select-value")),
            ),
    );
    screen.click([500.0, 330.0]);
    let frame = screen.painted();
    let option = frame
        .graph
        .commands()
        .iter()
        .find(|command| command.id == "ui:test:choice::option:1::panel")
        .unwrap();
    let group = &option.composite_groups[0];
    assert!(group.is_moved() && group.clip_bounds.is_empty());
    assert_ne!(group.id, "ui:test:choice");
    // It opens below the control, which is upside down.
    let [x, y] = option.bounds.center();
    let [x, y] = option.stage_point(x, y);
    assert!(y < 300.0, "{y}");
    let chosen = screen.click([x, y]).unwrap();
    assert_eq!(chosen.intent.action.as_deref(), Some("two"));
}

#[test]
fn a_banner_larger_than_the_stage_is_submitted_in_tiles() {
    let banner = |id: &str| {
        let label = text("Wide").id("label").absolute().left(2000).top(10);
        let banner = div().id(id).size(3000, 100).at(-540, 490).child(label);
        banner.border_box().border(2)
    };
    let mut screen = Screen::new(banner("banner").on_click("open").rotate(10));
    let mut backend = RecordingBackend::default();
    let ids = |backend: &RecordingBackend| -> Vec<String> {
        let batches = backend.submissions.last().unwrap().passes.iter();
        let commands = batches.flat_map(|pass| &pass.batches);
        let commands = commands.flat_map(|batch| &batch.commands);
        commands.map(|draw| draw.command.id.clone()).collect()
    };
    screen.0.submit_latest_frame(&mut backend).unwrap();
    for id in ["ui:test:banner", "ui:test:label"] {
        let copies = ids(&backend).iter().filter(|own| own.ends_with(id)).count();
        assert_eq!(copies, 2, "{id}");
    }
    // Pointers and focus find one banner, wherever it was painted.
    let commands = screen.0.frame().unwrap().graph.commands();
    let banners = commands.iter().filter(|c| c.id.ends_with("ui:test:banner"));
    assert_eq!(banners.count(), 1);
    let (sin, cos) = 10f64.to_radians().sin_cos();
    for along in [-900.0, 0.0, 900.0] {
        let hit = screen.click([960.0 + along * cos, 540.0 + along * sin]);
        assert_eq!(hit.unwrap().command_id, "ui:test:banner");
    }

    // Upright, it is one box again.
    let mut screen = Screen::new(banner("banner"));
    screen.0.submit_latest_frame(&mut backend).unwrap();
    assert!(!ids(&backend).iter().any(|id| id.starts_with("tile-")));
}
