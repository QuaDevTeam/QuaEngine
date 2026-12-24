//! Text of several styles, placed by QuaUI's shared line breaker with the
//! fonts the renderer has loaded.
use quaui::motion::Frame;
use quaui::renderer::PaintNode;
use quaui::text::{EstimatedText, TextMeasure, TextSize};
use quaui::UiSurfaceTextRunProjection as Run;

use super::super::pose::UiPose;
use super::super::style::{resolve_background_color, resolve_font_size, resolve_text_color};
use super::super::types::{UiOverlayProjection, UiSurfaceNodeRect, UiSurfaceResolvedStyle};
use super::command::text_draw_params;
use super::helpers::{apply_provenance, logical_rect, surface_renderer_intent};
use crate::projection::common::is_safe_native_dispatch_identifier;
use crate::projection::safety::{is_safe_native_text_payload, is_transparent_native_color_literal};
use crate::projection::text_measure::{TextLineMetrics, TextMeasurer};
use crate::projection::typography::font_family_resource_ids;
use crate::render_graph::{
    DrawCommand, DrawCommandKind, DrawCommandParams, EdgeInsetsDrawParam, LogicalRect,
    PanelDrawParams, RenderPlane, RendererIntent, TextAlign, TextDrawParams, TextOverflowDrawParam,
    TextTransformDrawParam, WhiteSpaceDrawParam,
};

/// The font size of text that sets none, as for text of one style.
const DEFAULT_FONT_SIZE: f64 = 28.0;
const MAX_SHADOW_BLUR: f64 = 256.0;

pub(super) struct NodeText<'a> {
    pub overlay: &'a UiOverlayProjection,
    pub frame: Frame<'a>,
    pub pose: UiPose<'a>,
    pub fonts: &'a dyn TextMeasurer,
}

/// QuaUI measures with the renderer's fonts, and with an estimate until they load.
struct Fonts<'a> {
    fonts: &'a dyn TextMeasurer,
    estimated: bool,
}

impl Fonts<'_> {
    fn line(&mut self, text: &str, style: &UiSurfaceResolvedStyle) -> Option<TextLineMetrics> {
        let line = self.fonts.line(&run_params(style, text));
        self.estimated |= line.is_none();
        line
    }
}

impl TextMeasure for Fonts<'_> {
    fn measure(
        &mut self,
        text: &str,
        style: &UiSurfaceResolvedStyle,
        max_width: Option<f64>,
    ) -> TextSize {
        match self.line(text, style) {
            Some(line) => TextSize {
                width: line.width,
                height: style.line_height.unwrap_or(line.normal_height),
            },
            None => {
                let mut style = style.clone();
                style.font_size = Some(resolve_font_size(&style, DEFAULT_FONT_SIZE));
                EstimatedText.measure(text, &style, max_width)
            }
        }
    }

    fn baseline(&mut self, style: &UiSurfaceResolvedStyle, line_height: f64) -> f64 {
        match self.line("", style) {
            Some(line) => (line_height - line.ascent - line.descent) / 2.0 + line.ascent,
            None => line_height / 2.0 + resolve_font_size(style, DEFAULT_FONT_SIZE) * 0.3,
        }
    }
}

/// The parameters to draw a piece of a line with, already collapsed and cased.
fn run_params(style: &UiSurfaceResolvedStyle, text: &str) -> TextDrawParams {
    TextDrawParams {
        align: TextAlign::Left,
        padding: Default::default(),
        text_overflow: TextOverflowDrawParam::Clip,
        text_transform: TextTransformDrawParam::None,
        white_space: WhiteSpaceDrawParam::Pre,
        ..text_draw_params(style, text.to_owned(), "ui-text-run")
    }
}

impl NodeText<'_> {
    /// What a node draws over its own box for the runs of its text: for each
    /// piece of a line its background or link, its shadow and its glyphs.
    pub fn commands(&self, entry: &PaintNode<'_, LogicalRect>, z_index: i32) -> Vec<DrawCommand> {
        let node = entry.node;
        if node.runs.is_empty()
            || !node
                .runs
                .iter()
                .all(|run| is_safe_native_text_payload(&run.text))
        {
            return Vec::new();
        }
        let style = &*self.frame.style;
        let painted = entry.painted.bounds;
        let local = UiSurfaceNodeRect {
            x: 0.0,
            y: 0.0,
            ..painted
        };
        let mut fonts = Fonts {
            fonts: self.fonts,
            estimated: false,
        };
        let mut layout = node.text_layout_in(style, local, &mut fonts);
        if fonts.estimated && style.text_overflow.is_some() {
            // Fonts load the glyphs that are drawn, so leave none out for an
            // ellipsis that is only a guess.
            let style = UiSurfaceResolvedStyle {
                text_overflow: None,
                ..style.clone()
            };
            layout = node.text_layout_in(&style, local, &mut fonts);
        }
        let Some(layout) = layout else {
            return Vec::new();
        };

        let origin = logical_rect(entry.bounds());
        let scale = entry.magnification();
        let boxes: Vec<_> = layout
            .fragments
            .iter()
            .map(|fragment| LogicalRect {
                x: origin.x + fragment.x * scale.x,
                y: origin.y + fragment.top * scale.y,
                width: fragment.width * scale.x,
                height: fragment.height * scale.y,
            })
            .collect();
        // Every piece is drawn in one box, so that rounding it to whole pixels
        // moves them together. It leaves room for glyphs that lean out.
        let overhang = node
            .runs
            .iter()
            .map(|run| resolve_font_size(&run.painted_style(style, None), DEFAULT_FONT_SIZE))
            .fold(0.0, f64::max)
            * scale.y.max(scale.x);
        let area = boxes.iter().fold(origin, |area, piece| {
            let (x, y) = (area.x.min(piece.x), area.y.min(piece.y));
            LogicalRect {
                x,
                y,
                width: (area.x + area.width).max(piece.x + piece.width + overhang) - x,
                height: (area.y + area.height).max(piece.y + piece.height + overhang) - y,
            }
        });

        let command_id = format!("ui:{}:{}", self.overlay.element_id, node.id);
        let mut pieces = vec![0_usize; node.runs.len()];
        let mut commands = Vec::new();
        for (index, (fragment, bounds)) in layout.fragments.iter().zip(boxes).enumerate() {
            let run = &node.runs[fragment.run];
            let link = self.link(run, entry);
            let state = link.as_ref().and_then(|(id, _)| self.pose.link(id));
            let painted = run.painted_style(style, state);
            let painted = painted.magnified(scale);

            let fill = resolve_background_color(&painted, "transparent");
            if link.is_some() || !is_transparent_native_color_literal(&fill) {
                let piece = pieces[fragment.run];
                pieces[fragment.run] += 1;
                let (id, piece_of, intent) = match link {
                    Some((id, intent)) if piece == 0 => (id, None, Some(intent)),
                    Some((id, intent)) => (format!("{id}:line-{piece}"), Some(id), Some(intent)),
                    None => (format!("{command_id}:text-fill-{index}"), None, None),
                };
                let mut panel = DrawCommand::new(
                    id,
                    RenderPlane::Screen,
                    DrawCommandKind::RoundedRect,
                    bounds,
                )
                .interactive(intent.is_some())
                .params(DrawCommandParams::Panel(PanelDrawParams {
                    role: "ui-text-run".to_owned(),
                    corner_radius: 0.0,
                    fill_color: fill,
                    border: Default::default(),
                    padding: Default::default(),
                    intent,
                    rotation_degrees: 0.0,
                }));
                panel.piece_of = piece_of;
                panel.state_styled = !run.state_styles.is_empty();
                commands.push(panel);
            }

            let mut params = run_params(&painted, &fragment.text);
            params.line_height = bounds.height;
            let glyphs = |id: String, area: LogicalRect, mut params: TextDrawParams| {
                params.padding = EdgeInsetsDrawParam {
                    top: params.padding.top + bounds.y - area.y,
                    left: params.padding.left + bounds.x - area.x,
                    ..params.padding
                };
                DrawCommand::new(id, RenderPlane::Screen, DrawCommandKind::Text, area)
                    .resources(font_family_resource_ids(&params.font_family))
                    .params(DrawCommandParams::Text(params))
            };
            if let Some(shadow) = painted
                .text_shadow
                .as_ref()
                .filter(|shadow| !shadow.inset && shadow.spread_radius == 0.0)
            {
                let blur_radius = shadow.blur_radius.clamp(0.0, MAX_SHADOW_BLUR);
                let reach = blur_radius * 1.5;
                let mut params = params.clone();
                params.color = resolve_text_color(
                    &UiSurfaceResolvedStyle {
                        color: Some(shadow.color.clone()),
                        ..Default::default()
                    },
                    "transparent",
                );
                params.blur_radius = blur_radius;
                let mut command = glyphs(format!("{command_id}:text-shadow-{index}"), area, params);
                command.bounds = LogicalRect {
                    x: area.x + shadow.offset_x - reach,
                    y: area.y + shadow.offset_y - reach,
                    width: area.width + reach * 2.0,
                    height: area.height + reach * 2.0,
                };
                if let DrawCommandParams::Text(params) = &mut command.params {
                    params.padding.top += reach;
                    params.padding.right += reach;
                    params.padding.bottom += reach;
                    params.padding.left += reach;
                }
                commands.push(command);
            }
            commands.push(glyphs(format!("{command_id}:text-{index}"), area, params));
        }
        commands
            .into_iter()
            .map(|command| {
                let command = command
                    .z_index(z_index)
                    .clip_bounds(entry.clips.iter().copied());
                let command = apply_provenance(command, &self.overlay.provenance);
                apply_provenance(command, &node.provenance)
            })
            .collect()
    }

    /// The command id and intent of a run that can be activated.
    fn link(
        &self,
        run: &Run,
        entry: &PaintNode<'_, LogicalRect>,
    ) -> Option<(String, RendererIntent)> {
        let disabled = |a: &Option<quaui::UiSurfaceAccessibilityProjection>| {
            a.as_ref().is_some_and(|a| a.disabled)
        };
        if disabled(&entry.node.accessibility) || disabled(&run.accessibility) {
            return None;
        }
        let id = run
            .id
            .as_deref()
            .filter(|id| is_safe_native_dispatch_identifier(id))?;
        let element_id = format!("{}:{id}", self.overlay.element_id);
        let intent = surface_renderer_intent(element_id.clone(), run.intent.as_ref()?)?;
        Some((format!("ui:{element_id}"), intent))
    }
}
