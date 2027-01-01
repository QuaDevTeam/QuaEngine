use quaui::motion::{Frame, Motion};
use quaui::paint::{resolve_filter, FilterStep};
use quaui::renderer::{NativePaintHost, Offset, PaintNode, PaintedBox};

use crate::projection::common::is_safe_native_dispatch_identifier;
use crate::projection::safety::{is_safe_native_ui_rect, is_safe_native_ui_surface_node_numbers};
use crate::projection::text_measure::TextMeasurer;
use crate::projection::typography::font_family_resource_ids;
use crate::render_graph::graph::sort_in_paint_order;
use crate::render_graph::{
    BackdropBlurDrawParams, BorderDrawParams, ColorMatrix, DrawCommand, DrawCommandKind,
    DrawCommandParams, DrawCompositeGroup, LogicalRect, PanelDrawParams, RoundedClip,
    ShadowDrawStyle,
};

use super::super::pose::UiPose;
use super::super::style::{
    resolve_border_radius, resolve_corner_radii, resolve_font_family, resolve_opacity,
    resolve_rotate_deg,
};
use super::super::types::{
    UiOverlayProjection, UiSurfaceControlProjection, UiSurfaceNodeKind, UiSurfaceNodeProjection,
    UiSurfaceResolvedStyle,
};
use super::command::{
    scroll_clip_command, style_has_visible_box_paint, surface_background_gradient_command,
    surface_background_image_command, surface_border_edge_commands, surface_box_shadow_commands,
    surface_boxed_text_command, surface_field_text_command, surface_node_command,
    surface_scroll_panel_command, surface_state_image_commands, surface_text_shadow_commands,
};
use super::helpers::{logical_rect, StageNode};
use super::rotation::{is_open_backdrop, turn_backdrop, turn_picture, turn_quad, Canvas, Turn};
use super::runs::NodeText;

pub(super) struct EngineSurfacePainter<'a> {
    pub commands: &'a mut Vec<DrawCommand>,
    pub overlay: &'a UiOverlayProjection,
    pub canvas: Canvas,
    pub base: i32,
    /// Interaction states and running transitions. A new one paints at rest.
    pub motion: &'a Motion,
    pub pose: UiPose<'a>,
    pub fonts: &'a dyn TextMeasurer,
}

/// The commands a node emitted for itself, before those of its descendants.
pub(super) struct OwnCommands {
    start: usize,
    end: usize,
}

impl EngineSurfacePainter<'_> {
    fn depth(&self, rank: usize) -> i32 {
        self.base
            .saturating_add(i32::try_from(rank).unwrap_or(i32::MAX).saturating_mul(3))
    }

    fn frame<'n>(&self, node: &'n UiSurfaceNodeProjection) -> Frame<'n> {
        self.motion.frame(node, self.pose.now)
    }

    fn stage_node<'n>(&self, entry: &PaintNode<'n, LogicalRect>) -> StageNode<'n> {
        StageNode::new(entry, self.frame(entry.node))
    }
}

impl NativePaintHost for EngineSurfacePainter<'_> {
    type Clip = LogicalRect;
    type Mark = OwnCommands;

    fn accepts(&self, node: &UiSurfaceNodeProjection, offset: Offset) -> bool {
        is_safe_native_dispatch_identifier(&node.id)
            && is_safe_native_ui_surface_node_numbers(node)
            // Nested scales multiply, so check where the node ends up as well.
            && is_safe_native_ui_rect(&offset.rect(node.bounds))
    }

    fn clip(&self, rect: quaui::UiSurfaceNodeRect) -> LogicalRect {
        logical_rect(rect)
    }

    fn painted_box(&self, node: &UiSurfaceNodeProjection) -> PaintedBox {
        self.frame(node).painted_box()
    }

    fn paint(&mut self, entry: &PaintNode<'_, LogicalRect>) -> OwnCommands {
        let start = self.commands.len();
        let z = self.depth(entry.span.start);
        let node = self.stage_node(entry);
        if node.kind == UiSurfaceNodeKind::Scroll {
            append_scroll_paint(self.commands, self.overlay, &node, z, entry.clips, 1.0);
        } else if entry.paints_box() && !is_plain_group(&node) {
            self.commands.extend(painted_surface_node_commands(
                self.overlay,
                &node,
                z,
                entry.clips,
                1.0,
                self.canvas.physical_scale,
            ));
            let text = NodeText {
                overlay: self.overlay,
                frame: self.frame(entry.node),
                pose: self.pose,
                fonts: self.fonts,
            };
            self.commands.extend(text.commands(entry, z));
        }
        let own = &mut self.commands[start..];
        for command in own.iter_mut() {
            command.magnification = node.magnification;
        }
        if !node.state_styles.is_empty() && !own.is_empty() {
            let id = format!("ui:{}:{}", self.overlay.element_id, node.id);
            if let Some(main) = own.iter_mut().find(|command| command.id == id) {
                main.state_styled = true;
                // Fonts that another state uses must be loaded before it is entered.
                for style in std::iter::once(node.authored_style())
                    .chain(node.state_styles.values().map(|state| &state.style))
                {
                    for font in font_family_resource_ids(&resolve_font_family(style)) {
                        if !main.resource_ids.contains(&font) {
                            main.resource_ids.push(font);
                        }
                    }
                }
            }
            let hidden = surface_state_image_commands(self.overlay, &node, z, &id, own);
            self.commands.extend(hidden);
        }
        if entry.node.provenance.is_empty() && !entry.provenance.is_empty() {
            for command in &mut self.commands[start..] {
                if let Some(id) = entry.provenance.safe_content_package_id() {
                    command.owner_package_id = Some(id.to_string());
                    if let Some(embed) = &mut command.embed_surface {
                        embed.owner_package_id = Some(id.to_string());
                    }
                }
                let reqs = entry
                    .provenance
                    .safe_required_runtime_packages()
                    .map(str::to_owned)
                    .collect::<Vec<_>>();
                command.required_package_ids.extend(reqs.iter().cloned());
                if let Some(embed) = &mut command.embed_surface {
                    embed.required_package_ids.extend(reqs);
                }
            }
        }
        OwnCommands {
            start,
            end: self.commands.len(),
        }
    }

    fn finish(&mut self, entry: &PaintNode<'_, LogicalRect>, own: OwnCommands) {
        let node = self.stage_node(entry);
        let z = self.depth(entry.span.start);
        let children_end = self.commands.len();
        if node.kind == UiSurfaceNodeKind::Scroll {
            self.commands.push(scroll_clip_command(
                self.overlay,
                &node,
                self.depth(entry.span.last).saturating_add(2),
                entry.clips,
                &format!("ui:{}:{}:clip-end", self.overlay.element_id, node.id),
                DrawCommandKind::ClipEnd,
                node.bounds,
            ));
        }
        if own.start == self.commands.len() && !node.shaders.is_empty() {
            let id = format!("ui:{}:{}", self.overlay.element_id, node.id);
            let input = DrawCommand::transparent_input(
                id,
                crate::render_graph::RenderPlane::Screen,
                node.bounds,
            )
            .z_index(z)
            .clip_bounds(entry.clips.iter().copied());
            let input = super::helpers::apply_provenance(input, &self.overlay.provenance);
            self.commands
                .push(super::helpers::apply_provenance(input, entry.provenance));
        }
        let descendants = own.end - own.start..children_end - own.start;
        let commands = &mut self.commands[own.start..];
        draw_select_arrow(commands, self.overlay, &node);
        apply_shaders(commands, self.overlay, &node, entry.clips, z);
        apply_rounded_clip(commands, descendants.clone(), &node);
        let turn = apply_rotation(
            commands,
            descendants,
            self.overlay,
            &node,
            entry.clips,
            z,
            self.canvas,
        );
        apply_effects(commands, self.overlay, &node, z, turn);
    }
}

/// Whether a container only places its children here. Of the containers, only
/// boxes and rows take clicks, so an intent gives the others no box.
fn is_plain_group(node: &UiSurfaceNodeProjection) -> bool {
    matches!(
        node.kind,
        UiSurfaceNodeKind::Column
            | UiSurfaceNodeKind::Fragment
            | UiSurfaceNodeKind::Grid
            | UiSurfaceNodeKind::Layer
            | UiSurfaceNodeKind::SafeArea
            | UiSurfaceNodeKind::Stack
    ) && node.style == Default::default()
        && node.state_styles.is_empty()
        && node.events.is_empty()
        && node.drag.is_none()
        && node.sticky.is_none()
}

/// Draw the arrow QuaUI generates for a select as a shape. Few game fonts have
/// its glyph, and the shape can point up while the list is open.
fn draw_select_arrow(
    commands: &mut [DrawCommand],
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
) {
    let Some(UiSurfaceControlProjection::Select { parts, .. }) = &node.control else {
        return;
    };
    let id = format!("ui:{}:{}", overlay.element_id, parts.chevron);
    let Some(command) = commands.iter_mut().find(|command| command.id == id) else {
        return;
    };
    let DrawCommandParams::Text(text) = &command.params else {
        return;
    };
    if text.text != "▾" {
        return;
    }
    let (width, height) = (text.font_size * 0.5, text.font_size * 0.3);
    let [x, y] = command.bounds.center();
    command.kind = DrawCommandKind::RoundedRect;
    command.params = DrawCommandParams::Panel(PanelDrawParams {
        role: "ui-select-chevron-down".to_string(),
        corner_radius: 0.0,
        fill_color: text.color.clone(),
        border: BorderDrawParams::default(),
        padding: Default::default(),
        intent: None,
        rotation_degrees: 0.0,
    });
    command.bounds = LogicalRect {
        x: x - width / 2.0,
        y: y - height / 2.0,
        width,
        height,
    };
}

/// Shaders, rotation, filters and opacity apply to a node together with its
/// descendants, in that order.
fn apply_shaders(
    commands: &mut [DrawCommand],
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    clips: &[LogicalRect],
    z_index: i32,
) {
    for (index, shader) in node.shaders.iter().enumerate() {
        let group = DrawCompositeGroup::shader(
            format!("shader:ui:{}:{}:{index}", overlay.element_id, node.id),
            z_index,
            node.bounds,
            shader,
        )
        .with_clips(clips, &[]);
        for command in commands.iter_mut() {
            command.prepend_group(&group);
        }
    }
}

/// Turn the node where it is, or return what its outermost group has to do.
#[allow(clippy::too_many_arguments)]
fn apply_rotation(
    commands: &mut [DrawCommand],
    descendants: std::ops::Range<usize>,
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    clips: &[LogicalRect],
    z_index: i32,
    canvas: Canvas,
) -> Option<Turn> {
    let degrees = resolve_rotate_deg(&node.style);
    if degrees == 0.0 {
        return None;
    }
    let blurs_backdrop =
        descendants.start > 0 && matches!(commands[0].params, DrawCommandParams::BackdropBlur(_));
    let (backdrop, content) = commands.split_at_mut(usize::from(blurs_backdrop));
    let center = node.bounds.center();
    for command in backdrop {
        turn_backdrop(command, center, degrees, clips);
    }
    if content.is_empty() || (descendants.is_empty() && turn_quad(content, degrees)) {
        return None;
    }
    // A descendant blurs what is behind this node as well, unless something
    // else than the turn isolates the node. So it is no part of the picture,
    // but between what the node paints before and after it.
    let splits = !blurs_backdrop && !is_isolated(node) && content.iter().any(is_open_backdrop);
    if !blurs_backdrop && !splits {
        return Some(turn_picture(content, node.bounds, degrees, clips, canvas));
    }
    if splits {
        sort_in_paint_order(content);
    }
    let is_apart = |command: &DrawCommand| splits && is_open_backdrop(command);
    let id = format!("ui:{}:{}:content", overlay.element_id, node.id);
    let parts = content.chunk_by_mut(|a, b| is_apart(a) == is_apart(b));
    for (index, part) in parts.enumerate() {
        if is_apart(&part[0]) {
            for command in part {
                turn_backdrop(command, center, degrees, clips);
                command.z_index = z_index;
            }
            continue;
        }
        let mut group = DrawCompositeGroup {
            id: match index {
                0 => id.clone(),
                _ => format!("{id}:{index}"),
            },
            z_index,
            ..Default::default()
        };
        turn_picture(part, node.bounds, degrees, clips, canvas).apply(&mut group);
        for command in part {
            command.prepend_group(&group);
        }
    }
    None
}

/// Whether a node is painted apart from what is behind it, in any state.
fn is_isolated(node: &StageNode<'_>) -> bool {
    !node.shaders.is_empty()
        || node.opacity < 1.0
        || isolates(&node.style)
        || has_isolating_state(node)
}

/// A state that isolates the node keeps its group at rest, so an effect that
/// targets the group by id finds it in every state.
fn has_isolating_state(node: &StageNode<'_>) -> bool {
    node.state_styles
        .values()
        .any(|state| isolates(&state.style))
}

fn isolates(style: &UiSurfaceResolvedStyle) -> bool {
    resolve_opacity(style, 1.0) < 1.0 || !resolve_filter(style).is_empty()
}

fn apply_effects(
    commands: &mut [DrawCommand],
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_index: i32,
    turn: Option<Turn>,
) {
    let id = format!("ui:{}:{}", overlay.element_id, node.id);
    let mut passes = filter_passes(&resolve_filter(&node.style));
    if node.shaders.is_empty() {
        if let ([command], [pass]) = (&mut *commands, passes.as_slice()) {
            if pass.fold_into(command) {
                passes.clear();
            }
        }
    }
    let last = passes.pop();
    if last.is_none() && turn.is_none() && node.opacity >= 1.0 && !has_isolating_state(node) {
        return;
    }
    // Filters run in written order, so the first pass is the innermost group.
    // CSS applies opacity after the last one. A rotation gives the same result
    // before and after both, so the last pass can turn its picture as well.
    let mut outer = last.unwrap_or_default().group(id.clone(), z_index);
    if let Some(turn) = turn {
        turn.apply(&mut outer);
    }
    let groups = passes
        .into_iter()
        .enumerate()
        .map(|(index, pass)| pass.group(DrawCompositeGroup::filter_id(&id, index), z_index))
        .chain(std::iter::once(DrawCompositeGroup {
            opacity: node.opacity,
            ..outer
        }));
    for group in groups {
        for command in commands.iter_mut() {
            command.prepend_group(&group);
        }
    }
}

/// What one composite pass can filter: a blur, then colors.
#[derive(Default)]
struct FilterPass {
    blur_radius: f64,
    color_matrices: Vec<ColorMatrix>,
}

fn filter_passes(steps: &[FilterStep]) -> Vec<FilterPass> {
    let mut passes: Vec<FilterPass> = Vec::new();
    for step in steps {
        match step {
            FilterStep::Blur(radius) => passes.push(FilterPass {
                blur_radius: *radius,
                ..Default::default()
            }),
            FilterStep::Color(matrix) => {
                if passes.is_empty() {
                    passes.push(FilterPass::default());
                }
                let matrices = &mut passes.last_mut().unwrap().color_matrices;
                matrices.push(ColorMatrix(matrix.map(|row| row.map(|value| value as f32))));
            }
        }
    }
    passes
}

impl FilterPass {
    /// Color the only picture of a node while sampling it, which saves an
    /// offscreen pass.
    fn fold_into(&self, command: &mut DrawCommand) -> bool {
        if self.blur_radius > 0.0 {
            return false;
        }
        let target = match &mut command.params {
            DrawCommandParams::Image(image) if image.sampling == Default::default() => {
                &mut image.color_matrix
            }
            DrawCommandParams::Embed(embed) => &mut embed.color_matrix,
            _ => return false,
        };
        *target = ColorMatrix::chain(&self.color_matrices);
        target.is_some()
    }

    fn group(self, id: String, z_index: i32) -> DrawCompositeGroup {
        DrawCompositeGroup {
            id,
            z_index,
            blur_radius: self.blur_radius,
            color_matrices: self.color_matrices,
            ..Default::default()
        }
    }
}

fn apply_rounded_clip(
    commands: &mut [DrawCommand],
    descendants: std::ops::Range<usize>,
    node: &StageNode<'_>,
) {
    let radius = resolve_border_radius(&node.style, 0.0);
    if radius <= 0.0 {
        return;
    }
    let clip = RoundedClip {
        bounds: node.bounds,
        radius,
        corner_radii: Some(resolve_corner_radii(&node.style)),
        rotation_degrees: 0.0,
    };
    let radii = clip.resolved_radii();
    let asymmetric = radii.iter().any(|value| *value != radii[0]);
    let clips_children = node.clip_children || node.kind == UiSurfaceNodeKind::Scroll;
    for (index, command) in commands.iter_mut().enumerate() {
        let mut moved = false;
        if clips_children {
            for group in &mut command.composite_groups {
                moved = group.is_moved();
                // Child shaders can create opaque pixels from transparent
                // input. Apply the overflow shape again to their output.
                if moved || group.layer_shader.is_some() {
                    group.rounded_clips.push(clip);
                }
                // A turned child is clipped after it is turned.
                if moved {
                    break;
                }
            }
        }
        if descendants.contains(&index) {
            if clips_children && !moved {
                command.rounded_clips.push(clip);
            }
            continue;
        }
        let media = matches!(
            command.params,
            DrawCommandParams::Image(_)
                | DrawCommandParams::Embed(_)
                | DrawCommandParams::Video(_)
                | DrawCommandParams::BackdropBlur(_)
        ) || command.id.contains(":border-");
        // Boxes round their own corners, but only all four alike.
        let own_radius = match &mut command.params {
            DrawCommandParams::Panel(params) => Some(&mut params.corner_radius),
            DrawCommandParams::UiButton(params) => Some(&mut params.corner_radius),
            DrawCommandParams::Gradient(params) => Some(&mut params.corner_radius),
            _ => None,
        }
        .filter(|_| asymmetric);
        let squared = own_radius.is_some();
        if let Some(own_radius) = own_radius {
            *own_radius = 0.0;
        }
        if media || squared {
            command.rounded_clips.push(clip);
        }
    }
}

fn append_backdrop_blur(
    commands: &mut Vec<DrawCommand>,
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
) {
    let bounds = node.bounds;
    let command_id = format!("ui:{}:{}", overlay.element_id, node.id);
    if let Some(blur_radius) = node
        .style
        .backdrop_filter
        .as_ref()
        .map(|filter| filter.blur_radius)
        .filter(|value| value.is_finite() && *value > 0.0)
    {
        commands.push(
            DrawCommand::new(
                format!("{command_id}:backdrop-blur"),
                crate::render_graph::RenderPlane::Screen,
                DrawCommandKind::BackdropBlur,
                bounds,
            )
            .z_index(z_base)
            .opacity(effective_opacity)
            .clip_bounds(clip_bounds.iter().copied())
            .params(DrawCommandParams::BackdropBlur(BackdropBlurDrawParams {
                blur_radius,
                rotation_degrees: 0.0,
            })),
        );
    }
}

fn append_scroll_paint(
    commands: &mut Vec<DrawCommand>,
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
) {
    let paint_start = commands.len();
    let bounds = node.bounds;
    let command_id = format!("ui:{}:{}", overlay.element_id, node.id);
    append_backdrop_blur(
        commands,
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
    );
    commands.extend(surface_box_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
        ShadowDrawStyle::Outer,
    ));
    commands.extend(surface_text_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
    ));
    commands.extend(surface_background_gradient_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        bounds,
        effective_opacity,
    ));
    if let Some(command) = surface_background_image_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        effective_opacity,
    ) {
        commands.push(command);
    }
    commands.push(surface_scroll_panel_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        bounds,
        effective_opacity,
    ));
    commands.extend(surface_border_edge_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        bounds,
        effective_opacity,
    ));
    commands.extend(surface_box_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
        ShadowDrawStyle::Inset,
    ));
    let mut own_paint = commands.drain(paint_start..).collect();
    normalize_surface_paint(&mut own_paint, node, &command_id);
    commands.extend(own_paint);
    commands.push(scroll_clip_command(
        overlay,
        node,
        z_base.saturating_add(1),
        clip_bounds,
        &format!("{command_id}:clip-start"),
        DrawCommandKind::ClipStart,
        bounds,
    ));
}

fn painted_surface_node_commands(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
    physical_scale: f64,
) -> Vec<DrawCommand> {
    let mut commands = Vec::new();
    let bounds = node.bounds;
    let command_id = format!("ui:{}:{}", overlay.element_id, node.id);
    append_backdrop_blur(
        &mut commands,
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
    );
    commands.extend(surface_box_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
        ShadowDrawStyle::Outer,
    ));
    commands.extend(surface_text_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
    ));
    commands.extend(surface_background_gradient_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        bounds,
        effective_opacity,
    ));
    if let Some(command) = surface_background_image_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        effective_opacity,
    ) {
        commands.push(command);
    }

    if (matches!(
        node.kind,
        UiSurfaceNodeKind::Image | UiSurfaceNodeKind::Video | UiSurfaceNodeKind::Embed
    ) || node.video.is_some())
        && style_has_visible_box_paint(&node.style)
    {
        let fill = super::command::surface_panel_node_command(
            node,
            format!("{command_id}:background-fill"),
            bounds,
            "ui-media-box",
            "transparent",
            None,
        )
        .z_index(z_base)
        .opacity(effective_opacity)
        .clip_bounds(clip_bounds.iter().copied());
        let fill = super::helpers::apply_provenance(fill, &overlay.provenance);
        commands.push(super::helpers::apply_provenance(fill, &node.provenance));
    }

    if let Some(command) = surface_node_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
        physical_scale,
    ) {
        commands.push(command);
    }
    commands.extend(surface_boxed_text_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        effective_opacity,
    ));
    commands.extend(surface_field_text_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        effective_opacity,
    ));
    commands.extend(surface_border_edge_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        &command_id,
        bounds,
        effective_opacity,
    ));
    commands.extend(surface_box_shadow_commands(
        overlay,
        node,
        z_base,
        clip_bounds,
        effective_opacity,
        ShadowDrawStyle::Inset,
    ));
    normalize_surface_paint(&mut commands, node, &command_id);
    commands
}

// Background color is below background images/gradients; inset and text shadows
// are below foreground glyphs. A button's combined fill/label command must be
// separated when intermediate paint layers exist, or the fill hides its shadow.
fn normalize_surface_paint(commands: &mut Vec<DrawCommand>, _node: &StageNode<'_>, id: &str) {
    let layered = commands.iter().any(|command| command.id.contains(":background-")
        || command.id.contains(":text-shadow")
        || matches!(&command.params, DrawCommandParams::Shadow(s) if s.style == ShadowDrawStyle::Inset));
    if !layered {
        return;
    }
    if let Some(main) = commands.iter_mut().find(|c| c.id == id) {
        let mut fill = main.clone();
        let paint = match &mut main.params {
            DrawCommandParams::Panel(p) => {
                let color = std::mem::replace(&mut p.fill_color, "transparent".into());
                Some((color, p.corner_radius))
            }
            DrawCommandParams::UiButton(p) => {
                let color = std::mem::replace(&mut p.background_color, "transparent".into());
                Some((color, p.corner_radius))
            }
            _ => None,
        };
        if let Some((color, radius)) = paint {
            fill.id = format!("{id}:background-fill");
            fill.interactive = false;
            fill.control = None;
            fill.resource_ids.clear();
            fill.params = DrawCommandParams::Panel(crate::render_graph::PanelDrawParams {
                role: "ui-background-fill".into(),
                fill_color: color,
                corner_radius: radius,
                border: Default::default(),
                padding: Default::default(),
                intent: None,
                rotation_degrees: 0.0,
            });
            commands.push(fill);
        }
    }
    commands.sort_by_key(surface_paint_rank);
}

fn surface_paint_rank(command: &DrawCommand) -> u8 {
    match &command.params {
        DrawCommandParams::BackdropBlur(_) => 0,
        DrawCommandParams::Shadow(shadow) if shadow.style == ShadowDrawStyle::Outer => 0,
        _ if command.id.ends_with(":background-fill") => 1,
        _ if command.id.contains(":background-") => 2,
        DrawCommandParams::Shadow(_) => 3,
        _ if command.id.contains(":text-shadow") => 4,
        _ if command.id.contains(":border-") => 6,
        _ => 5,
    }
}
