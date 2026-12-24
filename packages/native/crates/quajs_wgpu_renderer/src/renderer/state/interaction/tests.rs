use quaui::prelude::*;

use super::*;
use crate::input::{NativePointerEvent, NativePointerEventPhase};
use crate::projection::text_measure::NoFonts;
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::render_graph::{DrawCommand, DrawCommandParams};
use crate::renderer::state::FocusAction;
use crate::stage_layout::{
    resolve_stage_layout, StageClientPoint, StageClientRectOrigin, StageContainerInput,
};

mod text_runs;

fn view(element: Element) -> ViewProjection {
    let root = element.compile().unwrap().root.unwrap();
    ViewProjection {
        ui: Some(UiProjection::new(vec![UiOverlayProjection {
            surface: Some(UiOverlaySurfaceProjection::new("ui/test").with_root(root)),
            ..UiOverlayProjection::new("menu")
        }])),
        ..Default::default()
    }
}

struct Screen {
    state: NativeRendererState,
}

impl Screen {
    fn new(element: Element) -> Self {
        let mut screen = Self {
            state: NativeRendererState::new(),
        };
        screen.at(0.0).show(element);
        screen
    }

    fn at(&mut self, now: f64) -> &mut Self {
        self.state.clock.fixed = Some(now);
        self
    }

    fn show(&mut self, element: Element) {
        let layout = resolve_stage_layout(
            None,
            StageContainerInput {
                width: Some(1920.0),
                height: Some(1080.0),
                ..Default::default()
            },
        );
        self.state.prepare_frame(layout, &view(element));
    }

    fn pointer(&mut self, phase: NativePointerEventPhase, x: f64, y: f64) -> bool {
        let point = StageClientPoint {
            client_x: x,
            client_y: y,
        };
        let event = NativePointerEvent::new(phase, point, StageClientRectOrigin::default());
        self.state
            .pointer_event(event)
            .unwrap()
            .visual_state_changed
    }

    fn painted(&mut self, id: &str) -> DrawCommand {
        self.state.pose_frame(&NoFonts);
        let frame = self.state.painted_frame().unwrap();
        let id = format!("ui:menu:{id}");
        let mut commands = frame.graph.commands().iter();
        commands.find(|command| command.id == id).unwrap().clone()
    }

    fn x(&mut self, id: &str) -> f64 {
        self.painted(id).bounds.x
    }
}

fn fill(command: &DrawCommand) -> &str {
    match &command.params {
        DrawCommandParams::Panel(panel) => &panel.fill_color,
        params => panic!("expected a panel, got {params:?}"),
    }
}

fn card() -> Element {
    panel()
        .id("card")
        .size(200, 100)
        .bg(rgb(0x000000))
        .on_click("open")
        .transition(TransitionProperty::Transform, 100, Easing::Linear)
        .hover(|s| s.translate(100, 0).scale(2))
        .child(
            panel()
                .id("label")
                .at(20, 10)
                .size(40, 20)
                .bg(rgb(0xff0000)),
        )
}

#[test]
fn descendants_move_and_scale_with_a_hovered_parent() {
    let mut screen = Screen::new(card());
    assert!(!screen.state.has_active_interaction_transition());
    assert_eq!(screen.x("label"), 20.0);

    assert!(screen.pointer(NativePointerEventPhase::Move, 50.0, 50.0));
    // Twice the size around its centre, 100 to the right.
    for (now, card, label, width) in [
        (0.0, 0.0, 20.0, 40.0),
        (50.0, 0.0, 30.0, 60.0),
        (100.0, 0.0, 40.0, 80.0),
        (500.0, 0.0, 40.0, 80.0),
    ] {
        screen.at(now);
        assert_eq!(screen.x("card"), card, "{now}");
        let painted = screen.painted("label");
        assert_eq!((painted.bounds.x, painted.bounds.width), (label, width));
        assert_eq!(painted.magnification, [width / 40.0; 2]);
        let active = screen.state.has_active_interaction_transition();
        assert_eq!(active, now < 100.0, "{now}");
    }
    // Hit tests stay on the resting box, so the pointer cannot make it flicker.
    let resting = screen.state.frame().unwrap().graph.hit_test(210.0, 50.0);
    assert!(resting.is_none_or(|hit| hit.id != "ui:menu:card"));

    // Turning back half-way takes the half that was covered.
    screen.pointer(NativePointerEventPhase::Move, 900.0, 900.0);
    screen.at(550.0);
    assert_eq!(screen.x("label"), 30.0);
    screen.pointer(NativePointerEventPhase::Move, 50.0, 50.0);
    assert_eq!(screen.x("label"), 30.0);
    screen.at(600.0);
    assert_eq!(screen.x("label"), 40.0);
}

#[test]
fn a_transition_ends_with_a_frame_of_its_final_state() {
    let mut screen = Screen::new(card());
    screen.pointer(NativePointerEventPhase::Move, 50.0, 50.0);
    screen.at(99.0).painted("card");
    // The host was busy past the end. It still has to draw the last frame.
    screen.at(200.0);
    assert!(screen.state.has_active_interaction_transition());
    assert_eq!(screen.x("label"), 40.0);
    assert!(!screen.state.has_active_interaction_transition());
}

#[test]
fn states_follow_the_shared_priority() {
    let button = || {
        panel()
            .size(200, 100)
            .on_click("open")
            .hover(|s| s.bg(rgb(0x000001)))
            .focus(|s| s.bg(rgb(0x000002)))
            .focus_visible(|s| s.bg(rgb(0x000003)))
            .active(|s| s.bg(rgb(0x000004)))
    };
    let mut screen = Screen::new(row().size(1920, 1080).children([
        button().id("a").bg(rgb(0x000000)),
        button().id("b").bg(rgb(0x000000)),
    ]));
    let expect = |screen: &mut Screen, a: &str, b: &str| {
        assert_eq!(fill(&screen.painted("a")), a);
        assert_eq!(fill(&screen.painted("b")), b);
    };
    use NativePointerEventPhase::{Move, Press, Release};
    expect(&mut screen, "#000000", "#000000");
    screen.pointer(Move, 50.0, 50.0);
    expect(&mut screen, "#000001", "#000000");
    screen.pointer(Press, 50.0, 50.0);
    expect(&mut screen, "#000004", "#000000");
    // A pointer focuses without a visible focus ring.
    screen.pointer(Release, 50.0, 50.0);
    expect(&mut screen, "#000002", "#000000");
    // A key shows it, even under a resting pointer.
    screen.state.navigate_focus(FocusAction::Next);
    expect(&mut screen, "#000001", "#000003");
    screen.pointer(Move, 250.0, 50.0);
    expect(&mut screen, "#000000", "#000003");
    screen.pointer(Press, 250.0, 50.0);
    expect(&mut screen, "#000000", "#000004");
}

#[test]
fn a_new_style_transitions_and_a_new_node_does_not() {
    let badge = |x: f64| {
        panel().id("root").size(400, 100).child(
            panel().id("badge").at(x, 0).size(40, 20).transition(
                TransitionProperty::Translate,
                100,
                Easing::Linear,
            ),
        )
    };
    let mut screen = Screen::new(badge(0.0));
    assert_eq!(screen.x("badge"), 0.0);
    screen.show(badge(80.0));
    assert!(screen.state.has_active_interaction_transition());
    screen.at(25.0);
    assert_eq!(screen.x("badge"), 20.0);
    screen.at(100.0);
    assert_eq!(screen.x("badge"), 80.0);

    // Screens without states or transitions keep no copy of the view.
    screen.show(panel().id("plain").size(10, 10).bg(rgb(0x000000)));
    assert!(screen.state.interactive.is_none());
    screen.show(badge(40.0));
    assert!(!screen.state.has_active_interaction_transition());
    assert_eq!(screen.x("badge"), 40.0);
}

#[test]
fn pointer_handlers_receive_the_pixels_of_a_scaled_node() {
    let mut screen = Screen::new(
        panel().id("root").size(400, 400).child(
            panel()
                .id("pad")
                .at(100, 100)
                .size(100, 100)
                .scale(2)
                .origin(0, 0)
                .on_pointer_down("draw"),
        ),
    );
    let event = NativePointerEvent::new(
        NativePointerEventPhase::Press,
        StageClientPoint {
            client_x: 150.0,
            client_y: 280.0,
        },
        StageClientRectOrigin::default(),
    );
    let hit = screen.state.pointer_event(event).unwrap();
    let metadata = hit.intent_to_dispatch.unwrap().intent.metadata;
    assert_eq!(
        (&metadata["x"], &metadata["y"]),
        (&25.0.into(), &90.0.into())
    );
}

/// Exercises the paint consumer: every color of a transition must parse.
#[cfg(feature = "wgpu-backend")]
#[test]
fn every_hover_transition_frame_keeps_button_and_label_drawable() {
    use crate::renderer::backend::WgpuNativeRenderBackend;

    for background in ["#315e53", "transparent", "rgba(49,94,83,0.5)"] {
        let mut screen = Screen::new(
            button("Continue")
                .id("continue")
                .size(180, 56)
                .bg(background)
                .text_color(rgb(0xffffff))
                .on_click("continue")
                .transition(TransitionProperty::All, 160, Easing::Ease)
                .hover(|s| s.bg(rgb(0x23483f)).text_color(rgb(0xffe8b3))),
        );
        let mut backend = WgpuNativeRenderBackend::new(Default::default());
        let mut clock = 0.0;
        // Include settled entry/exit and interrupted reversals, sampling
        // faster than a 60Hz frame rather than testing only the endpoints.
        for (hovered, duration) in [
            (true, 200),
            (false, 48),
            (true, 16),
            (false, 16),
            (true, 200),
            (false, 200),
        ] {
            let x = if hovered { 40.0 } else { 900.0 };
            screen
                .at(clock)
                .pointer(NativePointerEventPhase::Move, x, 20.0);
            for elapsed in (0..=duration).step_by(8) {
                let now = clock + f64::from(elapsed);
                screen
                    .at(now)
                    .state
                    .submit_latest_frame(&mut backend)
                    .unwrap();
                let mesh = backend.mesh_plans().last().unwrap();
                assert_eq!(mesh.invalid_paint_count, 0, "{background} at {now}ms");
                let label = mesh.passes[0]
                    .quads
                    .iter()
                    .find(|q| q.text_overlay.is_some());
                assert!(label.unwrap().is_visible(), "label disappeared at {now}ms");
            }
            clock += f64::from(duration);
        }
    }
}
