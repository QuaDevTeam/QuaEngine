use crate::frame::PreparedNativeFrame;
use crate::input::NativePointerInteractionState;
use crate::render_graph::{plan_render_passes, BorderDrawParams, DrawCommand, DrawCommandParams};
use crate::renderer::control_feedback::apply_control_feedback;

pub(super) fn frame_with_interaction_feedback(
    frame: &PreparedNativeFrame,
    interaction: &NativePointerInteractionState,
) -> Option<PreparedNativeFrame> {
    if !interaction.has_visual_feedback() {
        return None;
    }
    let mut feedback_frame = frame.clone();
    let mut generic_changed = false;
    for command in feedback_frame.graph.commands_mut() {
        generic_changed |= apply_generic_interaction_feedback(
            command,
            interaction,
            frame.graph.layout.logical_width,
            frame.graph.layout.logical_height,
        );
    }
    let control_changed = apply_control_feedback(
        &mut feedback_frame,
        &interaction.controls,
        interaction.hovered_command_id(),
    );
    if !generic_changed && !control_changed {
        return None;
    }
    feedback_frame.summary = feedback_frame.graph.summary();
    feedback_frame.passes = plan_render_passes(&feedback_frame.graph);
    Some(feedback_frame)
}

#[derive(Clone, Copy)]
struct RgbaColor {
    r: f64,
    g: f64,
    b: f64,
    a: f64,
}

fn parse_color(value: &str) -> Option<RgbaColor> {
    let value = value.trim().to_ascii_lowercase();
    if value == "transparent" {
        return Some(RgbaColor {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 0.0,
        });
    }
    let value = match value.as_str() {
        "black" => "#000000",
        "white" => "#ffffff",
        "red" => "#ff0000",
        "green" => "#008000",
        "blue" => "#0000ff",
        _ => value.as_str(),
    };
    if let Some(hex) = value.strip_prefix('#') {
        let expanded = match hex.len() {
            3 => format!(
                "{}{}{}{}{}{}",
                &hex[0..1],
                &hex[0..1],
                &hex[1..2],
                &hex[1..2],
                &hex[2..3],
                &hex[2..3]
            ),
            4 => format!(
                "{}{}{}{}{}{}{}{}",
                &hex[0..1],
                &hex[0..1],
                &hex[1..2],
                &hex[1..2],
                &hex[2..3],
                &hex[2..3],
                &hex[3..4],
                &hex[3..4]
            ),
            6 | 8 => hex.to_string(),
            _ => return None,
        };
        let parse = |range: std::ops::Range<usize>| {
            u8::from_str_radix(&expanded[range], 16)
                .ok()
                .map(|value| value as f64 / 255.0)
        };
        return Some(RgbaColor {
            r: parse(0..2)?,
            g: parse(2..4)?,
            b: parse(4..6)?,
            a: if expanded.len() == 8 {
                parse(6..8)?
            } else {
                1.0
            },
        });
    }
    let (prefix, suffix) = if let Some(value) = value.strip_prefix("rgba(") {
        ("rgba", value.strip_suffix(')')?)
    } else if let Some(value) = value.strip_prefix("rgb(") {
        ("rgb", value.strip_suffix(')')?)
    } else {
        return None;
    };
    let parts = suffix.split(',').map(str::trim).collect::<Vec<_>>();
    if (prefix == "rgb" && parts.len() != 3) || (prefix == "rgba" && parts.len() != 4) {
        return None;
    }
    let channel = |value: &str| {
        value
            .parse::<f64>()
            .ok()
            .filter(|value| (0.0..=255.0).contains(value))
            .map(|value| value / 255.0)
    };
    let alpha = if parts.len() == 4 {
        crate::projection::safety::parse_native_color_alpha(parts[3])?
    } else {
        1.0
    };
    Some(RgbaColor {
        r: channel(parts[0])?,
        g: channel(parts[1])?,
        b: channel(parts[2])?,
        a: alpha,
    })
}

/// Generic hover/press/focus feedback for interactive commands that declare
/// no pseudo-state styles. The highlight is composited into the command's
/// own paint (background wash, focus border) instead of being appended as a
/// separate overlay command: compositing in place keeps the label/border
/// paint order of the source command, so the highlight can never cover text,
/// and every z-stacked layer still renders exactly once per frame.
fn apply_generic_interaction_feedback(
    command: &mut DrawCommand,
    interaction: &NativePointerInteractionState,
    logical_width: f64,
    logical_height: f64,
) -> bool {
    if !command.interactive
        || command.state_styled
        || covers_stage_background(command, logical_width, logical_height)
    {
        return false;
    }

    let hovered = interaction.hovered_command_id() == Some(command.id.as_str());
    let focused = interaction.focus.ring() == Some(command.id.as_str());
    let pressed = hovered && interaction.is_pressed(&command.id);
    if !hovered && !focused && !pressed {
        return false;
    }

    let wash = if pressed {
        "rgba(255,255,255,0.14)"
    } else if hovered {
        "rgba(255,255,255,0.07)"
    } else {
        "transparent"
    };
    let apply_border = |border: &mut BorderDrawParams| {
        if focused {
            border.color = Some("rgba(245,226,190,0.78)".to_string());
            border.width = border.width.max(2.0);
        }
    };
    match &mut command.params {
        DrawCommandParams::UiButton(params) => {
            params.background_color = composite_color_over(&params.background_color, wash);
            apply_border(&mut params.border);
        }
        DrawCommandParams::Panel(params) => {
            params.fill_color = composite_color_over(&params.fill_color, wash);
            apply_border(&mut params.border);
        }
        _ => return false,
    }
    true
}

/// CSS source-over compositing of `wash` on top of `backdrop`. When either
/// color literal fails to parse the backdrop is kept unchanged, so a
/// pathological style never turns the highlight into a paint reset.
fn composite_color_over(backdrop: &str, wash: &str) -> String {
    let (Some(backdrop), Some(wash)) = (parse_color(backdrop), parse_color(wash)) else {
        return backdrop.to_string();
    };
    let alpha = wash.a + backdrop.a * (1.0 - wash.a);
    let channel = |wash_channel, backdrop_channel| {
        if alpha > 0.00001 {
            (wash_channel * wash.a + backdrop_channel * backdrop.a * (1.0 - wash.a)) / alpha
        } else {
            0.0
        }
    };
    format!(
        "rgba({},{},{},{:.4})",
        (channel(wash.r, backdrop.r).clamp(0.0, 1.0) * 255.0).round(),
        (channel(wash.g, backdrop.g).clamp(0.0, 1.0) * 255.0).round(),
        (channel(wash.b, backdrop.b).clamp(0.0, 1.0) * 255.0).round(),
        alpha.clamp(0.0, 1.0)
    )
}

fn covers_stage_background(command: &DrawCommand, logical_width: f64, logical_height: f64) -> bool {
    command.bounds.width >= logical_width * 0.9 && command.bounds.height >= logical_height * 0.9
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::{
        resolve_pointer_event_with_interaction, NativePointerEvent, NativePointerEventPhase,
        PointerIntentResolution, RendererIntentHit,
    };
    use crate::render_graph::{
        DrawCommandKind, FontStyleDrawParam, LogicalRect, PanelDrawParams, RenderGraph,
        RenderPlane, RendererIntent, TextAlign, TextDecorationDrawParam, TextOverflowDrawParam,
        TextTransformDrawParam, UiButtonDrawParams, WhiteSpaceDrawParam,
    };
    use crate::stage_layout::{
        resolve_stage_layout, StageClientPoint, StageClientRectOrigin, StageContainerInput,
        StageHitTestPoint,
    };

    #[test]
    fn composites_press_and_focus_paint_into_the_command_without_mutating_the_projected_frame() {
        let frame = fixture_frame();
        let mut interaction = NativePointerInteractionState::new();
        resolve_pointer_event_with_interaction(
            &mut interaction,
            NativePointerEvent::new(
                NativePointerEventPhase::Press,
                StageClientPoint::default(),
                StageClientRectOrigin::default(),
            ),
            fixture_pointer(),
        );

        let paint = |interaction: &NativePointerInteractionState| {
            let feedback = frame_with_interaction_feedback(&frame, interaction).unwrap();
            // The highlight is composited into the button's own paint — no overlay
            // command is appended, so the label always stays on top.
            assert_eq!(feedback.graph.commands().len(), 1);
            match &feedback.graph.commands()[0].params {
                DrawCommandParams::UiButton(params) => params.clone(),
                params => panic!("unexpected feedback params: {params:?}"),
            }
        };
        let pressed = paint(&interaction);
        assert_eq!(pressed.background_color, "rgba(63,63,63,1.0000)");
        assert_eq!(pressed.text_color, "#ffffff");
        assert_ne!(
            pressed.border.color.as_deref(),
            Some("rgba(245,226,190,0.78)")
        );

        // A press shows no focus ring. A key or a controller does.
        interaction.reconcile(None, &frame.graph);
        let command_id = frame.graph.commands()[0].id.clone();
        interaction.focus.press(Some(&command_id));
        assert_eq!(paint(&interaction).border, pressed.border);
        interaction.navigate_to(&command_id);
        let focused = paint(&interaction);
        assert_eq!(
            focused.border.color.as_deref(),
            Some("rgba(245,226,190,0.78)")
        );
        assert_eq!(focused.border.width, 2.0);
        assert_eq!(frame.graph.commands().len(), 1);
    }

    #[test]
    fn composites_wash_colors_with_css_source_over() {
        assert_eq!(
            composite_color_over("#202020", "rgba(255,255,255,0.14)"),
            "rgba(63,63,63,1.0000)"
        );
        assert_eq!(
            composite_color_over("rgba(8,10,15,0.88)", "rgba(255,255,255,0.07)"),
            "rgba(27,29,34,0.8884)"
        );
        assert_eq!(
            composite_color_over("#202020", "transparent"),
            "rgba(32,32,32,1.0000)"
        );
        assert_eq!(
            composite_color_over("not-a-color", "transparent"),
            "not-a-color"
        );
    }

    #[test]
    fn skips_full_stage_interactive_backdrops() {
        let layout = resolve_stage_layout(None, StageContainerInput::default());
        let mut graph = RenderGraph::new(layout);
        graph.push(
            DrawCommand::new(
                "backdrop",
                RenderPlane::Screen,
                DrawCommandKind::UiSurface,
                LogicalRect {
                    x: 0.0,
                    y: 0.0,
                    width: layout.logical_width,
                    height: layout.logical_height,
                },
            )
            .interactive(true)
            .params(DrawCommandParams::Panel(PanelDrawParams {
                role: "backdrop".to_string(),
                corner_radius: 0.0,
                fill_color: "#000000".to_string(),
                border: Default::default(),
                padding: Default::default(),
                intent: Some(RendererIntent {
                    event: "ui/intent".to_string(),
                    choice_id: None,
                    element_id: Some("backdrop".to_string()),
                    action: Some("close".to_string()),
                    metadata: Default::default(),
                }),
                rotation_degrees: 0.0,
            })),
        );
        let frame = PreparedNativeFrame {
            summary: graph.summary(),
            resources: Default::default(),
            assets: Default::default(),
            passes: plan_render_passes(&graph),
            graph,
        };
        let mut interaction = NativePointerInteractionState::new();
        resolve_pointer_event_with_interaction(
            &mut interaction,
            NativePointerEvent::new(
                NativePointerEventPhase::Press,
                StageClientPoint::default(),
                StageClientRectOrigin::default(),
            ),
            PointerIntentResolution {
                point: StageHitTestPoint {
                    x: 20.0,
                    y: 20.0,
                    inside_viewport: true,
                    inside_stage: true,
                },
                intent: Some(RendererIntentHit {
                    command_id: "backdrop".to_string(),
                    intent: RendererIntent {
                        event: "ui/intent".to_string(),
                        choice_id: None,
                        element_id: Some("backdrop".to_string()),
                        action: Some("close".to_string()),
                        metadata: Default::default(),
                    },
                }),
            },
        );

        assert!(frame_with_interaction_feedback(&frame, &interaction).is_none());
    }

    fn fixture_frame() -> PreparedNativeFrame {
        let layout = resolve_stage_layout(None, StageContainerInput::default());
        let mut graph = RenderGraph::new(layout);
        graph.push(
            DrawCommand::new(
                "button",
                RenderPlane::Screen,
                DrawCommandKind::UiSurface,
                LogicalRect {
                    x: 20.0,
                    y: 20.0,
                    width: 180.0,
                    height: 56.0,
                },
            )
            .interactive(true)
            .params(DrawCommandParams::UiButton(UiButtonDrawParams {
                label: "Continue".to_string(),
                enabled: true,
                role: "button".to_string(),
                background_color: "#202020".to_string(),
                text_color: "#ffffff".to_string(),
                corner_radius: 4.0,
                border: Default::default(),
                font_family: Vec::new(),
                font_size: 20.0,
                font_style: FontStyleDrawParam::Normal,
                font_weight: None,
                letter_spacing: 0.0,
                line_height: 24.0,
                align: TextAlign::Center,
                text_decoration: TextDecorationDrawParam::None,
                text_overflow: TextOverflowDrawParam::Clip,
                text_transform: TextTransformDrawParam::None,
                white_space: WhiteSpaceDrawParam::Normal,
                padding: Default::default(),
                intent: Some(RendererIntent {
                    event: "ui/intent".to_string(),
                    choice_id: None,
                    element_id: Some("button".to_string()),
                    action: Some("continue".to_string()),
                    metadata: Default::default(),
                }),
            })),
        );
        PreparedNativeFrame {
            summary: graph.summary(),
            resources: Default::default(),
            assets: Default::default(),
            passes: plan_render_passes(&graph),
            graph,
        }
    }

    fn fixture_pointer() -> PointerIntentResolution {
        PointerIntentResolution {
            point: StageHitTestPoint {
                x: 40.0,
                y: 40.0,
                inside_viewport: true,
                inside_stage: true,
            },
            intent: Some(RendererIntentHit {
                command_id: "button".to_string(),
                intent: RendererIntent {
                    event: "ui/intent".to_string(),
                    choice_id: None,
                    element_id: Some("button".to_string()),
                    action: Some("continue".to_string()),
                    metadata: Default::default(),
                },
            }),
        }
    }
}
