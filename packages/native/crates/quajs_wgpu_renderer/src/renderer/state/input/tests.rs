use std::collections::BTreeSet;

use quaui::prelude::*;
use quaui::{UiSurfaceEvent, UiSurfaceNodeProjection as Node};
use serde_json::{json, Value};

use super::*;
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::projection::view::ViewProjection;
use crate::stage_layout::{resolve_stage_layout, StageContainerInput};
use NativePointerEventPhase::{Move, Press, Release};

struct Screen {
    state: NativeRendererState,
    sent: Vec<RendererIntentHit>,
}

impl Screen {
    fn new(roots: impl IntoIterator<Item = (impl Into<String>, Node)>) -> Self {
        let mut screen = Self {
            state: NativeRendererState::new(),
            sent: Vec::new(),
        };
        screen.at(0.0);
        screen.show(roots);
        screen
    }

    fn of(root: Element) -> Self {
        Self::new([("ui", root.compile().unwrap().root.unwrap())])
    }

    fn at(&mut self, time: f64) {
        self.state.clock.fixed = Some(time);
    }

    /// Show surfaces, the topmost last.
    fn show(&mut self, roots: impl IntoIterator<Item = (impl Into<String>, Node)>) {
        let overlays = roots.into_iter().enumerate().map(|(index, (id, root))| {
            let id = id.into();
            UiOverlayProjection {
                interactive: Some(false),
                z_index: Some(index as i32),
                surface: Some(UiOverlaySurfaceProjection::new(format!("ui/{id}")).with_root(root)),
                ..UiOverlayProjection::new(id)
            }
        });
        let view = ViewProjection {
            ui: Some(UiProjection::new(overlays.collect())),
            ..Default::default()
        };
        let container = StageContainerInput {
            width: Some(1920.0),
            height: Some(1080.0),
            ..Default::default()
        };
        self.state
            .prepare_frame(resolve_stage_layout(None, container), &view);
    }

    fn event(&mut self, event: NativePointerEvent) -> NativePointerEventResolution {
        let mut resolution = self.state.pointer_event(event).unwrap();
        let sent = resolution.take_intents();
        self.sent.extend(sent);
        self.sent.extend(self.state.take_pending_intents());
        resolution
    }

    fn pointer(&mut self, phase: NativePointerEventPhase, x: f64, y: f64) -> bool {
        let event = NativePointerEvent::new(phase, client(x, y), Default::default());
        self.event(event.with_button(NativePointerButton::Primary))
            .used_by_ui
    }

    /// `node action` of what was sent since the last call.
    fn did(&mut self) -> Vec<String> {
        let sent = std::mem::take(&mut self.sent).into_iter();
        sent.map(|hit| {
            let id = hit.command_id.strip_prefix("ui:ui:").unwrap().to_owned();
            format!("{id} {}", hit.intent.action.unwrap())
        })
        .collect()
    }

    fn looks(&self) -> (Option<&str>, Option<&str>) {
        let hovered = self.state.hovered_interactive_commands.get(&0);
        let pressed = self.state.active_interactive_presses.get(&0);
        (
            hovered.and_then(|id| id.strip_prefix("ui:ui:")),
            pressed.and_then(|id| id.strip_prefix("ui:ui:")),
        )
    }
}

fn client(x: f64, y: f64) -> StageClientPoint {
    StageClientPoint {
        client_x: x,
        client_y: y,
    }
}

fn point(value: &Value) -> [f64; 2] {
    [value[0].as_f64().unwrap(), value[1].as_f64().unwrap()]
}

/// JSON with every number as a rounded float.
fn n(value: &Value) -> Value {
    match value {
        Value::Number(x) => json!((x.as_f64().unwrap() * 1e6).round() / 1e6 + 0.0),
        Value::Array(list) => list.iter().map(n).collect(),
        other => other.clone(),
    }
}

/// Nodes that get a key in some sequence need a binding to take the focus.
fn focusable(node: &mut Node, keyed: &BTreeSet<&str>) {
    if keyed.contains(node.id.as_str()) {
        node.events.key_down = Some(action("key").into());
    }
    for child in &mut node.children {
        focusable(child, keyed);
    }
}

/// QuaUI's own sequences, `test/fixtures/pointer.tsx`, as window input.
#[test]
fn shared_pointer_sequences_run_in_the_renderer() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../../../quaui/test/fixtures/pointer.json"
    ))
    .unwrap();
    let sequences = fixture["sequences"].as_object().unwrap();
    let steps = || {
        sequences
            .values()
            .flat_map(|steps| steps.as_array().unwrap())
    };
    let keyed: BTreeSet<&str> = steps().filter_map(|step| step["on"].as_str()).collect();
    let session: BTreeSet<&str> = UiSurfaceEvent::ALL[9..].iter().map(|e| e.name()).collect();
    assert_eq!(session.len(), 9);
    let mut checked = 0;
    for (name, steps) in sequences {
        let mut screen = Screen::new(Vec::<(String, Node)>::new());
        // The prefix of each overlay's ids in the fixture.
        let mut prefixes: Vec<String> = Vec::new();
        for (index, step) in steps.as_array().unwrap().iter().enumerate() {
            let at = format!("{name}, step {}: {step}", index + 1);
            let outer = |prefixes: &[String], id: &str| {
                let mut found = prefixes.iter().enumerate();
                let (overlay, id) = found
                    .find_map(|(i, prefix)| Some((i, id.strip_prefix(prefix.as_str())?)))
                    .unwrap();
                format!("ui:s{overlay}:{id}")
            };
            let inner = |prefixes: &[String], id: &str| {
                let (overlay, id) = id[4..].split_once(':').unwrap();
                format!("{}{id}", prefixes[overlay.parse::<usize>().unwrap()])
            };
            if let Some(time) = step["time"].as_f64().or(step["tick"].as_f64()) {
                screen.at(time);
            }
            let modifiers = KeyModifiers {
                shift: step["shift"] == true,
                ..Default::default()
            };
            let pointer_id = step["pointer"].as_u64().unwrap_or(0);
            let mut actual = json!({});
            let phase = [("press", Press), ("move", Move), ("release", Release)]
                .into_iter()
                .find_map(|(name, phase)| Some((phase, step.get(name)?)));
            if let Some(show) = step.get("show") {
                let named: Vec<(String, &str)> = match show {
                    Value::Null => Vec::new(),
                    Value::Object(names) => names
                        .iter()
                        .map(|(prefix, name)| (prefix.clone(), name.as_str().unwrap()))
                        .collect(),
                    name => vec![(String::new(), name.as_str().unwrap())],
                };
                prefixes = named.iter().map(|(prefix, _)| prefix.clone()).collect();
                screen.show(named.iter().enumerate().map(|(index, (_, name))| {
                    let root = fixture["surfaces"][name].clone();
                    let mut root: Node = serde_json::from_value(root).unwrap();
                    focusable(&mut root, &keyed);
                    (format!("s{index}"), root)
                }));
            } else if let Some((phase, place)) = phase {
                let [x, y] = point(place);
                let button = match step["button"].as_u64().unwrap_or(0) {
                    0 => NativePointerButton::Primary,
                    1 => NativePointerButton::Auxiliary,
                    2 => NativePointerButton::Secondary,
                    other => panic!("button {other}"),
                };
                let mut event = NativePointerEvent::new(phase, client(x, y), Default::default())
                    .with_pointer_id(pointer_id)
                    .with_button(button);
                event.touch = step["touch"] == true;
                screen.event(event);
            } else if step.get("tick").is_some() {
                screen.state.tick_pointer();
            } else if step.get("cancel").is_some() {
                screen.state.cancel_pointer_interaction(0);
            } else if let Some(place) = step.get("wheel") {
                let [x, y] = point(place);
                let resolution = screen
                    .state
                    .wheel(client(x, y), point(&step["by"]), modifiers);
                let scroll = match resolution {
                    NativeWheelResolution::Unused => None,
                    NativeWheelResolution::Used(sent) => {
                        screen.sent.extend(sent);
                        None
                    }
                    NativeWheelResolution::Scroll(id, _) => Some(inner(&prefixes, &id)),
                };
                actual = json!({ "scroll": scroll });
            } else if let Some(key) = step["key"].as_str() {
                if let Some(id) = step["on"].as_str() {
                    let id = outer(&prefixes, id);
                    screen.state.pointer_interaction.focus.navigate(&id);
                    let focused = screen.state.pointer_interaction.focus.current();
                    assert_eq!(focused, Some(id.as_str()), "{at}");
                }
                let input = NativeKeyInput {
                    modifiers,
                    ..NativeKeyInput::new(key, key)
                };
                let sent = screen.state.dispatch_pointer_key(input);
                actual = json!({ "used": sent.is_some() });
                screen.sent.extend(sent.into_iter().flatten());
            } else {
                let [x, y] = point(&step["point"]);
                actual = json!({ "cursor": screen.state.cursor(client(x, y)) });
            }

            let pending = screen.state.take_pending_intents();
            let sent = std::mem::take(&mut screen.sent).into_iter().chain(pending);
            let sent: Vec<_> = sent
                .filter(|hit| session.contains(hit.intent.action.as_deref().unwrap()))
                .collect();
            let empty = Vec::new();
            let expected = step["sent"].as_array().unwrap_or(&empty);
            let names: Vec<_> = sent
                .iter()
                .map(|hit| json!([inner(&prefixes, &hit.command_id), hit.intent.action]))
                .collect();
            let wanted: Vec<_> = expected.iter().map(|e| json!([e[0], e[1]])).collect();
            assert_eq!(names, wanted, "{at}");
            for (hit, expected) in sent.iter().zip(expected) {
                let mut expected = expected[2].clone();
                if step.get("wheel").is_some() && modifiers.shift {
                    // The session leaves it to its host to turn the wheel sideways.
                    expected["deltaX"] = step["by"][1].clone();
                    expected["deltaY"] = json!(0);
                }
                for (key, value) in expected.as_object().into_iter().flatten() {
                    let actual = hit.intent.metadata.get(key).unwrap_or(&Value::Null);
                    assert_eq!(n(actual), n(value), "{key} in {at}");
                    checked += 1;
                }
            }
            let nodes = &screen.state.pointer_interaction.nodes;
            let dragging = (0..3).find_map(|id| nodes.dragging(id));
            for (field, value) in [
                ("dragging", json!(dragging.map(|id| inner(&prefixes, id)))),
                ("claimed", json!(nodes.claimed(0))),
                ("deadline", json!(nodes.deadline())),
                (
                    "captures",
                    json!([
                        nodes.captures(pointer_id, 5.0, 0.0),
                        nodes.captures(pointer_id, 0.0, 5.0)
                    ]),
                ),
            ] {
                actual[field] = value;
            }
            for (field, value) in actual.as_object().unwrap() {
                if let Some(expected) = step.get(field) {
                    assert_eq!(n(value), n(expected), "{field} after {at}");
                    checked += 1;
                }
            }
        }
    }
    assert!(checked > 200, "checked {checked}");
}

fn place(element: Element, id: &str, [x, y, width, height]: [f64; 4]) -> Element {
    element.id(id).at(x, y).size(width, height)
}

/// A row with a click, an icon that only listens and a drag handle.
fn list() -> Element {
    let icon = place(div(), "icon", [110.0, 110.0, 20.0, 20.0]).on_pointer_enter("enter");
    let grip = place(div(), "grip", [170.0, 170.0, 20.0, 20.0])
        .on_drag("drag")
        .active(|style| style.bg("#ff0000"));
    let row = place(row(), "row", [100.0, 100.0, 100.0, 100.0])
        .on_click("open")
        .on_pointer_enter("enter")
        .on_pointer_leave("leave")
        .on_pointer_down("down")
        .on_pointer_up("up")
        .on_double_click("twice")
        .children([icon, grip]);
    let other = place(button("Other"), "other", [400.0, 100.0, 100.0, 100.0]).on_click("other");
    stack().id("root").size(1920, 1080).children([row, other])
}

#[test]
fn clicks_pass_through_nodes_that_only_listen_and_come_between_the_events() {
    let mut screen = Screen::of(list());
    screen.pointer(Move, 120.0, 120.0);
    assert_eq!(screen.did(), ["row enter", "icon enter"]);
    assert_eq!(screen.looks(), (Some("row"), None));
    assert!(screen.pointer(Press, 120.0, 120.0));
    assert_eq!(screen.looks(), (Some("row"), Some("row")));
    screen.pointer(Release, 120.0, 120.0);
    assert_eq!(screen.did(), ["row down", "row up", "row open"]);
    screen.pointer(Press, 120.0, 120.0);
    screen.pointer(Release, 120.0, 120.0);
    assert_eq!(
        screen.did(),
        ["row down", "row up", "row open", "row twice"]
    );
    screen.pointer(Move, 700.0, 700.0);
    assert_eq!(screen.did(), ["row leave"]);
    assert!(!screen.pointer(Press, 700.0, 700.0), "the story's");
}

#[test]
fn pointer_events_know_their_place_and_button() {
    let mut screen = Screen::of(list());
    let event = NativePointerEvent::new(Press, client(120.0, 130.0), Default::default());
    screen.event(event.with_button(NativePointerButton::Secondary));
    let down = &screen.sent.last().unwrap().intent;
    assert_eq!(down.action.as_deref(), Some("down"));
    let data: Vec<_> = ["x", "y", "stageX", "stageY", "button"]
        .iter()
        .map(|key| down.metadata[*key].as_f64().unwrap())
        .collect();
    assert_eq!(data, [20.0, 30.0, 120.0, 130.0, 2.0]);
    let event = NativePointerEvent::new(Release, client(120.0, 130.0), Default::default());
    screen.event(event.with_button(NativePointerButton::Secondary));
    assert!(!screen.did().contains(&"row open".to_owned()));
}

#[test]
fn a_drag_keeps_the_pointer_and_its_look_until_it_ends() {
    let mut screen = Screen::of(list());
    screen.pointer(Press, 180.0, 180.0);
    assert!(screen.state.pointer_interaction().holds_pointer(0));
    screen.did();
    // The first move is already over another node.
    assert!(screen.pointer(Move, 450.0, 150.0));
    assert_eq!(screen.did(), ["row leave", "grip drag", "row enter"]);
    assert_eq!(screen.looks(), (Some("grip"), Some("grip")));
    screen.pointer(Move, 460.0, 150.0);
    assert_eq!(screen.did(), ["grip drag"]);
    assert_eq!(screen.looks(), (Some("grip"), Some("grip")));
    assert!(screen.pointer(Release, 460.0, 150.0), "no story advance");
    assert_eq!(screen.did(), ["row up", "row leave"]);
    assert_eq!(screen.looks(), (Some("other"), None));
    assert!(!screen.state.pointer_interaction().holds_pointer(0));
}

#[test]
fn a_release_far_from_the_press_drags_and_clicks_nothing() {
    let mut screen = Screen::of(list());
    screen.pointer(Press, 180.0, 180.0);
    screen.did();
    screen.pointer(Release, 190.0, 180.0);
    let did = screen.did();
    assert!(did.contains(&"grip drag".to_owned()), "{did:?}");
    assert!(!did.contains(&"row open".to_owned()), "{did:?}");
}

#[test]
fn a_panel_covers_what_is_below_it_and_leaves_the_story_its_click() {
    let below = place(button("Below"), "below", [0.0, 0.0, 200.0, 200.0]).on_click("below");
    let panel = place(panel(), "panel", [0.0, 0.0, 100.0, 200.0]);
    let mut screen = Screen::of(stack().id("root").size(1920, 1080).children([below, panel]));
    assert!(!screen.pointer(Press, 50.0, 50.0));
    screen.pointer(Release, 50.0, 50.0);
    assert!(screen.did().is_empty());
    screen.pointer(Press, 150.0, 50.0);
    screen.pointer(Release, 150.0, 50.0);
    assert_eq!(screen.did(), ["below below"]);
}
