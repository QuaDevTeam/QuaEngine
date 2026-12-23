//! A turned picture can be larger than the canvas it is painted on upright. The
//! part of it that can be seen is painted alone, in tiles if it is still too
//! large. Each tile is a group with its own inset.
use crate::render_graph::{DrawCommand, LogicalRect, RoundedClip};

use super::rotation::{inset, painted_area, shift, Canvas};

/// Give each oversized picture its tiles. `commands` are in paint order.
pub(crate) fn tile_pictures(commands: &mut Vec<DrawCommand>, canvas: Canvas) {
    let mut start = 0;
    while let Some(command) = commands.get(start) {
        let groups = &command.composite_groups;
        let Some(depth) = groups.iter().position(|group| group.oversized) else {
            start += 1;
            continue;
        };
        let id = &groups[depth].id;
        let is_inside = |command: &&DrawCommand| {
            let group = command.composite_groups.get(depth);
            group.is_some_and(|group| group.id == *id)
        };
        let end = start + commands[start..].iter().take_while(is_inside).count();
        // The same command can be in another such picture further inside.
        let tiles = tiles(&commands[start..end], depth, canvas);
        commands.splice(start..end, tiles);
    }
}

fn tiles(commands: &[DrawCommand], depth: usize, canvas: Canvas) -> Vec<DrawCommand> {
    let pixel = 1.0 / canvas.physical_scale;
    // What a tile needs around it for blurs and for sampling between pixels.
    let blur = |command: &DrawCommand| -> f64 {
        let groups = &command.composite_groups[depth..];
        groups.iter().map(|group| group.blur_radius).sum()
    };
    let margin = commands.iter().map(blur).fold(0.0, f64::max) * 3.0 + 2.0 * pixel;
    let group = &commands[0].composite_groups[depth];
    let stage = LogicalRect {
        width: canvas.size[0],
        height: canvas.size[1],
        ..Default::default()
    };
    let clips = group.clip_bounds.iter().copied();
    let stage = clips.fold(stage, LogicalRect::intersection);
    let corners = stage.corners().map(|point| group.local_point(point));
    let (Some(area), [Some(a), Some(b), Some(c), Some(d)]) =
        (painted_area(commands, depth + 1), corners)
    else {
        return Vec::new();
    };
    let seen = LogicalRect::from_corners([a, b, c, d]).intersection(area.grown(margin));
    if stage.is_empty() || seen.is_empty() {
        return Vec::new();
    }

    let source = |tile: LogicalRect| tile.grown(margin).intersection(area);
    let whole = source(seen);
    let columns = edges(
        seen.x,
        seen.width,
        whole.width,
        canvas.size[0],
        margin,
        pixel,
    );
    let rows = edges(
        seen.y,
        seen.height,
        whole.height,
        canvas.size[1],
        margin,
        pixel,
    );
    let is_split = columns.len() > 2 || rows.len() > 2;
    let mut tiles = Vec::new();
    let mut index = 0;
    for y in rows.windows(2) {
        for x in columns.windows(2) {
            let tile = LogicalRect {
                x: x[0],
                y: y[0],
                width: x[1] - x[0],
                height: y[1] - y[0],
            };
            let source = source(tile);
            let distance = [
                inset(
                    source.x,
                    source.width,
                    canvas.size[0],
                    canvas.physical_scale,
                ),
                inset(
                    source.y,
                    source.height,
                    canvas.size[1],
                    canvas.physical_scale,
                ),
            ];
            tiles.extend(commands.iter().cloned().map(|mut command| {
                shift(&mut command, depth + 1, distance);
                let group = &mut command.composite_groups[depth];
                if is_split {
                    let [x, y] = group.outer_point(tile.center());
                    group.rounded_clips.push(RoundedClip {
                        rotation_degrees: group.transform[1].atan2(group.transform[0]).to_degrees(),
                        ..RoundedClip::square(LogicalRect {
                            x: x - tile.width / 2.0,
                            y: y - tile.height / 2.0,
                            ..tile
                        })
                    });
                }
                let [x, y] = group.outer_point(distance.map(|v| -v));
                group.transform[4..].copy_from_slice(&[x, y]);
                group.oversized = false;
                // Draws and groups are found by id. A prefix keeps the
                // suffixes that name the parts of a node.
                if index > 0 {
                    let rename = |id: &mut String| *id = format!("tile-{depth}-{index}:{id}");
                    rename(&mut command.id);
                    for group in &mut command.composite_groups[depth..] {
                        rename(&mut group.id);
                    }
                }
                command
            }));
            index += 1;
        }
    }
    tiles
}

/// Where the tiles along one axis start and end. `source` is what has to be
/// painted for all of them.
fn edges(start: f64, length: f64, source: f64, canvas: f64, margin: f64, pixel: f64) -> Vec<f64> {
    let count = if source + pixel <= canvas {
        1.0
    } else {
        // A very wide blur loses some of its reach rather than taking many tiles.
        let usable = (canvas - 2.0 * margin - 3.0 * pixel).max(canvas / 2.0);
        (length / usable).ceil().max(1.0)
    };
    let mut edges = vec![start];
    // At a right angle an edge would cut pixels at a fixed place. This odd one
    // is never their center, so each belongs to one tile.
    let inner = |index: usize| {
        let edge = start + length * index as f64 / count;
        ((edge / pixel).floor() + 0.32) * pixel
    };
    edges.extend((1..count as usize).map(inner));
    edges.push(start + length);
    edges
}
