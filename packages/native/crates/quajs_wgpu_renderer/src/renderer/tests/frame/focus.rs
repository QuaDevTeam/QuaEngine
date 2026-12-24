use quaui::prelude::*;
use serde_json::{json, Value};

use super::*;
use crate::input::{NativeKeyInput, NativePointerEvent, NativePointerEventPhase};
use crate::projection::choices::{ChoiceProjection, ChoiceSetProjection};
use crate::projection::ui::{
    UiFocusRequest, UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection,
};
use crate::projection::view::ViewProjection;
use crate::projection_runtime::NativeRendererProjectionRuntime;
use crate::renderer::state::{FocusAction, FocusResult};
use crate::stage_layout::{resolve_stage_layout, StageClientPoint, StageClientRectOrigin};

fn overlay(id: &str, z_index: i32, element: Element) -> UiOverlayProjection {
    UiOverlayProjection {
        interactive: Some(false),
        z_index: Some(z_index),
        surface: Some(
            UiOverlaySurfaceProjection::new(format!("ui/{id}"))
                .with_root(element.compile().unwrap().root.unwrap()),
        ),
        ..UiOverlayProjection::new(id)
    }
}

fn named(element: Element, id: &str, x: f64) -> Element {
    element
        .id(id)
        .at(x, 100.0)
        .size(100.0, 40.0)
        .on_focus(format!("focus-{id}"))
        .on_blur(format!("blur-{id}"))
}

fn key(name: &str, x: f64) -> Element {
    named(button(name), name, x).on_click(name)
}

struct Screen {
    state: NativeRendererState,
    view: ViewProjection,
}

impl Screen {
    fn new(overlays: Vec<UiOverlayProjection>) -> Self {
        let mut screen = Self {
            state: NativeRendererState::new(),
            view: ViewProjection {
                ui: Some(UiProjection::new(Vec::new())),
                ..Default::default()
            },
        };
        screen.show(overlays);
        screen
    }

    fn ui(&mut self) -> &mut UiProjection {
        self.view.ui.as_mut().unwrap()
    }

    fn show(&mut self, overlays: Vec<UiOverlayProjection>) {
        self.ui().overlays = overlays;
        self.render();
    }

    fn render(&mut self) {
        let layout = resolve_stage_layout(
            None,
            StageContainerInput {
                width: Some(1920.0),
                height: Some(1080.0),
                ..Default::default()
            },
        );
        self.state.prepare_frame(layout, &self.view);
    }

    fn press(&mut self, x: f64, y: f64) {
        for phase in [
            NativePointerEventPhase::Press,
            NativePointerEventPhase::Release,
        ] {
            let point = StageClientPoint {
                client_x: x,
                client_y: y,
            };
            let origin = StageClientRectOrigin::default();
            self.state
                .pointer_event(NativePointerEvent::new(phase, point, origin));
        }
    }

    /// What a controller button activates.
    fn pad(&mut self, action: FocusAction) -> Option<String> {
        match self.state.navigate_focus(action) {
            FocusResult::Intent(hit) => Some(hit.intent.action.unwrap_or(hit.intent.event)),
            FocusResult::Focused => None,
            FocusResult::Unhandled => Some("unhandled".into()),
        }
    }

    /// The focus events since the last call. `!` marks a visible focus.
    fn sent(&mut self) -> Vec<String> {
        let intents = self.state.take_pending_intents().into_iter();
        intents
            .map(|hit| {
                let ring = hit.intent.metadata.get("focusVisible") == Some(&json!(true));
                let node = hit.intent.element_id.unwrap();
                assert_eq!(hit.command_id, format!("ui:{node}"));
                let (overlay, id) = node.split_once(':').unwrap();
                let action = hit.intent.action.unwrap();
                let sign = if action == format!("focus-{id}") {
                    "+"
                } else {
                    "-"
                };
                assert!(sign == "+" || action == format!("blur-{id}"));
                format!("{overlay}:{sign}{id}{}", if ring { "!" } else { "" })
            })
            .collect()
    }

    fn focused(&self) -> Option<&str> {
        self.state.pointer_interaction().focused_command_id()
    }
}

#[test]
fn a_press_focuses_without_a_ring_and_focus_outlives_the_pointer() {
    let menu = || {
        overlay(
            "menu",
            0,
            stack()
                .id("root")
                .child(key("save", 100.0))
                .child(key("load", 300.0)),
        )
    };
    let mut screen = Screen::new(vec![menu()]);
    screen.press(150.0, 120.0);
    assert_eq!(screen.sent(), ["menu:+save"]);
    // The cursor leaves the window, or the window loses focus.
    screen.state.cancel_pointer_interaction(0);
    assert_eq!(screen.focused(), Some("ui:menu:save"));
    screen.pad(FocusAction::Next);
    assert_eq!(screen.sent(), ["menu:-save", "menu:+load!"]);
    screen.press(900.0, 900.0);
    assert_eq!(screen.sent(), ["menu:-load"]);

    screen.press(150.0, 120.0);
    screen.sent();
    screen.ui().visible = false;
    screen.render();
    assert_eq!(screen.focused(), None);
    screen.ui().visible = true;
    screen.render();
    assert_eq!(screen.focused(), Some("ui:menu:save"));
    assert!(screen.sent().is_empty());
}

#[test]
fn a_dialog_holds_focus_under_a_notice_and_returns_it_to_another_overlay() {
    let hud = || overlay("hud", 0, stack().id("root").child(key("open", 100.0)));
    let toast = || overlay("toast", 20, stack().id("root").child(key("toast", 1500.0)));
    let dialog = || {
        let children = [key("yes", 500.0), key("no", 700.0).auto_focus(true)];
        let root = children.into_iter().fold(stack(), Element::child);
        overlay("dialog", 10, root.id("dialog").modal(true))
    };
    let mut screen = Screen::new(vec![hud(), toast()]);
    screen.press(150.0, 120.0);
    screen.sent();
    screen.show(vec![hud(), toast(), dialog()]);
    assert_eq!(screen.sent(), ["hud:-open", "dialog:+no"]);
    screen.press(1550.0, 120.0);
    assert!(screen.sent().is_empty());
    screen.pad(FocusAction::Next);
    assert_eq!(screen.pad(FocusAction::Activate).as_deref(), Some("yes"));
    assert_eq!(screen.sent(), ["dialog:-no", "dialog:+yes!"]);
    // The dialog fades out after the engine closed it.
    let fading = UiOverlayProjection {
        exiting: true,
        presence_opacity: 0.5,
        ..dialog()
    };
    screen.show(vec![hud(), toast(), fading]);
    assert_eq!(screen.sent(), ["hud:+open!"]);
}

#[test]
fn a_dialog_keeps_the_controller_from_story_choices() {
    let dialog = |modal| {
        overlay(
            "dialog",
            0,
            stack().id("dialog").child(key("yes", 500.0)).modal(modal),
        )
    };
    let mut screen = Screen::new(vec![dialog(false)]);
    screen.view.choices = Some(ChoiceSetProjection::new(vec![ChoiceProjection::new(
        "read", "Read",
    )]));
    screen.render();
    assert_eq!(
        screen.pad(FocusAction::Activate).as_deref(),
        Some("choice/select")
    );
    screen.show(vec![dialog(true)]);
    assert_eq!(screen.focused(), None);
    assert_eq!(screen.pad(FocusAction::Activate).as_deref(), Some("yes"));
}

#[test]
fn a_controller_reaches_text_fields_checkboxes_and_every_radio() {
    let form = stack()
        .id("root")
        .child(named(text_field("ab"), "name", 100.0))
        .child(named(checkbox(false).on_change("agree"), "agree", 300.0))
        .child(named(
            radio(true).name("size").on_change("pick"),
            "small",
            500.0,
        ))
        .child(named(
            radio(false).name("size").on_change("pick"),
            "large",
            700.0,
        ));
    let mut screen = Screen::new(vec![overlay("form", 0, form)]);
    let activated: Vec<_> = (0..4)
        .map(|_| {
            screen.pad(FocusAction::Next);
            screen.pad(FocusAction::Activate)
        })
        .collect();
    assert_eq!(
        activated,
        [None, Some("agree".into()), None, Some("pick".into())]
    );
    assert_eq!(screen.focused(), Some("ui:form:large"));
}

#[test]
fn keys_go_to_the_innermost_binding_around_the_focus() {
    let dialog = stack()
        .id("dialog")
        .modal(true)
        .on_key_down("key")
        .child(named(text_field("ab").on_change("type"), "name", 100.0))
        .child(key("own", 300.0).on_key_down("own-key"));
    let mut screen = Screen::new(vec![overlay("dialog", 0, dialog)]);
    let sent = |screen: &Screen, name| {
        let mut input = NativeKeyInput::new(name, name);
        input.modifiers.shift = true;
        let intents = screen.state.dispatch_key_event(input);
        assert_eq!(intents[0].metadata["key"], json!(name));
        assert_eq!(intents[0].metadata["shift"], json!(true));
        assert_eq!(intents[0].metadata["repeat"], json!(false));
        let actions = intents.into_iter().map(|intent| intent.action.unwrap());
        actions.collect::<Vec<_>>()
    };
    // Nothing in the dialog has focus yet.
    assert_eq!(sent(&screen, "Escape"), ["key"]);
    screen.press(150.0, 120.0);
    assert_eq!(sent(&screen, "Backspace"), ["key", "type"]);
    screen.press(350.0, 120.0);
    assert_eq!(sent(&screen, "Backspace"), ["own-key"]);
}

#[test]
fn focus_requests_apply_once_with_the_view_they_came_with() {
    let menu = || {
        overlay(
            "menu",
            0,
            stack()
                .id("root")
                .child(key("save", 100.0))
                .child(key("load", 300.0)),
        )
    };
    let request = |sequence, node: Option<&str>| UiFocusRequest {
        sequence,
        element_id: "menu".into(),
        node_id: node.map(str::to_owned),
    };
    let mut screen = Screen::new(Vec::new());
    screen.ui().focus_requests = vec![request(7, Some("load")), request(8, Some("missing"))];
    screen.show(vec![menu()]);
    assert_eq!(screen.sent(), ["menu:+load!"]);
    screen.press(150.0, 120.0);
    screen.sent();
    screen.render();
    assert_eq!(screen.focused(), Some("ui:menu:save"));
    screen.ui().focus_requests.push(request(9, None));
    screen.render();
    assert_eq!(screen.sent(), ["menu:-save"]);
}

#[test]
fn the_projection_runtime_passes_focus_events_to_the_renderer() {
    let frame =
        json!({ "view": { "ui": { "overlays": [{ "elementId": "menu", "visible": true }] } } });
    let mut runtime = NativeRendererProjectionRuntime::from_frame_json(&frame.to_string()).unwrap();
    let mut requests = |payload: Value| {
        let handled = runtime
            .apply_pipeline_event("native-ui/focus", &payload.to_string())
            .unwrap();
        let json: Value = serde_json::from_str(&runtime.project_now().unwrap().json).unwrap();
        let ui: UiProjection = serde_json::from_value(json["view"]["ui"].clone()).unwrap();
        (handled, ui.focus_requests)
    };
    assert_eq!(
        requests(json!({ "elementId": "gone", "nodeId": "save" })),
        (false, vec![])
    );
    let (handled, first) = requests(json!({ "elementId": "menu", "nodeId": "save" }));
    assert!(handled);
    assert_eq!(first[0].node_id.as_deref(), Some("save"));
    let (_, both) = requests(json!({ "elementId": "menu" }));
    assert_eq!(both[0], first[0]);
    assert_eq!(both[1].node_id, None);
    assert!(both[1].sequence > both[0].sequence);
    let last = (0..40)
        .map(|_| requests(json!({ "elementId": "menu" })).1)
        .last();
    assert_eq!(last.unwrap().len(), 16);
}
