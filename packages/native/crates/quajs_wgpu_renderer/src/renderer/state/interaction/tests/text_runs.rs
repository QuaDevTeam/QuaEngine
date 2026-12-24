//! Text of several styles: where its pieces are drawn, and links in it.
use quaui::prelude::*;
use serde_json::{json, Value};

use super::super::*;
use crate::input::{NativePointerEvent, NativePointerEventPhase as Phase};
use crate::projection::text_measure::{NoFonts, TextLineMetrics, TextMeasurer};
use crate::projection::ui::{UiOverlayProjection, UiOverlaySurfaceProjection, UiProjection};
use crate::render_graph::{
    DrawCommand, DrawCommandParams, LogicalRect, TextDecorationDrawParam, TextDrawParams,
};
use crate::renderer::parse_native_renderer_json_frame_input;
use crate::renderer::state::{FocusAction, FocusResult};
use crate::stage_layout::{
    resolve_stage_layout, StageClientPoint, StageClientRectOrigin, StageContainerInput,
};

/// Every character is half as wide as its font is tall, and reaches 0.75 above
/// the baseline and 0.25 below.
struct Halves;

impl TextMeasurer for Halves {
    fn paragraph_height(&self, _: &TextDrawParams, _: f64) -> Option<f64> {
        None
    }

    fn line(&self, text: &TextDrawParams) -> Option<TextLineMetrics> {
        let size = text.font_size;
        Some(TextLineMetrics {
            width: text.text.chars().count() as f64 * size / 2.0,
            ascent: size * 0.75,
            descent: size * 0.25,
            normal_height: size * 1.5,
        })
    }
}

struct Page {
    state: NativeRendererState,
    view: ViewProjection,
}

impl Page {
    fn new(element: Element, fonts: &dyn TextMeasurer) -> Self {
        let root = element.compile().unwrap().root.unwrap();
        let overlay = UiOverlayProjection {
            interactive: Some(false),
            surface: Some(UiOverlaySurfaceProjection::new("ui/page").with_root(root)),
            ..UiOverlayProjection::new("page")
        };
        let mut page = Self {
            state: NativeRendererState::new(),
            view: ViewProjection {
                ui: Some(UiProjection::new(vec![overlay])),
                ..Default::default()
            },
        };
        let container = StageContainerInput {
            width: Some(1920.0),
            height: Some(1080.0),
            ..Default::default()
        };
        let layout = resolve_stage_layout(None, container);
        page.state
            .prepare_frame_with_measurement(layout, &page.view, fonts);
        page
    }

    fn commands(&mut self) -> Vec<DrawCommand> {
        self.state.pose_frame(&Halves);
        self.state
            .painted_frame()
            .unwrap()
            .graph
            .commands()
            .to_vec()
    }

    fn command(&mut self, id: &str) -> DrawCommand {
        let commands = self.commands();
        let found = commands.iter().find(|command| command.id == id);
        found.unwrap_or_else(|| panic!("no {id}")).clone()
    }

    /// The text, position, font size and color of the drawn pieces.
    fn pieces(&mut self) -> Vec<(String, f64, f64, f64, String)> {
        self.commands()
            .into_iter()
            .filter(|command| command.id.contains(":text-") && !command.id.contains("shadow"))
            .filter_map(|command| match command.params {
                DrawCommandParams::Text(text) => {
                    let (x, y) = (
                        command.bounds.x + text.padding.left,
                        command.bounds.y + text.padding.top,
                    );
                    Some((text.text, x, y, text.font_size, text.color))
                }
                _ => None,
            })
            .collect()
    }

    fn pointer(&mut self, phase: Phase, x: f64, y: f64) -> Option<String> {
        let point = StageClientPoint {
            client_x: x,
            client_y: y,
        };
        let event = NativePointerEvent::new(phase, point, StageClientRectOrigin::default());
        let hit = self.state.pointer_event(event)?.intent_to_dispatch?;
        assert_eq!(hit.command_id, "ui:page:open");
        assert_eq!(hit.intent.element_id.as_deref(), Some("page:open"));
        hit.intent.action
    }
}

/// `Go to ` in 20, then a link that wraps after `my`.
fn note(link: Element) -> Element {
    text("Go to ")
        .span(link.id("open").on_click("open-folder"))
        .id("note")
        .at(100.0, 50.0)
        .size(100.0, 90.0)
        .text_size(20.0)
        .text_color("#ffffff")
}

fn rect(x: f64, y: f64, width: f64, height: f64) -> LogicalRect {
    LogicalRect {
        x,
        y,
        width,
        height,
    }
}

#[test]
fn pieces_share_a_baseline_in_the_fonts_of_the_renderer() {
    let element = text("Save ")
        .span(
            span("big")
                .text_size(40.0)
                .text_color("#ff0000")
                .underline(),
        )
        .span(span(" now").bg("#0000ff"))
        .id("note")
        .at(10.0, 20.0)
        .size(400.0, 100.0)
        .text_size(20.0)
        .text_color("#ffffff");
    let mut page = Page::new(element, &Halves);
    // The big font makes a line of 60 with its baseline at 40. The small one
    // is 30 tall with its baseline at 20.
    let white = || "#ffffff".to_owned();
    assert_eq!(
        page.pieces(),
        [
            ("Save ".into(), 10.0, 40.0, 20.0, white()),
            ("big".into(), 60.0, 20.0, 40.0, "#ff0000".into()),
            (" now".into(), 120.0, 40.0, 20.0, white()),
        ]
    );
    let boxes: Vec<_> = (0..3)
        .map(|index| page.command(&format!("ui:page:note:text-{index}")).bounds)
        .collect();
    assert!(boxes[0] == boxes[1] && boxes[1] == boxes[2]);
    let DrawCommandParams::Text(big) = page.command("ui:page:note:text-1").params else {
        panic!("not a text");
    };
    assert_eq!(big.text_decoration, TextDecorationDrawParam::Underline);
    let fill = page.command("ui:page:note:text-fill-2");
    assert_eq!(fill.bounds, rect(120.0, 40.0, 40.0, 30.0));
    assert!(!fill.interactive);
    // The node itself draws nothing twice.
    let DrawCommandParams::Text(own) = page.command("ui:page:note").params else {
        panic!("not a text");
    };
    assert_eq!(own.text, "");
}

#[test]
fn a_scaled_text_keeps_its_line_breaks() {
    let mut page = Page::new(note(span("my folder")).scale(2.0), &Halves);
    let pieces: Vec<_> = page
        .pieces()
        .into_iter()
        .map(|(text, x, y, size, _)| (text, x, y, size))
        .collect();
    let (x, y) = (pieces[0].1, pieces[0].2);
    assert_eq!(
        pieces,
        [
            ("Go to ".into(), x, y, 40.0),
            ("my".into(), x + 120.0, y, 40.0),
            ("folder".into(), x, y + 60.0, 40.0),
        ]
    );
    assert_eq!(
        page.command("ui:page:open").bounds,
        rect(x + 120.0, y, 40.0, 60.0)
    );
}

#[test]
fn a_link_that_wraps_is_one_link() {
    let link = || {
        span("my folder")
            .text_color("#00ff00")
            .hover(|s| s.text_color("#ff0000"))
    };
    let mut page = Page::new(note(link()), &Halves);
    let first = page.command("ui:page:open");
    let second = page.command("ui:page:open:line-1");
    assert_eq!(first.bounds, rect(160.0, 50.0, 20.0, 30.0));
    assert_eq!(second.bounds, rect(100.0, 80.0, 60.0, 30.0));

    // Either line hovers both.
    page.pointer(Phase::Move, 110.0, 90.0);
    let colors: Vec<_> = page.pieces().into_iter().map(|piece| piece.4).collect();
    assert_eq!(colors, ["#ffffff", "#ff0000", "#ff0000"]);
    // A press on one line and a release on the other is a click.
    page.pointer(Phase::Press, 110.0, 90.0);
    let action = page.pointer(Phase::Release, 165.0, 60.0);
    assert_eq!(action.as_deref(), Some("open-folder"));
    page.pointer(Phase::Press, 110.0, 60.0);
    assert_eq!(
        page.pointer(Phase::Release, 110.0, 60.0),
        None,
        "beside the link"
    );
    page.pointer(Phase::Move, 110.0, 60.0);
    let colors: Vec<_> = page.pieces().into_iter().map(|piece| piece.4).collect();
    assert_eq!(colors, ["#ffffff", "#00ff00", "#00ff00"]);
}

#[test]
fn a_controller_stops_at_a_link_once_and_activates_it() {
    let row = column()
        .child(note(span("my folder")))
        .child(
            button("Back")
                .id("back")
                .at(100.0, 300.0)
                .size(100.0, 40.0)
                .on_click("back"),
        )
        .size(1920.0, 1080.0);
    let mut page = Page::new(row, &Halves);
    let mut stops = Vec::new();
    for _ in 0..3 {
        page.state.navigate_focus(FocusAction::Next);
        let focused = page.state.pointer_interaction.focused_command_id();
        stops.push(focused.unwrap().to_owned());
    }
    assert_eq!(stops, ["ui:page:open", "ui:page:back", "ui:page:open"]);
    let FocusResult::Intent(hit) = page.state.navigate_focus(FocusAction::Activate) else {
        panic!("not activated");
    };
    assert_eq!(hit.intent.action.as_deref(), Some("open-folder"));

    // The ring goes around every line.
    let frame = page.state.painted_frame().unwrap();
    let feedback = crate::renderer::interaction_feedback::frame_with_interaction_feedback(
        frame,
        &page.state.pointer_interaction,
    )
    .unwrap();
    let ringed = |command: &&DrawCommand| match &command.params {
        DrawCommandParams::Panel(panel) => panel.border.width == 2.0,
        _ => false,
    };
    let ids: Vec<_> = feedback
        .graph
        .commands()
        .iter()
        .filter(ringed)
        .map(|c| &c.id)
        .collect();
    assert_eq!(ids, ["ui:page:open", "ui:page:open:line-1"]);
}

#[test]
fn a_disabled_link_takes_no_input() {
    let mut page = Page::new(note(span("my folder").disabled(true)), &Halves);
    assert!(!page
        .commands()
        .iter()
        .any(|command| command.id.starts_with("ui:page:open")));
    page.pointer(Phase::Press, 165.0, 60.0);
    assert_eq!(page.pointer(Phase::Release, 165.0, 60.0), None);
}

#[test]
fn an_ellipsis_waits_for_the_fonts() {
    let label = || {
        text("A rather ")
            .span(span("long title").font_weight(700))
            .id("note")
            .at(0.0, 0.0)
            .size(120.0, 30.0)
            .text_size(20.0)
            .truncate()
    };
    let drawn = |fonts: &dyn TextMeasurer| {
        let page = Page::new(label(), fonts);
        let commands = page.state.frame().unwrap().graph.commands().to_vec();
        commands
            .into_iter()
            .filter(|command| command.id.starts_with("ui:page:note:text-"))
            .map(|command| match command.params {
                DrawCommandParams::Text(text) => text.text,
                _ => panic!("not a text"),
            })
            .collect::<String>()
    };
    // Every glyph is asked for, so none is missing once they can be measured.
    assert_eq!(drawn(&NoFonts), "A rather long title");
    assert_eq!(drawn(&Halves), "A rather lo…");
}

fn frame_json(root: Value) -> Result<(), String> {
    let input = json!({
        "container": { "width": 1920, "height": 1080 },
        "view": { "ui": { "visible": true, "overlays": [{
            "elementId": "page",
            "visible": true,
            "surface": { "key": "ui/page", "root": root },
        }] } },
    });
    parse_native_renderer_json_frame_input(&input.to_string())
        .map(|_| ())
        .map_err(|error| format!("{error:?}"))
}

fn text_json(runs: Value) -> Value {
    json!({
        "id": "note", "kind": "Text", "visible": true, "text": "Go home", "runs": runs,
        "bounds": { "x": 0, "y": 0, "width": 100, "height": 30 },
    })
}

#[test]
fn native_json_checks_runs_like_nodes() {
    let link = json!({
        "text": "home", "id": "home",
        "intent": { "event": "ui/intent", "action": "go-home" },
        "style": { "color": "#ff0000" }, "stateStyles": { "hover": { "color": "#00ff00" } },
    });
    frame_json(text_json(json!([{ "text": "Go " }, link]))).unwrap();
    for (runs, path) in [
        (json!("Go"), "root.runs"),
        (json!([{ "id": "home" }]), "runs[0].text"),
        (json!([{ "text": "Go", "id": "note" }]), "runs[0].id"),
        (json!([{ "text": "Go\u{1b}" }]), "runs[0].text"),
        (
            json!([{ "text": "Go", "style": { "fontSize": -4 } }]),
            "runs[0].style",
        ),
        (
            json!([{ "text": "Go", "style": { "sparkle": 1 } }]),
            "runs[0].style.sparkle",
        ),
    ] {
        let error = frame_json(text_json(runs.clone())).unwrap_err();
        assert!(error.contains(path), "{runs}: {error}");
    }
}

#[test]
fn native_json_accepts_every_node_kind() {
    for kind in [
        "TextField",
        "TextArea",
        "Checkbox",
        "Radio",
        "Progress",
        "Label",
        "Canvas",
    ] {
        let node = json!({
            "id": "node", "kind": kind, "visible": true,
            "bounds": { "x": 0, "y": 0, "width": 100, "height": 30 },
        });
        assert_eq!(frame_json(node), Ok(()), "{kind}");
    }
}
