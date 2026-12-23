use crate::frame::PreparedNativeFrame;
use crate::input::control::{select_option_rects, NativeUiControlInteractionState};
use crate::render_graph::{
    DrawCommand, DrawCommandParams, PanelDrawParams, UiControlPartsDrawParam,
};

pub(super) fn apply_control_feedback(
    frame: &mut PreparedNativeFrame,
    controls: &NativeUiControlInteractionState,
    hovered_command_id: Option<&str>,
) -> bool {
    let control_commands = frame
        .graph
        .commands()
        .iter()
        .filter_map(|command| {
            command
                .control
                .as_ref()
                .map(|control| (command.clone(), control.clone()))
        })
        .collect::<Vec<_>>();
    let mut changed = false;
    let mut appended = Vec::new();

    for (command, control) in control_commands {
        let selected_index = controls.selected_index(&command.id, &control);
        let Some(selected) = control.options.get(selected_index) else {
            continue;
        };
        match &control.parts {
            UiControlPartsDrawParam::Range {
                progress_command_id,
                thumb_command_id,
                thumb_halo_command_id,
                value_command_id,
            } => {
                let denominator = control.options.len().saturating_sub(1).max(1) as f64;
                let progress = selected_index as f64 / denominator;
                if let Some(progress_command) = find_command_mut(frame, progress_command_id) {
                    progress_command.bounds.width = (command.bounds.width * progress).max(2.0);
                    changed = true;
                }
                let center_x = command.bounds.x + command.bounds.width * progress;
                if let Some(thumb) = find_command_mut(frame, thumb_command_id) {
                    thumb.bounds.x = center_x - thumb.bounds.width / 2.0;
                    changed = true;
                }
                if let Some(thumb_halo_command_id) = thumb_halo_command_id {
                    if let Some(thumb_halo) = find_command_mut(frame, thumb_halo_command_id) {
                        thumb_halo.bounds.x = center_x - thumb_halo.bounds.width / 2.0;
                        changed = true;
                    }
                }
                changed |= replace_text(frame, value_command_id, &selected.label);
            }
            UiControlPartsDrawParam::Select {
                chevron_command_id,
                value_command_id,
            } => {
                changed |= replace_text(frame, value_command_id, &selected.label);
                let is_open = controls.open_select_command_id() == Some(command.id.as_str());
                changed |= replace_select_chevron(frame, chevron_command_id, is_open);
                if is_open {
                    append_select_menu(
                        frame,
                        &command,
                        &control,
                        selected_index,
                        hovered_command_id,
                        &mut appended,
                    );
                    changed = true;
                }
            }
            UiControlPartsDrawParam::Switch {
                track_command_id,
                thumb_command_id,
                value_command_id,
            } => {
                let active = selected_index > 0;
                // Product-authored track/thumb colors come from the projection.
                // Optimistic feedback moves the thumb and label only; the next
                // engine projection resolves the selected state styling.
                let _ = track_command_id;
                if let Some(thumb) = find_command_mut(frame, thumb_command_id) {
                    thumb.bounds.x = if active {
                        command.bounds.x + command.bounds.width - thumb.bounds.width - 4.0
                    } else {
                        command.bounds.x + 4.0
                    };
                    changed = true;
                }
                changed |= replace_text(frame, value_command_id, &selected.label);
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
    control: &crate::render_graph::UiControlDrawParam,
    selected_index: usize,
    hovered_command_id: Option<&str>,
    output: &mut Vec<DrawCommand>,
) {
    let Some(value_command_id) = (match &control.parts {
        UiControlPartsDrawParam::Select {
            value_command_id, ..
        } => Some(value_command_id),
        _ => None,
    }) else {
        return;
    };
    let value_command = frame
        .graph
        .commands()
        .iter()
        .find(|candidate| candidate.id == *value_command_id);

    for (index, bounds) in select_option_rects(&frame.graph, command, control) {
        let Some(option) = control.options.get(index) else {
            continue;
        };
        let mut panel = command.clone();
        panel.id = format!("{}::option:{}::panel", command.id, index);
        panel.bounds = bounds;
        // Popup is a transient top-level surface, outside the owner Scroll clip.
        leave_clips(&mut panel);
        panel.z_index = command.z_index.saturating_add(100 + index as i32 * 2);
        panel.interactive = false;
        panel.control = None;
        panel.params = DrawCommandParams::Panel(PanelDrawParams {
            role: "ui-select-option".to_string(),
            corner_radius: 0.0,
            fill_color: match &command.params {
                DrawCommandParams::Panel(params) => params.fill_color.clone(),
                _ => "transparent".into(),
            },
            border: crate::render_graph::BorderDrawParams {
                color: value_command.and_then(|value| match &value.params {
                    DrawCommandParams::Text(params) => Some(params.color.clone()),
                    _ => None,
                }),
                width: if index == selected_index
                    || hovered_command_id
                        == Some(format!("{}::option:{}", command.id, index).as_str())
                {
                    1.0
                } else {
                    0.0
                },
            },
            padding: Default::default(),
            rotation_degrees: 0.0,
            intent: None,
        });
        output.push(panel);

        if let Some(template) = value_command {
            let mut text = template.clone();
            text.id = format!("{}::option:{}::text", command.id, index);
            text.bounds = bounds;
            text.bounds.x += 12.0;
            text.bounds.width = (text.bounds.width - 24.0).max(0.0);
            leave_clips(&mut text);
            text.z_index = command.z_index.saturating_add(101 + index as i32 * 2);
            text.interactive = false;
            text.control = None;
            if let DrawCommandParams::Text(params) = &mut text.params {
                params.text = option.label.clone();
            }
            output.push(text);
        }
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
