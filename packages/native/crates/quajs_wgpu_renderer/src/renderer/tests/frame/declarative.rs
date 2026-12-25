use super::*;
use crate::input::NativeKeyInput;
use crate::projection::view::ViewProjection;
use crate::resources::NativeResourceKind;

#[test]
fn summarizes_declarative_ui_resource_sync() {
    let mut state = NativeRendererState::new();
    let update = state.prepare_frame(test_layout(), &view_with_ui_surface());

    assert_eq!(update.resource_sync_summary.upsert_count, 1);
    assert_eq!(update.resource_sync_summary.declarative_upsert_count, 1);
    assert_eq!(
        update.resource_sync_summary.upsert_by_kind[&NativeResourceKind::UiAst],
        1
    );
    assert_eq!(
        state
            .resources()
            .get("surface:ui/menu.qui")
            .unwrap()
            .owner_package_id
            .as_deref(),
        Some("runtime.ui")
    );

    let release = state.prepare_frame(test_layout(), &ViewProjection::default());

    assert_eq!(release.resource_sync_summary.release_count, 1);
    assert_eq!(release.resource_sync_summary.released_count, 1);
    assert_eq!(release.resource_sync_summary.replacement_release_count, 0);
    assert_eq!(release.resource_sync_summary.declarative_released_count, 1);
    assert_eq!(
        release.resource_sync_summary.released_by_kind[&NativeResourceKind::UiAst],
        1
    );
    assert!(
        release
            .resource_sync_summary
            .declarative_released_memory
            .cpu_bytes
            > 0
    );
    assert_eq!(
        release
            .resource_sync_summary
            .declarative_released_memory
            .gpu_bytes,
        0
    );
}

#[test]
fn dispatches_text_field_toggle_and_node_events_without_activation_intent() {
    use crate::input::{NativePointerButton, NativePointerEvent, NativePointerEventPhase};
    use crate::projection::ui::{UiIntentProjection, UiSurfaceControlProjection};
    use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};

    let layout = test_layout();
    let to_client = |lx: f64, ly: f64| StageClientPoint {
        client_x: layout.viewport_x + lx * layout.scale,
        client_y: layout.viewport_y + ly * layout.scale,
    };
    let ui_action = |action: &str| {
        let mut intent = UiIntentProjection::new("ui/intent");
        intent.action = Some(action.to_string());
        intent
    };

    let mut text_field = UiSurfaceNodeProjection::new(
        "name-input",
        UiSurfaceNodeKind::Box,
        UiSurfaceNodeRect {
            x: 100.0,
            y: 100.0,
            width: 240.0,
            height: 44.0,
        },
    );
    text_field.control = Some(UiSurfaceControlProjection::TextField {
        value: "Hi".to_string(),
        placeholder: Some("Enter name".to_string()),
        max_length: Some(8),
        multiline: false,
        input_type: Default::default(),
        read_only: false,
        min: None,
        max: None,
        step: None,
        change: Some(ui_action("cb.s.name.change")),
        submit: Some(ui_action("cb.s.name.submit")),
    });

    let mut checkbox = UiSurfaceNodeProjection::new(
        "agree-box",
        UiSurfaceNodeKind::Box,
        UiSurfaceNodeRect {
            x: 100.0,
            y: 180.0,
            width: 32.0,
            height: 32.0,
        },
    );
    checkbox.control = Some(UiSurfaceControlProjection::Checkbox {
        checked: false,
        indeterminate: false,
        change: Some(ui_action("cb.s.agree.change")),
    });

    let mut radio = UiSurfaceNodeProjection::new(
        "mode-radio",
        UiSurfaceNodeKind::Box,
        UiSurfaceNodeRect {
            x: 160.0,
            y: 180.0,
            width: 32.0,
            height: 32.0,
        },
    );
    radio.control = Some(UiSurfaceControlProjection::Radio {
        checked: false,
        name: Some("mode".to_string()),
        change: Some(ui_action("cb.s.mode.change")),
    });

    let mut canvas_box = UiSurfaceNodeProjection::new(
        "pad",
        UiSurfaceNodeKind::Box,
        UiSurfaceNodeRect {
            x: 400.0,
            y: 100.0,
            width: 200.0,
            height: 200.0,
        },
    );
    canvas_box.events.pointer_enter = Some(ui_action("cb.s.pad.enter"));
    canvas_box.events.pointer_move = Some(ui_action("cb.s.pad.move"));
    canvas_box.events.pointer_down = Some(ui_action("cb.s.pad.down"));
    canvas_box.events.pointer_up = Some(ui_action("cb.s.pad.up"));
    canvas_box.events.pointer_leave = Some(ui_action("cb.s.pad.leave"));

    let mut root = UiSurfaceNodeProjection::new(
        "root",
        UiSurfaceNodeKind::Panel,
        UiSurfaceNodeRect {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        },
    );
    root.children = vec![text_field, checkbox, radio, canvas_box];

    let view = ViewProjection {
        ui: Some(UiProjection {
            provenance: provenance("pkg-form", []),
            overlays: vec![UiOverlayProjection {
                surface: Some(
                    UiOverlaySurfaceProjection::new("runtime/pkg-form/dialog").with_root(root),
                ),
                ..UiOverlayProjection::new("ui-surface-dialog")
            }],
            ..Default::default()
        }),
        ..Default::default()
    };

    let mut state = NativeRendererState::new();
    state.prepare_frame(layout, &view);

    // 1. Click TextField -> focuses it; text input, Backspace, and Enter submit emit intents.
    let press_tf = state
        .pointer_event(NativePointerEvent {
            pointer_id: 1,
            phase: NativePointerEventPhase::Press,
            point: to_client(150.0, 120.0),
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        })
        .unwrap();
    assert!(press_tf.visual_state_changed);

    let typed = state.dispatch_text_input("!");
    assert_eq!(typed.len(), 1);
    assert_eq!(typed[0].action.as_deref(), Some("cb.s.name.change"));
    assert_eq!(
        typed[0].metadata.get("value").and_then(|v| v.as_str()),
        Some("Hi!")
    );

    let backspaced = state.dispatch_key_event(NativeKeyInput::new("Backspace", "Backspace"));
    assert_eq!(backspaced.len(), 1);
    assert_eq!(
        backspaced[0].metadata.get("value").and_then(|v| v.as_str()),
        Some("H")
    );

    let submitted = state.dispatch_key_event(NativeKeyInput::new("Enter", "Enter"));
    assert_eq!(submitted.len(), 1);
    assert_eq!(submitted[0].action.as_deref(), Some("cb.s.name.submit"));
    assert_eq!(
        submitted[0].metadata.get("value").and_then(|v| v.as_str()),
        Some("Hi")
    );

    // 2. Click Checkbox -> press+release toggles checked: true.
    let _ = state.pointer_event(NativePointerEvent {
        pointer_id: 1,
        phase: NativePointerEventPhase::Press,
        point: to_client(116.0, 196.0),
        container_rect: StageClientRectOrigin::default(),
        button: Some(NativePointerButton::Primary),
        touch: false,
    });
    let rel_cb = state
        .pointer_event(NativePointerEvent {
            pointer_id: 1,
            phase: NativePointerEventPhase::Release,
            point: to_client(116.0, 196.0),
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        })
        .unwrap();
    let cb_hit = rel_cb.intent_to_dispatch.expect("checkbox toggle intent");
    assert_eq!(cb_hit.intent.action.as_deref(), Some("cb.s.agree.change"));
    assert_eq!(
        cb_hit
            .intent
            .metadata
            .get("checked")
            .and_then(|v| v.as_bool()),
        Some(true)
    );

    // 3. Click Radio -> press+release sets checked: true.
    let _ = state.pointer_event(NativePointerEvent {
        pointer_id: 1,
        phase: NativePointerEventPhase::Press,
        point: to_client(176.0, 196.0),
        container_rect: StageClientRectOrigin::default(),
        button: Some(NativePointerButton::Primary),
        touch: false,
    });
    let rel_radio = state
        .pointer_event(NativePointerEvent {
            pointer_id: 1,
            phase: NativePointerEventPhase::Release,
            point: to_client(176.0, 196.0),
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        })
        .unwrap();
    let radio_hit = rel_radio.intent_to_dispatch.expect("radio toggle intent");
    assert_eq!(radio_hit.intent.action.as_deref(), Some("cb.s.mode.change"));
    assert_eq!(
        radio_hit
            .intent
            .metadata
            .get("checked")
            .and_then(|v| v.as_bool()),
        Some(true)
    );

    // 4. node_events-only box -> enter, move, down, up, leave with local coordinates.
    let enter = state
        .pointer_event(NativePointerEvent {
            pointer_id: 2,
            phase: NativePointerEventPhase::Move,
            point: to_client(450.0, 130.0),
            container_rect: StageClientRectOrigin::default(),
            button: None,
            touch: false,
        })
        .unwrap()
        .intent_to_dispatch
        .expect("pointer_enter");
    assert_eq!(enter.intent.action.as_deref(), Some("cb.s.pad.enter"));
    assert!((enter.intent.metadata["x"].as_f64().unwrap() - 50.0).abs() < 0.01);
    assert!((enter.intent.metadata["y"].as_f64().unwrap() - 30.0).abs() < 0.01);

    let mv = state
        .pointer_event(NativePointerEvent {
            pointer_id: 2,
            phase: NativePointerEventPhase::Move,
            point: to_client(460.0, 140.0),
            container_rect: StageClientRectOrigin::default(),
            button: None,
            touch: false,
        })
        .unwrap()
        .intent_to_dispatch
        .expect("pointer_move");
    assert_eq!(mv.intent.action.as_deref(), Some("cb.s.pad.move"));

    let down = state
        .pointer_event(NativePointerEvent {
            pointer_id: 2,
            phase: NativePointerEventPhase::Press,
            point: to_client(460.0, 140.0),
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        })
        .unwrap()
        .intent_to_dispatch
        .expect("pointer_down");
    assert_eq!(down.intent.action.as_deref(), Some("cb.s.pad.down"));

    let up = state
        .pointer_event(NativePointerEvent {
            pointer_id: 2,
            phase: NativePointerEventPhase::Release,
            point: to_client(460.0, 140.0),
            container_rect: StageClientRectOrigin::default(),
            button: Some(NativePointerButton::Primary),
            touch: false,
        })
        .unwrap()
        .intent_to_dispatch
        .expect("pointer_up");
    assert_eq!(up.intent.action.as_deref(), Some("cb.s.pad.up"));

    let leave = state
        .pointer_event(NativePointerEvent {
            pointer_id: 2,
            phase: NativePointerEventPhase::Move,
            point: to_client(20.0, 20.0),
            container_rect: StageClientRectOrigin::default(),
            button: None,
            touch: false,
        })
        .unwrap()
        .intent_to_dispatch
        .expect("pointer_leave");
    assert_eq!(leave.intent.action.as_deref(), Some("cb.s.pad.leave"));
}
