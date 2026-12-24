use quaui::controls::SelectPopupLayout;

use crate::frame::PreparedNativeFrame;
use crate::input::control::{select_option_command_id, NativeUiControlInteractionState};
use crate::projection::ui::{UiSurfaceControlProjection, UiSurfaceNodeRect};
use crate::render_graph::{
    BorderDrawParams, DrawCommand, DrawCommandParams, LogicalRect, PanelDrawParams,
    UiControlPartsDrawParam,
};

/// Show what the user did to sliders, selects and switches before the engine
/// projects it, and the list of an open select.
pub(super) fn apply_control_feedback(
    frame: &mut PreparedNativeFrame,
    controls: &NativeUiControlInteractionState,
) -> bool {
    let control_commands = frame
        .graph
        .commands()
        .iter()
        .filter_map(|command| {
            let control = command.control.as_ref()?;
            let shown = controls.shown(&command.id, control);
            Some((command.clone(), shown, control.parts.clone()?))
        })
        .collect::<Vec<_>>();
    let mut changed = false;
    let mut appended = Vec::new();

    for (command, control, parts) in control_commands {
        let label = control.options().get(control.selected_index());
        let label = label.map(|option| option.label.as_str());
        match &parts {
            UiControlPartsDrawParam::Range {
                progress_command_id,
                thumb_command_id,
                thumb_halo_command_id,
                value_command_id,
            } => {
                let position = control.range_position().unwrap_or_default();
                let progress = control.range_fraction(position).unwrap_or_default();
                if let Some(progress_command) = find_command_mut(frame, progress_command_id) {
                    progress_command.bounds.width = (command.bounds.width * progress).max(2.0);
                    changed = true;
                }
                let center_x = command.bounds.x + command.bounds.width * progress;
                for id in [Some(thumb_command_id), thumb_halo_command_id.as_ref()] {
                    if let Some(thumb) = id.and_then(|id| find_command_mut(frame, id)) {
                        thumb.bounds.x = center_x - thumb.bounds.width / 2.0;
                        changed = true;
                    }
                }
                // Only the application knows how a numeric slider writes its value.
                if let Some(label) = label {
                    changed |= replace_text(frame, value_command_id, label);
                }
            }
            UiControlPartsDrawParam::Select {
                chevron_command_id,
                value_command_id,
            } => {
                if let Some(label) = label {
                    changed |= replace_text(frame, value_command_id, label);
                }
                let is_open = controls.open_select() == Some(command.id.as_str());
                changed |= replace_select_chevron(frame, chevron_command_id, is_open);
                let layout = is_open
                    .then(|| controls.popup_layout(&frame.graph))
                    .flatten();
                if let Some(layout) = layout {
                    append_select_menu(
                        frame,
                        &command,
                        &control,
                        value_command_id,
                        &layout,
                        controls.highlighted_option(),
                        &mut appended,
                    );
                    changed = true;
                }
            }
            // Product-authored track/thumb colors come from the projection.
            // Optimistic feedback moves the thumb and label only; the next
            // engine projection resolves the selected state styling.
            UiControlPartsDrawParam::Switch {
                track_command_id: _,
                thumb_command_id,
                value_command_id,
            } => {
                if let Some(thumb) = find_command_mut(frame, thumb_command_id) {
                    thumb.bounds.x = if control.selected_index() == 1 {
                        command.bounds.x + command.bounds.width - thumb.bounds.width - 4.0
                    } else {
                        command.bounds.x + 4.0
                    };
                    changed = true;
                }
                if let Some(label) = label {
                    changed |= replace_text(frame, value_command_id, label);
                }
            }
        }
    }

    if !appended.is_empty() {
        frame.graph.extend(appended);
    }
    changed
}

fn append_select_menu(
    frame: &PreparedNativeFrame,
    command: &DrawCommand,
    control: &UiSurfaceControlProjection,
    value_command_id: &str,
    layout: &SelectPopupLayout,
    highlighted: usize,
    output: &mut Vec<DrawCommand>,
) {
    let mut commands = frame.graph.commands().iter();
    let value_command = commands.find(|candidate| candidate.id == *value_command_id);
    let text_color = value_command.and_then(|value| match &value.params {
        DrawCommandParams::Text(params) => Some(params.color.clone()),
        _ => None,
    });
    let fill_color = match &command.params {
        DrawCommandParams::Panel(params) => params.fill_color.clone(),
        _ => "transparent".into(),
    };
    let panel = |id: String, bounds: &UiSurfaceNodeRect, layer: i32, fill: &str, width: f64| {
        let mut panel = command.clone();
        panel.id = id;
        panel.bounds = logical_rect(bounds);
        // Popup is a transient top-level surface, outside the owner Scroll clip.
        leave_clips(&mut panel);
        panel.z_index = command.z_index.saturating_add(layer);
        panel.interactive = false;
        panel.control = None;
        panel.params = DrawCommandParams::Panel(PanelDrawParams {
            role: "ui-select-option".to_string(),
            corner_radius: 0.0,
            fill_color: fill.to_string(),
            border: BorderDrawParams {
                color: text_color.clone(),
                width,
            },
            padding: Default::default(),
            rotation_degrees: 0.0,
            intent: None,
        });
        panel
    };

    let list_id = format!("{}::options", command.id);
    output.push(panel(list_id, &layout.bounds, 100, &fill_color, 0.0));
    for (index, bounds) in &layout.rows {
        let Some(option) = control.options().get(*index) else {
            continue;
        };
        let option_id = select_option_command_id(&command.id, *index);
        let marked = *index == highlighted || *index == control.selected_index();
        let width = if marked { 1.0 } else { 0.0 };
        output.push(panel(
            format!("{option_id}::panel"),
            bounds,
            101,
            "transparent",
            width,
        ));

        if let Some(template) = value_command {
            let mut text = template.clone();
            text.id = format!("{option_id}::text");
            text.bounds = logical_rect(bounds);
            text.bounds.x += 12.0;
            text.bounds.width = (text.bounds.width - 24.0).max(0.0);
            leave_clips(&mut text);
            text.z_index = command.z_index.saturating_add(102);
            text.interactive = false;
            text.control = None;
            if let DrawCommandParams::Text(params) = &mut text.params {
                params.text = option.label.clone();
            }
            output.push(text);
        }
    }
}

fn logical_rect(rect: &UiSurfaceNodeRect) -> LogicalRect {
    LogicalRect {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
    }
}

/// A turned group has the clips around it, so a popup needs a copy without.
fn leave_clips(command: &mut DrawCommand) {
    command.clip_bounds.clear();
    command.rounded_clips.clear();
    let clipped = command.composite_groups.iter().position(|group| {
        group.is_moved() && !(group.clip_bounds.is_empty() && group.rounded_clips.is_empty())
    });
    let Some(first) = clipped else {
        return;
    };
    let groups = &mut command.composite_groups[first..];
    groups[0].z_index = groups[0].z_index.saturating_add(100);
    for group in groups {
        group.id.push_str("::popup");
        if group.is_moved() {
            group.clip_bounds.clear();
            group.rounded_clips.clear();
        }
    }
}

fn find_command_mut<'a>(
    frame: &'a mut PreparedNativeFrame,
    command_id: &str,
) -> Option<&'a mut DrawCommand> {
    frame
        .graph
        .commands_mut()
        .iter_mut()
        .find(|command| command.id == command_id)
}

fn replace_text(frame: &mut PreparedNativeFrame, command_id: &str, text: &str) -> bool {
    let Some(command) = find_command_mut(frame, command_id) else {
        return false;
    };
    let DrawCommandParams::Text(params) = &mut command.params else {
        return false;
    };
    if params.text == text {
        return false;
    }
    params.text = text.to_string();
    true
}

fn replace_select_chevron(frame: &mut PreparedNativeFrame, command_id: &str, open: bool) -> bool {
    let Some(command) = find_command_mut(frame, command_id) else {
        return false;
    };
    match &mut command.params {
        DrawCommandParams::Panel(params) => {
            let role = if open {
                "ui-select-chevron-up"
            } else {
                "ui-select-chevron-down"
            };
            if params.role == role {
                return false;
            }
            params.role = role.to_string();
            true
        }
        DrawCommandParams::Text(params) => {
            let text = if open { "^" } else { "v" };
            if params.text == text {
                return false;
            }
            params.text = text.to_string();
            true
        }
        _ => false,
    }
}
