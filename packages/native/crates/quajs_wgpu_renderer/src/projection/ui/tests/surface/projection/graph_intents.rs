use super::*;

#[test]
fn appends_ui_commands_to_graph() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![
            UiOverlayProjection::new("menu").with_surface("ui/menu.qui")
        ]),
    );

    assert_eq!(graph.commands()[0].id, "ui:menu");
    assert_eq!(
        graph.summary().by_plane[&RenderPlane::Screen].command_count,
        1
    );
    assert_eq!(graph.summary().interactive_count, 1);
}

#[test]
fn resolves_inline_ui_surface_button_intent_from_graph() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "root",
                        UiSurfaceNodeKind::Box,
                        rect(0.0, 0.0, 400.0, 260.0),
                    )
                    .with_children(vec![UiSurfaceNodeProjection::new(
                        "settings",
                        UiSurfaceNodeKind::Button,
                        rect(100.0, 80.0, 160.0, 48.0),
                    )
                    .with_text("Settings")
                    .with_intent(UiIntentProjection::new("open-settings"))]),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    let hit = resolve_renderer_intent_at(&graph, 120.0, 96.0).unwrap();

    assert_eq!(hit.command_id, "ui:menu:settings");
    assert_eq!(hit.intent.event, "ui/intent");
    assert_eq!(hit.intent.element_id.as_deref(), Some("menu:settings"));
    assert_eq!(hit.intent.action.as_deref(), Some("open-settings"));
}

#[test]
fn anchors_surface_paint_and_hits_to_the_device_safe_edge() {
    let mut layout = test_layout();
    layout.safe_area.height -= 60.0;
    let mut graph = RenderGraph::new(layout);
    let mut surface = UiOverlaySurfaceProjection::new("hud").with_root(
        UiSurfaceNodeProjection::new(
            "log",
            UiSurfaceNodeKind::Button,
            rect(100.0, 980.0, 100.0, 40.0),
        )
        .with_intent(UiIntentProjection::new("open-backlog")),
    );
    surface.safe_area_anchor = Some([0.95, 1.0]);
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(surface),
            ..UiOverlayProjection::new("hud")
        }]),
    );
    assert_eq!(
        resolve_renderer_intent_at(&graph, 125.0, 940.0)
            .unwrap()
            .command_id,
        "ui:hud:log"
    );
    assert!(resolve_renderer_intent_at(&graph, 125.0, 1000.0).is_none());
}

#[test]
fn resolves_inline_ui_surface_box_intent_from_graph() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "hotspot",
                        UiSurfaceNodeKind::Box,
                        rect(48.0, 64.0, 240.0, 120.0),
                    )
                    .with_intent(
                        UiIntentProjection::new("open")
                            .with_metadata("target", serde_json::json!("gallery")),
                    ),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    let hit = resolve_renderer_intent_at(&graph, 80.0, 96.0).unwrap();

    assert_eq!(hit.command_id, "ui:menu:hotspot");
    assert_eq!(hit.intent.event, "ui/intent");
    assert_eq!(hit.intent.element_id.as_deref(), Some("menu:hotspot"));
    assert_eq!(hit.intent.action.as_deref(), Some("open"));
    assert_eq!(
        hit.intent.metadata.get("target"),
        Some(&serde_json::json!("gallery"))
    );
}

#[test]
fn ignores_inline_ui_surface_intents_with_unsupported_event_on_direct_projection() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "hotspot",
                        UiSurfaceNodeKind::Box,
                        rect(48.0, 64.0, 240.0, 120.0),
                    )
                    .with_intent(UiIntentProjection {
                        event: "native/load.dll".to_string(),
                        action: Some("open".to_string()),
                        choice_id: None,
                        metadata: Default::default(),
                    }),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    assert!(resolve_renderer_intent_at(&graph, 80.0, 96.0).is_none());
}

#[test]
fn resolves_inline_ui_surface_backdrop_and_panel_intents_from_graph() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "root",
                        UiSurfaceNodeKind::Stack,
                        rect(0.0, 0.0, 480.0, 160.0),
                    )
                    .with_children(vec![
                        UiSurfaceNodeProjection::new(
                            "shade",
                            UiSurfaceNodeKind::Backdrop,
                            rect(0.0, 0.0, 200.0, 120.0),
                        )
                        .with_intent(UiIntentProjection::new("close")),
                        UiSurfaceNodeProjection::new(
                            "settings",
                            UiSurfaceNodeKind::Panel,
                            rect(240.0, 0.0, 200.0, 120.0),
                        )
                        .with_intent(UiIntentProjection::new("open-settings")),
                    ]),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    let backdrop_hit = resolve_renderer_intent_at(&graph, 48.0, 40.0).unwrap();
    let panel_hit = resolve_renderer_intent_at(&graph, 280.0, 40.0).unwrap();

    assert_eq!(backdrop_hit.command_id, "ui:menu:shade");
    assert_eq!(backdrop_hit.intent.action.as_deref(), Some("close"));
    assert_eq!(panel_hit.command_id, "ui:menu:settings");
    assert_eq!(panel_hit.intent.action.as_deref(), Some("open-settings"));
}

#[test]
fn ignores_inline_ui_surface_intents_on_nodes_other_than_boxes_rows_and_texts() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "root",
                        UiSurfaceNodeKind::Stack,
                        rect(0.0, 0.0, 640.0, 260.0),
                    )
                    .with_children(vec![
                        UiSurfaceNodeProjection::new(
                            "label",
                            UiSurfaceNodeKind::Text,
                            rect(24.0, 24.0, 160.0, 40.0),
                        )
                        .with_text("Label")
                        .with_intent(UiIntentProjection::new("text-action")),
                        UiSurfaceNodeProjection::new(
                            "rich",
                            UiSurfaceNodeKind::RichText,
                            rect(216.0, 24.0, 160.0, 40.0),
                        )
                        .with_text("Rich")
                        .with_intent(UiIntentProjection::new("rich-action")),
                        UiSurfaceNodeProjection::new(
                            "poster",
                            UiSurfaceNodeKind::Image,
                            rect(408.0, 24.0, 160.0, 80.0),
                        )
                        .with_image(UiSurfaceImageProjection::new("ui/poster.png"))
                        .with_intent(UiIntentProjection::new("image-action")),
                        UiSurfaceNodeProjection::new(
                            "divider",
                            UiSurfaceNodeKind::Divider,
                            rect(24.0, 120.0, 240.0, 2.0),
                        )
                        .with_intent(UiIntentProjection::new("divider-action")),
                        UiSurfaceNodeProjection::new(
                            "scroll",
                            UiSurfaceNodeKind::Scroll,
                            rect(304.0, 120.0, 240.0, 96.0),
                        )
                        .with_intent(UiIntentProjection::new("scroll-action")),
                    ]),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    let hit = resolve_renderer_intent_at(&graph, 48.0, 40.0).unwrap();
    assert_eq!(hit.command_id, "ui:menu:label");
    assert_eq!(hit.intent.action.as_deref(), Some("text-action"));
    for (x, y) in [(240.0, 40.0), (440.0, 48.0), (48.0, 121.0), (340.0, 148.0)] {
        assert!(
            resolve_renderer_intent_at(&graph, x, y).is_none(),
            "unexpected intent at {x},{y}",
        );
    }
}

#[test]
fn surface_choice_intent_payload_preserves_canonical_dispatch_fields() {
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(
                UiOverlaySurfaceProjection::new("ui/choices.qui").with_root(
                    UiSurfaceNodeProjection::new(
                        "root",
                        UiSurfaceNodeKind::Box,
                        rect(0.0, 0.0, 400.0, 260.0),
                    )
                    .with_children(vec![UiSurfaceNodeProjection::new(
                        "choose",
                        UiSurfaceNodeKind::Button,
                        rect(100.0, 80.0, 160.0, 48.0),
                    )
                    .with_text("Choose")
                    .with_intent(
                        UiIntentProjection {
                            event: "choice/select".into(),
                            choice_id: Some("real-choice".into()),
                            ..UiIntentProjection::new("select")
                        }
                        .with_metadata("choiceId", serde_json::json!("forged-choice"))
                        .with_metadata("action", serde_json::json!("forged-action"))
                        .with_metadata("elementId", serde_json::json!("forged-element"))
                        .with_metadata("source", serde_json::json!("surface-test")),
                    )]),
                ),
            ),
            ..UiOverlayProjection::new("menu")
        }]),
    );

    let hit = resolve_renderer_intent_at(&graph, 120.0, 96.0).unwrap();

    assert_eq!(hit.command_id, "ui:menu:choose");
    assert_eq!(hit.intent.event, "choice/select");
    assert_eq!(hit.intent.choice_id.as_deref(), Some("real-choice"));
    assert_eq!(hit.intent.action.as_deref(), Some("select"));
    assert_eq!(hit.intent.element_id.as_deref(), Some("menu:choose"));
    assert_eq!(
        hit.intent.metadata.get("choiceId"),
        Some(&serde_json::json!("forged-choice"))
    );

    let event = native_renderer_intent_from_hit(&hit);
    let payload: serde_json::Value =
        serde_json::from_str(event.payload_json.as_deref().unwrap()).unwrap();
    assert_eq!(event.r#type, "choice/select");
    assert_eq!(payload["choiceId"], "real-choice");
    assert_eq!(payload["action"], "select");
    assert_eq!(payload["elementId"], "menu:choose");
    assert_eq!(payload["source"], "surface-test");
}

#[test]
fn disabled_shared_controls_cover_what_is_below_and_send_nothing() {
    let button: UiSurfaceNodeProjection = serde_json::from_value(serde_json::json!({
        "id": "continue", "kind": "Button", "visible": true, "text": "Continue",
        "bounds": {"x": 0, "y": 0, "width": 120, "height": 60},
        "accessibility": {"disabled": true, "label": "Continue"},
        "intent": {"event":"ui/intent", "action":"continue"}
    }))
    .unwrap();
    let mut graph = RenderGraph::new(test_layout());
    append_ui_commands(
        &mut graph,
        &UiProjection::new(vec![UiOverlayProjection {
            interactive: Some(false),
            surface: Some(UiOverlaySurfaceProjection::new("ui/menu.qui").with_root(button)),
            ..UiOverlayProjection::new("menu")
        }]),
    );
    let button = graph
        .commands()
        .iter()
        .find(|c| c.id == "ui:menu:continue")
        .unwrap();
    assert!(button.interactive);
    assert!(resolve_renderer_intent_at(&graph, 50.0, 20.0).is_none());
}
