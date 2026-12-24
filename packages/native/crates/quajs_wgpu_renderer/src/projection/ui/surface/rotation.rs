//! CSS `rotate` turns everything a node and its descendants paint about the
//! center of its box. One plain quad turns by itself. Anything else is painted
//! upright and turned as one picture while it is composited.
use crate::render_graph::command::rotate_about;
use crate::render_graph::{
    DrawCommand, DrawCommandParams, DrawCompositeGroup, LogicalRect, MediaFit, RoundedClip,
};
use crate::stage_layout::ResolvedStageLayout;

/// What a composite group needs to put an upright picture on the stage.
pub(super) struct Turn {
    pub transform: [f64; 6],
    pub clip_bounds: Vec<LogicalRect>,
    pub oversized: bool,
}

impl Turn {
    pub fn apply(self, group: &mut DrawCompositeGroup) {
        group.transform = self.transform;
        group.clip_bounds = self.clip_bounds;
        group.oversized = self.oversized;
    }
}

/// The area that can be painted upright, in logical units.
#[derive(Clone, Copy)]
pub(crate) struct Canvas {
    pub size: [f64; 2],
    pub physical_scale: f64,
}

impl Canvas {
    pub fn new(layout: &ResolvedStageLayout) -> Self {
        Self {
            size: [layout.logical_width, layout.logical_height],
            physical_scale: layout.physical_scale.max(0.01),
        }
    }
}

/// Turn the only visible quad among `commands`, if the renderer can place all
/// of it as four corners. Returns whether it did.
pub(super) fn turn_quad(commands: &mut [DrawCommand], degrees: f64) -> bool {
    let mut painted = commands.iter_mut().filter(|command| command.opacity > 0.0);
    let (Some(command), None) = (painted.next(), painted.next()) else {
        return false;
    };
    // The popup of a control opens in the space of its composite groups.
    if command
        .control
        .as_ref()
        .is_some_and(|control| control.parts.is_some())
        || !command.rounded_clips.is_empty()
        || !command.composite_groups.is_empty()
    {
        return false;
    }
    let rotation = match &mut command.params {
        DrawCommandParams::Image(image)
            if image.fit == MediaFit::Fill && image.sampling == Default::default() =>
        {
            &mut image.rotation_degrees
        }
        DrawCommandParams::Embed(embed) if embed.fit == MediaFit::Fill => {
            &mut embed.rotation_degrees
        }
        // Round corners, borders and chevrons are shapes of their own.
        DrawCommandParams::Panel(panel)
            if panel.corner_radius <= 0.0
                && panel.border.width <= 0.0
                && !panel.role.contains("chevron") =>
        {
            &mut panel.rotation_degrees
        }
        _ => return false,
    };
    *rotation = degrees;
    true
}

/// Whether a command blurs what is behind the node it is painted for. Inside a
/// group it would only see what that group has painted.
pub(super) fn is_open_backdrop(command: &DrawCommand) -> bool {
    command.composite_groups.is_empty()
        && matches!(command.params, DrawCommandParams::BackdropBlur(_))
}

/// Turn a backdrop blur in place about the center of a node. It samples what
/// is behind the node, so it cannot be part of the turned picture. `clips` are
/// those around the node. They stay upright.
pub(super) fn turn_backdrop(
    command: &mut DrawCommand,
    center: [f64; 2],
    degrees: f64,
    clips: &[LogicalRect],
) {
    let turn = |bounds: &mut LogicalRect| {
        let [x, y] = bounds.center();
        let [turned_x, turned_y] = rotate_about([x, y], center, degrees);
        bounds.x += turned_x - x;
        bounds.y += turned_y - y;
    };
    if let DrawCommandParams::BackdropBlur(blur) = &mut command.params {
        blur.rotation_degrees += degrees;
    }
    turn(&mut command.bounds);
    if command.clip_bounds.starts_with(clips) {
        let inside = command.clip_bounds.drain(clips.len()..);
        command
            .rounded_clips
            .extend(inside.map(RoundedClip::square));
    }
    for clip in &mut command.rounded_clips {
        clip.rotation_degrees += degrees;
        turn(&mut clip.bounds);
    }
}

/// Prepare all draws of a node for one turned picture. `clips` are those
/// around the node. They stay upright, so the picture gets them, not the draws.
pub(super) fn turn_picture(
    commands: &mut [DrawCommand],
    bounds: LogicalRect,
    degrees: f64,
    clips: &[LogicalRect],
    canvas: Canvas,
) -> Turn {
    for command in commands.iter_mut() {
        drop_clips(command, clips);
    }
    // The upright picture of a node near an edge can reach past it, where
    // nothing can be painted. Paint it further in, then move it back. One that
    // is too large gets its tiles later.
    let area = painted_area(commands, 0);
    let oversized = area.is_some_and(|area| {
        area.width > canvas.size[0] + 1e-6 || area.height > canvas.size[1] + 1e-6
    });
    let inset = area.filter(|_| !oversized).map_or([0.0; 2], |area| {
        [
            inset(area.x, area.width, canvas.size[0], canvas.physical_scale),
            inset(area.y, area.height, canvas.size[1], canvas.physical_scale),
        ]
    });
    if inset != [0.0; 2] {
        for command in commands.iter_mut() {
            shift(command, 0, inset);
        }
    }
    let [x, y] = bounds.center();
    Turn {
        transform: DrawCompositeGroup::rotation(
            [x + inset[0], y + inset[1]],
            degrees,
            inset.map(|v| -v),
        ),
        clip_bounds: clips.to_vec(),
        oversized,
    }
}

/// How far to move `start..start + length` to fit it in `0..limit`, in whole
/// physical pixels. The start wins when it is too long.
pub(super) fn inset(start: f64, length: f64, limit: f64, physical_scale: f64) -> f64 {
    let pixels = |v: f64| v * physical_scale;
    let over = start + length - limit;
    let moved = if start < 0.0 {
        pixels(-start).ceil()
    } else if over > 0.0 {
        -pixels(over).ceil().min(pixels(start).floor())
    } else {
        0.0
    };
    moved / physical_scale
}

fn drop_clips(command: &mut DrawCommand, clips: &[LogicalRect]) {
    let drop = |own: &mut Vec<LogicalRect>| {
        if own.starts_with(clips) {
            own.drain(..clips.len());
        }
    };
    for group in &mut command.composite_groups {
        drop(&mut group.clip_bounds);
        // Clips further inside belong to this group's own picture.
        if group.is_moved() {
            return;
        }
    }
    drop(&mut command.clip_bounds);
}

/// The upright box around all that `commands` paint, inside their first
/// `depth` composite groups.
pub(super) fn painted_area(commands: &[DrawCommand], depth: usize) -> Option<LogicalRect> {
    commands
        .iter()
        .filter(|command| command.opacity > 0.0)
        .map(|command| visible_area(command, depth))
        .filter(|area| !area.is_empty())
        .reduce(LogicalRect::union)
}

/// The upright box around what can be seen of a command in the space around
/// its composite groups from `depth` on. It has no size when nothing can.
fn visible_area(command: &DrawCommand, depth: usize) -> LogicalRect {
    let clipped = |area: LogicalRect, clips: &[LogicalRect]| {
        clips.iter().copied().fold(area, LogicalRect::intersection)
    };
    let area = clipped(command.turned_bounds(), &command.clip_bounds);
    command.composite_groups[depth..]
        .iter()
        .rev()
        .fold(area, |mut area, group| {
            if area.is_empty() {
                return area;
            }
            area = area.grown(group.blur_radius * 3.0);
            let points = area.corners().map(|point| group.outer_point(point));
            clipped(LogicalRect::from_corners(points), &group.clip_bounds)
        })
}

/// Move all that a command paints inside its first `depth` composite groups.
pub(super) fn shift(command: &mut DrawCommand, depth: usize, [dx, dy]: [f64; 2]) {
    let shift = |bounds: &mut LogicalRect| {
        bounds.x += dx;
        bounds.y += dy;
    };
    for group in &mut command.composite_groups[depth..] {
        group.clip_bounds.iter_mut().for_each(shift);
        for clip in &mut group.rounded_clips {
            shift(&mut clip.bounds);
        }
        if let Some(shader) = &mut group.layer_shader {
            shift(&mut shader.bounds);
        }
        // Everything further inside moves with this group.
        if group.is_moved() {
            group.transform[4] += dx;
            group.transform[5] += dy;
            return;
        }
    }
    shift(&mut command.bounds);
    command.clip_bounds.iter_mut().for_each(shift);
    for clip in &mut command.rounded_clips {
        shift(&mut clip.bounds);
    }
    if let DrawCommandParams::Shadow(shadow) = &mut command.params {
        shift(&mut shadow.source_bounds);
    }
}
