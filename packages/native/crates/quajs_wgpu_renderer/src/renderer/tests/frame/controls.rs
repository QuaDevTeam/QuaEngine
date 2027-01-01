//! Sliders, selects, switches and text fields as the player uses them, with the
//! intents a host receives in order.
use quajs_native_runtime::{InMemoryNativeHostApi, NativeHostApi, NativeHostInfoBuilder};
use quaui::prelude::*;
use serde_json::Value;

use super::*;
use crate::frame::PreparedNativeFrame;
use crate::input::{
    NativeKeyInput, NativePointerButton, NativePointerEvent, NativePointerEventPhase,
};
use crate::render_graph::DrawCommandParams;
use crate::renderer::interaction_feedback::frame_with_interaction_feedback;
use crate::renderer::state::{FocusAction, FocusResult};
use crate::renderer::NativeRenderer;
use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};

#[derive(Clone)]
struct Form {
    volume: f64,
    speed: usize,
    music: usize,
    quality: usize,
    pin: &'static str,
    amount: &'static str,
}

const FORM: Form = Form {
    volume: 20.0,
    speed: 1,
    music: 0,
    quality: 0,
    pin: "12",
    amount: "1",
};

impl Form {
    fn root(&self) -> Element {
        let at = |e: Element, id: &str, y: f64| e.id(id).at(100.0, y).size(200.0, 40.0);
        let speeds = [("Slow", "slow"), ("Normal", "normal"), ("Fast", "fast")];
        let levels = (0..12).map(|level| {
            let quality = action("quality").param("level", level);
            (format!("Level {level}"), quality)
        });
        let volume = range(self.volume, 0..=100).step(10);
        let volume = volume.part("progress", "volume-progress");
        let field = text_field;
        stack()
            .id("form")
            .size(1920.0, 1080.0)
            .child(at(
                volume.on_change("volume").on_commit("saved"),
                "volume",
                0.0,
            ))
            .child(at(div(), "volume-progress", 0.0))
            .child(at(slider(self.speed, speeds), "speed", 100.0))
            .child(at(
                switch(self.music, [("Off", "music-off"), ("On", "music-on")]),
                "music",
                200.0,
            ))
            .child(at(select(self.quality, levels), "quality", 300.0))
            .child(at(text("Quality"), "select-value", 300.0))
            // Under the open list.
            .child(at(button("Below").on_click("below"), "below", 360.0))
            .child(at(
                field(self.pin).password().max_length(4).on_change("pin"),
                "pin",
                800.0,
            ))
            .child(at(
                field(self.amount).number().max(3).on_change("amount"),
                "amount",
                860.0,
            ))
            .child(at(
                field("QUA-1")
                    .read_only(true)
                    .on_change("no")
                    .on_submit("copy"),
                "serial",
                920.0,
            ))
            .child(at(
                field("").placeholder("Name").on_change("name"),
                "name",
                980.0,
            ))
    }
}

struct Screen {
    renderer: NativeRenderer<RecordingBackend>,
    host: InMemoryNativeHostApi,
}

impl Screen {
    fn new(form: &Form) -> Self {
        let mut screen = Self {
            renderer: NativeRenderer::new(RecordingBackend::default()),
            host: InMemoryNativeHostApi::new(
                NativeHostInfoBuilder::new("Fixture", "dev.quajs.fixture").build(),
            ),
        };
        screen.show(form);
        screen
    }

    fn show(&mut self, form: &Form) {
        self.show_root(form.root());
    }

    fn show_root(&mut self, root: Element) {
        let root = root.compile().unwrap().root.unwrap();
        let surface = UiOverlaySurfaceProjection::new("ui/form").with_root(root);
        let overlay = UiOverlayProjection {
            interactive: Some(false),
            surface: Some(surface),
            ..UiOverlayProjection::new("form")
        };
        let view = ViewProjection {
            ui: Some(UiProjection::new(vec![overlay])),
            ..Default::default()
        };
        let layout = resolve_stage_layout(
            None,
            StageContainerInput {
                width: Some(1920.0),
                height: Some(1080.0),
                ..Default::default()
            },
        );
        self.renderer.state_mut().prepare_frame(layout, &view);
        self.renderer.emit_pending_intents(&mut self.host).unwrap();
    }

    fn pointer(&mut self, phase: NativePointerEventPhase, x: f64, y: f64) {
        let point = StageClientPoint {
            client_x: x,
            client_y: y,
        };
        let event = NativePointerEvent::new(phase, point, StageClientRectOrigin::default())
            .with_button(NativePointerButton::Primary);
        self.renderer
            .pointer_event_and_emit_intent(event, &mut self.host)
            .unwrap();
    }

    fn press(&mut self, x: f64, y: f64) {
        self.pointer(NativePointerEventPhase::Press, x, y);
    }

    fn move_to(&mut self, x: f64, y: f64) {
        self.pointer(NativePointerEventPhase::Move, x, y);
    }

    fn release(&mut self, x: f64, y: f64) {
        self.pointer(NativePointerEventPhase::Release, x, y);
    }

    fn click(&mut self, x: f64, y: f64) {
        self.press(x, y);
        self.release(x, y);
    }

    fn key(&mut self, key: &str) -> bool {
        self.input(key, None)
    }

    fn input(&mut self, key: &str, text: Option<&str>) -> bool {
        let input = NativeKeyInput::new(key, key);
        self.renderer
            .emit_focused_input(&mut self.host, input, text, true)
            .unwrap()
    }

    fn pad(&mut self, action: FocusAction) {
        let result = self.renderer.state_mut().navigate_focus(action);
        self.renderer.emit_pending_intents(&mut self.host).unwrap();
        if let FocusResult::Intent(hit) = result {
            let intent = crate::input::native_renderer_intent_from_hit(&hit);
            self.host.emit_renderer_intent(intent).unwrap();
        }
    }

    /// Actions with their value since the last call.
    fn sent(&mut self) -> Vec<String> {
        let intents = self.host.drain_renderer_intents().unwrap().into_iter();
        intents
            .map(|intent| {
                let payload: Value =
                    serde_json::from_str(intent.payload_json.as_deref().unwrap()).unwrap();
                let action = payload["action"].as_str().unwrap();
                match payload.get("value").or(payload.get("level")) {
                    Some(Value::String(text)) => format!("{action} {text:?}"),
                    Some(value) => format!("{action} {}", value.to_string().replace(".0", "")),
                    None => action.to_owned(),
                }
            })
            .collect()
    }

    fn painted(&self) -> PreparedNativeFrame {
        let state = self.renderer.state();
        let frame = state.frame().unwrap();
        frame_with_interaction_feedback(frame, state.pointer_interaction())
            .unwrap_or_else(|| frame.clone())
    }

    /// The options of the open list as painted.
    fn options(&self) -> Vec<String> {
        let frame = self.painted();
        let texts = frame.graph.commands().iter().filter_map(|command| {
            let is_option = command.id.contains("::option:");
            match &command.params {
                DrawCommandParams::Text(params) if is_option => Some(params.text.clone()),
                _ => None,
            }
        });
        texts.collect()
    }
}

const NOTHING: [&str; 0] = [];

#[test]
fn a_slider_reports_each_step_and_then_where_it_rests() {
    let mut screen = Screen::new(&FORM);
    screen.press(200.0, 20.0);
    screen.move_to(203.0, 20.0);
    // The drag goes on past the control's edges.
    screen.move_to(900.0, 700.0);
    screen.release(900.0, 700.0);
    assert_eq!(
        screen.sent(),
        ["volume 50", "volume 100", "saved 100"],
        "the engine has not projected any of them yet"
    );

    // A drag that ends where it began rests nowhere new.
    screen.show(&Form {
        volume: 100.0,
        ..FORM
    });
    screen.press(200.0, 20.0);
    screen.move_to(299.0, 20.0);
    screen.release(299.0, 20.0);
    assert_eq!(screen.sent(), ["volume 50", "volume 100"]);

    // An option slider has only its options to report.
    screen.press(110.0, 120.0);
    screen.release(110.0, 120.0);
    assert_eq!(screen.sent(), ["slow"]);
}

#[test]
fn a_cancelled_drag_still_reports_where_it_stopped() {
    let mut screen = Screen::new(&FORM);
    screen.press(200.0, 20.0);
    screen.renderer.cancel_pointer_interaction(0);
    screen
        .renderer
        .emit_pending_intents(&mut screen.host)
        .unwrap();
    assert_eq!(screen.sent(), ["volume 50", "saved 50"]);
    screen.move_to(290.0, 20.0);
    assert_eq!(screen.sent(), NOTHING);
}

#[test]
fn a_dragged_slider_ignores_late_frames_and_paints_its_position() {
    let mut screen = Screen::new(&FORM);
    let width = |screen: &Screen| {
        let frame = screen.painted();
        let mut commands = frame.graph.commands().iter();
        let progress = commands.find(|command| command.id.ends_with("volume-progress"));
        progress.map(|command| command.bounds.width)
    };
    screen.press(200.0, 20.0);
    screen.move_to(260.0, 20.0);
    // The engine answers the first step after the second one.
    screen.show(&Form {
        volume: 50.0,
        ..FORM
    });
    assert_eq!(width(&screen), Some(160.0));
    screen.release(260.0, 20.0);
    screen.show(&Form {
        volume: 80.0,
        ..FORM
    });
    assert_eq!(width(&screen), Some(160.0));
    screen.show(&Form {
        volume: 0.0,
        ..FORM
    });
    assert_eq!(width(&screen), Some(2.0));
}

#[test]
fn an_open_select_covers_what_is_below_and_takes_the_keys() {
    let mut screen = Screen::new(&FORM);
    screen.click(200.0, 320.0);
    assert_eq!(screen.options().len(), 8);
    // The list starts at 344 with a padding of 4. Its third row is over a button.
    screen.click(200.0, 344.0 + 4.0 + 42.0 * 2.5);
    assert_eq!(screen.sent(), ["quality 2"]);
    assert!(screen.options().is_empty());

    screen.click(200.0, 320.0);
    screen.key("End");
    assert_eq!(screen.options().last().unwrap(), "Level 11");
    assert_eq!(screen.sent(), NOTHING);
    assert!(screen.key("Enter"));
    assert_eq!(screen.sent(), ["quality 11"]);

    // The current option, a click elsewhere and Escape only close it.
    screen.show(&Form { quality: 1, ..FORM });
    screen.click(200.0, 320.0);
    screen.key("Space");
    assert!(screen.options().is_empty());
    screen.click(200.0, 320.0);
    screen.click(200.0, 220.0);
    assert!(screen.options().is_empty());
    screen.click(200.0, 320.0);
    screen.key("Escape");
    assert!(screen.options().is_empty());
    assert_eq!(screen.sent(), NOTHING);
    assert!(!screen.key("Escape"), "the engine gets the next one");
}

#[test]
fn a_select_without_children_gets_an_arrow_no_font_has_to_provide() {
    let mut screen = Screen::new(&FORM);
    let arrow = |screen: &Screen| {
        let frame = screen.painted();
        let mut commands = frame.graph.commands().iter();
        let arrow = commands.find(|command| command.id == "ui:form:quality:select-chevron");
        match &arrow.unwrap().params {
            DrawCommandParams::Panel(params) => (params.role.clone(), arrow.unwrap().bounds),
            other => panic!("{other:?}"),
        }
    };
    let (role, bounds) = arrow(&screen);
    assert_eq!(role, "ui-select-chevron-down");
    assert!(bounds.width > bounds.height && bounds.height > 0.0);
    assert_eq!(bounds.center()[1], 320.0);
    screen.click(200.0, 320.0);
    assert_eq!(arrow(&screen), ("ui-select-chevron-up".to_owned(), bounds));
}

#[test]
fn a_file_picker_has_no_chooser_and_sends_nothing() {
    let mut screen = Screen::new(&FORM);
    let picker = file_picker("Add")
        .on_change("picked")
        .on_cancel("cancelled");
    let picker = picker.id("files").at(100.0, 0.0).size(200.0, 40.0);
    screen.show_root(stack().id("form").size(1920.0, 1080.0).child(picker));
    screen.click(200.0, 20.0);
    screen.key("Enter");
    screen.pad(FocusAction::Activate);
    assert_eq!(screen.sent(), NOTHING);
}

#[test]
fn an_open_select_scrolls_and_survives_new_frames() {
    let mut screen = Screen::new(&FORM);
    assert!(!screen.renderer.state_mut().scroll_select(40.0));
    screen.click(200.0, 320.0);
    for _ in 0..18 {
        assert!(screen.renderer.state_mut().scroll_select(20.0));
    }
    assert_eq!(screen.options()[0], "Level 2");
    screen.show(&Form {
        volume: 60.0,
        ..FORM
    });
    assert_eq!(screen.options()[0], "Level 2");
    screen.renderer.state_mut().scroll_select(-4000.0);
    assert_eq!(screen.options()[0], "Level 0");
    assert!(screen.renderer.state_mut().close_select());
    assert!(!screen.renderer.state_mut().close_select());
}

#[test]
fn a_key_held_since_before_the_list_opened_is_still_released() {
    let mut screen = Screen::new(&FORM);
    screen.click(200.0, 320.0);
    let input = NativeKeyInput::new("Control", "ControlLeft");
    let host = &mut screen.host;
    let used = screen.renderer.emit_focused_input(host, input, None, false);
    assert!(!used.unwrap());
}

#[test]
fn a_controller_steps_sliders_and_opens_selects() {
    use FocusAction::{Activate, Left, Next, Right};
    let mut screen = Screen::new(&FORM);
    screen.pad(Next);
    screen.pad(Right);
    screen.pad(Right);
    assert_eq!(
        screen.sent(),
        ["volume 30", "saved 30", "volume 40", "saved 40"]
    );
    screen.pad(Next);
    screen.pad(Left);
    screen.pad(Left);
    assert_eq!(screen.sent(), ["slow"], "it stops at the first option");
    screen.pad(Next);
    screen.pad(Activate);
    screen.pad(Activate);
    assert_eq!(screen.sent(), ["music-on", "music-off"]);
    screen.pad(Next);
    screen.pad(Right);
    assert_eq!(screen.sent(), ["quality 1"]);
    screen.pad(Activate);
    assert_eq!(screen.options().len(), 8);
    screen.pad(Next);
    screen.pad(Next);
    assert_eq!(screen.sent(), NOTHING);
    screen.pad(Activate);
    assert_eq!(screen.sent(), ["quality 3"]);
    assert!(screen.options().is_empty());
}

#[test]
fn fields_keep_to_their_type() {
    let mut screen = Screen::new(&FORM);
    screen.click(200.0, 820.0);
    screen.input("x", Some("x"));
    screen.key("Backspace");
    assert_eq!(screen.sent(), ["pin \"12x\"", "pin \"1\""]);
    screen.show(&Form {
        pin: "1234",
        ..FORM
    });
    screen.input("5", Some("5"));
    assert_eq!(screen.sent(), NOTHING, "it is full");

    screen.click(200.0, 880.0);
    screen.input("x", Some("x"));
    screen.input("5", Some("5"));
    screen.key("ArrowUp");
    assert_eq!(screen.sent(), ["amount \"15\"", "amount \"2\""]);
    screen.show(&Form {
        amount: "3",
        ..FORM
    });
    screen.key("ArrowUp");
    assert_eq!(screen.sent(), NOTHING, "it is at its limit");

    screen.click(200.0, 940.0);
    screen.input("x", Some("x"));
    screen.key("Backspace");
    screen.key("Enter");
    assert_eq!(screen.sent(), ["copy \"QUA-1\""]);
}

#[test]
fn fields_paint_their_text_masked_or_muted() {
    let screen = Screen::new(&FORM);
    let frame = screen.painted();
    let fields: Vec<_> = frame
        .graph
        .commands()
        .iter()
        .filter_map(|command| match &command.params {
            DrawCommandParams::Text(params) if command.id.ends_with(":field-text") => {
                assert!(!command.interactive);
                Some((params.text.as_str(), command.opacity))
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        fields,
        [("••", 1.0), ("1", 1.0), ("QUA-1", 1.0), ("Name", 0.5)]
    );
}

#[test]
fn disabled_controls_take_no_input() {
    let mut screen = Screen::new(&FORM);
    let off = |e: Element, x: f64| e.at(x, 0.0).size(100.0, 40.0).disabled(true);
    let root = stack()
        .id("root")
        .size(1920.0, 1080.0)
        .child(off(range(1, 0..=9).on_change("a"), 0.0))
        .child(off(select(0, [("x", "x"), ("y", "y")]), 100.0))
        .child(off(switch(0, [("x", "x"), ("y", "y")]), 200.0));
    let frame = screen.renderer.state().frame().unwrap().clone();
    let surface =
        UiOverlaySurfaceProjection::new("ui/off").with_root(root.compile().unwrap().root.unwrap());
    let view = ViewProjection {
        ui: Some(UiProjection::new(vec![UiOverlayProjection {
            surface: Some(surface),
            ..UiOverlayProjection::new("off")
        }])),
        ..Default::default()
    };
    let layout = frame.graph.layout;
    screen.renderer.state_mut().prepare_frame(layout, &view);
    for x in [50.0, 150.0, 250.0] {
        screen.click(x, 20.0);
    }
    assert_eq!(screen.sent(), NOTHING);
    assert!(screen.options().is_empty());
}
