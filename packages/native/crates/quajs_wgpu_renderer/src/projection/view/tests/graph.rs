use super::support::{full_view, test_layout};
use super::*;
use crate::render_graph::{DrawCommandKind, DrawCommandParams, RenderGraph, RenderPlane};

#[test]
fn builds_empty_view_graph() {
    let layout = test_layout();
    let graph = build_view_render_graph(layout.clone(), &ViewProjection::default());

    assert_eq!(graph.layout, layout);
    assert!(graph.commands().is_empty());
    assert_eq!(graph.summary().command_count, 0);
}

#[test]
fn builds_full_view_graph_in_render_plane_order() {
    let graph = build_view_render_graph(test_layout(), &full_view());

    let ids: Vec<_> = graph
        .commands()
        .iter()
        .map(|command| command.id.as_str())
        .collect();

    assert_eq!(
        ids,
        vec![
            "background:main",
            "character:yuki",
            "dialogue:backdrop-blur",
            "dialogue:shadow",
            "dialogue:panel",
            "dialogue:gradient",
            "dialogue:inset-highlight",
            "dialogue:accent-left",
            "dialogue:accent-right",
            "dialogue:speaker:shadow",
            "dialogue:text:shadow",
            "dialogue:speaker",
            "dialogue:speaker-accent",
            "dialogue:text",
            "choices:panel",
            "choice:stay",
            "choice:leave",
        ]
    );

    assert_eq!(graph.commands()[0].plane, RenderPlane::Scene);
    assert_eq!(graph.commands()[1].plane, RenderPlane::Subject);
    assert!(
        graph
            .commands()
            .iter()
            .find(|command| command.id == "choice:stay")
            .unwrap()
            .interactive
    );
    assert!(
        !graph
            .commands()
            .iter()
            .find(|command| command.id == "choice:leave")
            .unwrap()
            .interactive
    );
}

#[test]
fn hit_tests_enabled_choice_from_combined_graph() {
    let graph = build_view_render_graph(test_layout(), &full_view());
    let choice = graph
        .commands()
        .iter()
        .find(|command| command.id == "choice:stay")
        .unwrap();
    let hit = graph
        .hit_test(
            choice.bounds.x + choice.bounds.width / 2.0,
            choice.bounds.y + choice.bounds.height / 2.0,
        )
        .unwrap();

    assert_eq!(hit.id, "choice:stay");
    match &hit.params {
        DrawCommandParams::UiButton(params) => {
            assert_eq!(params.intent.as_ref().unwrap().event, "choice/select");
            assert_eq!(
                params.intent.as_ref().unwrap().choice_id.as_deref(),
                Some("stay")
            );
        }
        _ => panic!("expected choice button params"),
    }
}

#[test]
fn append_view_commands_keeps_existing_commands() {
    let layout = test_layout();
    let mut graph = RenderGraph::new(layout);
    graph.push(crate::render_graph::DrawCommand::new(
        "screen:debug",
        RenderPlane::Screen,
        DrawCommandKind::UiSurface,
        crate::render_graph::LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 120.0,
            height: 40.0,
        },
    ));

    append_view_commands(&mut graph, &full_view());

    assert_eq!(graph.commands().last().unwrap().id, "screen:debug");
    assert_eq!(graph.summary().command_count, 18);
}

#[test]
fn motion_projects_scene_groups_and_moves_choice_hit_tests() {
    use crate::projection::motion::MotionProjection;
    let mut view = full_view();
    view.stage = Some(MotionProjection {
        x: Some(100.0),
        opacity: Some(0.5),
        ..Default::default()
    });
    let set = view.choices.as_mut().unwrap();
    set.choices[0].motion.y = Some(-200.0);
    set.choices[0].motion.scale = Some(0.5);
    let graph = build_view_render_graph(test_layout(), &view);
    let choice = graph
        .commands()
        .iter()
        .find(|c| c.id.starts_with("choice:"))
        .unwrap();
    let cx = choice.bounds.x + choice.bounds.width / 2.0;
    let cy = choice.bounds.y + choice.bounds.height / 2.0;
    assert_eq!(
        graph.hit_test(cx, cy - 200.0).map(|c| c.id.as_str()),
        Some(choice.id.as_str())
    );
    assert_ne!(
        graph.hit_test(cx, cy).map(|c| c.id.as_str()),
        Some(choice.id.as_str())
    );
    let character = graph
        .commands()
        .iter()
        .find(|c| c.id.starts_with("character:"))
        .unwrap();
    assert_eq!(character.composite_groups[0].id, "motion:stage");
    assert_eq!(character.composite_groups[0].opacity, 0.5);
    assert_eq!(character.composite_groups[0].transform[4], 100.0);
    assert!(!choice
        .composite_groups
        .iter()
        .any(|g| g.id == "motion:stage"));
}

#[test]
fn embed_ui_stage_and_character_surfaces_lower_with_qss_lighting_and_intent() {
    use crate::input::resolve_renderer_intent_at;
    use crate::resources::{plan_asset_requests, plan_render_graph_resources};
    use quaui::prelude::*;

    let mut overlay = crate::projection::ui::UiOverlayProjection::new("hud");
    let mut root = div()
        .id("root")
        .size(400.0, 400.0)
        .z_index(1)
        .child(
            embed()
                .id("avatar")
                .embed_type("live2d")
                .embed_src("live2d/koharu.model3.json")
                .absolute()
                .left(40.0)
                .top(40.0)
                .border_box()
                .size(220.0, 220.0)
                .p(10.0)
                .border(4.0)
                .border_color("#ffffff")
                .rounded(30.0)
                .bg("#112233")
                .opacity(0.85)
                .z_index(2)
                .embed_prop("model", "live2d/koharu.model3.json")
                .on_click("tap-avatar")
                .child(
                    div()
                        .id("badge")
                        .absolute()
                        .left(140.0)
                        .top(8.0)
                        .size(40.0, 20.0)
                        .bg("#0055ff"),
                ),
        )
        .child(
            embed()
                .id("external-canvas")
                .absolute()
                .left(300.0)
                .top(40.0)
                .size(80.0, 60.0)
                .z_index(3),
        )
        .compile_in(1920.0, 1080.0)
        .unwrap()
        .root
        .unwrap();
    root.children[0].style.object_fit = Some(quaui::UiSurfaceObjectFitProjection::Contain);
    overlay.surface =
        Some(crate::projection::ui::UiOverlaySurfaceProjection::new("hud").with_root(root));

    let view: ViewProjection = serde_json::from_value(serde_json::json!({
        "background": {
            "mode": "image",
            "assetName": "bg/room.png",
            "characterLighting": {
                "ambient": [0.8, 0.9, 1.0],
                "shade": { "color": [0.7, 0.8, 1.0], "from": [0.0, 0.0], "to": [1.0, 1.0] }
            }
        },
        "characters": [{
            "id": "koharu",
            "name": "Koharu",
            "visible": true,
            "embed": {
                "type": "live2d",
                "src": "live2d/koharu.model3.json",
                "width": 500.0,
                "height": 700.0,
                "props": { "model": "live2d/koharu.model3.json" },
                "provenance": { "contentPackageId": "pkg.char" }
            }
        }],
        "embedLayers": [{
            "id": "snow",
            "type": "particles",
            "plane": "stage",
            "visible": true,
            "x": 960.0,
            "y": 540.0,
            "width": 1280.0,
            "height": 720.0,
            "props": { "count": 64 },
            "provenance": { "requiredRuntimePackages": ["pkg.fx"] }
        }],
        "ui": {
            "visible": true,
            "overlays": [overlay]
        }
    }))
    .expect("view projection deserializes");

    let graph = build_view_render_graph(test_layout(), &view);
    let embed_surfaces = graph.embed_surfaces();
    assert_eq!(embed_surfaces.len(), 4);
    assert_eq!(embed_surfaces[0].surface_id, "koharu");
    assert_eq!(embed_surfaces[0].embed_type.as_deref(), Some("live2d"));
    assert_eq!(
        embed_surfaces[0].src.as_deref(),
        Some("live2d/koharu.model3.json")
    );
    assert_eq!(
        embed_surfaces[0].resource_id.as_str(),
        "embed:character:koharu"
    );
    assert_eq!(embed_surfaces[0].owner_package_id.as_deref(), Some("pkg.char"));
    assert_eq!(embed_surfaces[1].surface_id, "snow");
    assert_eq!(embed_surfaces[1].embed_type.as_deref(), Some("particles"));
    assert_eq!(
        embed_surfaces[1].resource_id.as_str(),
        "embed:stage:5:stage:snow"
    );
    assert!(embed_surfaces[1]
        .required_package_ids
        .contains("pkg.fx"));
    assert_eq!(embed_surfaces[2].surface_id, "avatar");
    assert_eq!(embed_surfaces[2].embed_type.as_deref(), Some("live2d"));
    assert_eq!(
        embed_surfaces[2].resource_id.as_str(),
        "embed:ui:3:hud:avatar"
    );
    assert_eq!(embed_surfaces[3].surface_id, "external-canvas");
    assert_eq!(embed_surfaces[3].embed_type, None);
    assert_eq!(embed_surfaces[3].src, None);
    assert_eq!(
        embed_surfaces[3].resource_id.as_str(),
        "embed:ui:3:hud:external-canvas"
    );

    // Lighting wraps the embed character command without emitting sprite PNG requests.
    let char_cmd = graph
        .commands()
        .iter()
        .find(|c| c.id == "character:koharu")
        .unwrap();
    assert!(char_cmd
        .composite_groups
        .iter()
        .any(|g| g.character_lighting.is_some()));

    // Embed UI surface paints between its background fill and child badge, clipped by border-radius.
    let embed_ui_cmd = graph
        .commands()
        .iter()
        .find(|c| c.id == "ui:hud:avatar")
        .unwrap();
    assert_eq!(embed_ui_cmd.kind, crate::render_graph::DrawCommandKind::Embed);
    assert!(!embed_ui_cmd.rounded_clips.is_empty());
    assert_eq!(embed_ui_cmd.bounds.x, 54.0);
    assert_eq!(embed_ui_cmd.bounds.width, 192.0);
    assert!(matches!(
        &embed_ui_cmd.params,
        DrawCommandParams::Embed(embed) if embed.fit == crate::render_graph::MediaFit::Contain
    ));
    let batches = crate::render_graph::plan_draw_batches(&graph);
    assert!(batches
        .iter()
        .any(|batch| batch.key.pipeline == crate::render_graph::DrawBatchPipeline::Embed));

    // Intent hit-test works inside content box and is clipped by border-radius at corner.
    let center_hit = resolve_renderer_intent_at(&graph, 150.0, 150.0).unwrap();
    assert_eq!(center_hit.intent.action.as_deref(), Some("tap-avatar"));
    assert!(resolve_renderer_intent_at(&graph, 41.0, 41.0).is_none());

    // Embed surfaces never generate QPK texture upload / asset requests.
    let plan = plan_render_graph_resources(&graph);
    let assets = plan_asset_requests(&plan);
    let uploads = crate::resources::plan_texture_upload_requests(&assets);
    assert!(assets
        .requests
        .iter()
        .all(|request| request.asset_type != "embed"));
    assert_eq!(uploads.requests.len(), 1);
    assert_eq!(uploads.requests[0].asset_name, "bg/room.png");
    assert!(uploads.skipped_resource_ids.is_empty());
}

#[test]
fn embed_surface_json_validation_enforces_required_fields_and_bounds() {
    use crate::renderer::parse_native_renderer_json_frame_input;

    let missing_embed = serde_json::json!({
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "avatar",
                            "kind": "Embed",
                            "visible": true,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0 }
                        }
                    }
                }]
            }
        }
    });
    assert!(parse_native_renderer_json_frame_input(&missing_embed.to_string()).is_err());

    let embed_on_box = serde_json::json!({
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "box1",
                            "kind": "Box",
                            "visible": true,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0 },
                            "embed": { "type": "live2d" }
                        }
                    }
                }]
            }
        }
    });
    assert!(parse_native_renderer_json_frame_input(&embed_on_box.to_string()).is_err());

    let id_bound_embed = serde_json::json!({
        "view": {
            "characters": [{
                "id": "hero",
                "name": "Hero",
                "visible": true,
                "embed": {}
            }],
            "embedLayers": [{
                "id": "external-slot",
                "plane": "stage",
                "width": 320.0,
                "height": 240.0
            }],
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "canvas-slot",
                            "kind": "Embed",
                            "visible": true,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0 },
                            "embed": {}
                        }
                    }
                }]
            }
        }
    });
    assert!(parse_native_renderer_json_frame_input(&id_bound_embed.to_string()).is_ok());
}
