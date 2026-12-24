use crate::input::{
    resolve_pointer_event_with_interaction, NativeKeyInput, NativePointerButton,
    NativePointerEvent, NativePointerEventPhase, NativePointerEventResolution,
    PointerIntentResolution, RendererIntentHit,
};
use crate::projection::ui::UiSurfaceControlProjection as Control;
use crate::render_graph::{RendererIntent, UiControlDrawParam};
use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};
use serde_json::Value;

use super::NativeRendererState;

fn is_primary_pointer_button(event: &NativePointerEvent) -> bool {
    matches!(event.button, None | Some(NativePointerButton::Primary))
}

impl NativeRendererState {
    pub fn hit_intent(&self, logical_x: f64, logical_y: f64) -> Option<RendererIntentHit> {
        self.frame
            .as_ref()
            .and_then(|frame| frame.hit_intent(logical_x, logical_y))
    }

    pub fn pointer_intent(
        &self,
        point: StageClientPoint,
        container_rect: StageClientRectOrigin,
    ) -> Option<PointerIntentResolution> {
        self.frame
            .as_ref()
            .map(|frame| frame.pointer_intent(point, container_rect))
    }

    pub fn pointer_event(
        &mut self,
        event: NativePointerEvent,
    ) -> Option<NativePointerEventResolution> {
        let mut resolution = self.resolve_pointer_event(event)?;
        resolution.visual_state_changed |= self.refresh_interaction();
        Some(resolution)
    }

    fn resolve_pointer_event(
        &mut self,
        event: NativePointerEvent,
    ) -> Option<NativePointerEventResolution> {
        let frame = self.frame.as_ref()?;
        // Interaction geometry is authoritative from the projected frame. A
        // pseudo-state may translate/resize paint, but must never move the hit
        // target underneath a stationary pointer (which causes hover flicker).
        let pointer = frame.pointer_intent(event.point, event.container_rect);
        // An open list takes the whole press, also when the press closes it.
        let covered = self.pointer_interaction.controls.open_select().is_some();
        let pointer = self
            .pointer_interaction
            .controls
            .resolve_pointer(&frame.graph, pointer);
        let mut resolution =
            resolve_pointer_event_with_interaction(&mut self.pointer_interaction, event, pointer);
        self.pointer_interaction
            .controls
            .apply_event(&frame.graph, &mut resolution);

        // Hit-test directly against interactive draw commands so TextField, Checkbox,
        // Radio, and node.events-only nodes participate in focus, press/click, hover,
        // and event dispatch even when they carry no activation `cmd.intent`.
        let hit_command = (!covered
            && resolution.pointer.point.inside_viewport
            && resolution.pointer.point.inside_stage)
            .then(|| {
                frame
                    .graph
                    .hit_test(resolution.pointer.point.x, resolution.pointer.point.y)
            })
            .flatten();

        let previous_hovered_id = self.hovered_interactive_commands.remove(&event.pointer_id);
        let next_hovered_id = match event.phase {
            NativePointerEventPhase::Cancel => None,
            _ => hit_command.map(|cmd| cmd.target_id().to_owned()),
        };
        if let Some(id) = &next_hovered_id {
            self.hovered_interactive_commands
                .insert(event.pointer_id, id.clone());
        }

        if covered {
            self.active_interactive_presses.remove(&event.pointer_id);
        } else if event.phase == NativePointerEventPhase::Press && is_primary_pointer_button(&event)
        {
            let pressed = resolution.pointer.intent.as_ref();
            let pressed = pressed
                .map(|hit| hit.command_id.as_str())
                .or_else(|| hit_command.map(|command| command.target_id()));
            resolution.visual_state_changed |= self.pointer_interaction.focus.press(pressed);
            if let Some(cmd) = hit_command {
                self.active_interactive_presses
                    .insert(event.pointer_id, cmd.target_id().to_owned());
            } else {
                self.active_interactive_presses.remove(&event.pointer_id);
            }
        } else if event.phase == NativePointerEventPhase::Cancel {
            self.active_interactive_presses.remove(&event.pointer_id);
        }

        // Dispatch Checkbox / Radio toggle intents on primary release when clicked.
        if event.phase == NativePointerEventPhase::Release {
            let pressed_id = self.active_interactive_presses.remove(&event.pointer_id);
            if is_primary_pointer_button(&event) {
                if let Some(cmd) = hit_command {
                    let clicked_same_cmd = pressed_id.as_deref() == Some(cmd.id.as_str());
                    let control = cmd.control.as_ref();
                    if let Some(control) = control.filter(|c| clicked_same_cmd && c.parts.is_none())
                    {
                        let controls = &mut self.pointer_interaction.controls;
                        if let Some(hit) = controls.toggle(&cmd.id, control) {
                            resolution.push_intent(hit);
                        }
                    }
                }
            }
        }

        let point = resolution.pointer.point;
        let mut emit = |cmd: &crate::render_graph::DrawCommand, base: &RendererIntent| {
            let mut intent = base.clone();
            // Handlers receive the node's own pixels, before any `rotate` or `scale`.
            let [scale_x, scale_y] = cmd.magnification;
            let local = cmd.local_point(point.x, point.y).map(|[x, y]| {
                [
                    ("x", (x - cmd.bounds.x) / scale_x),
                    ("y", (y - cmd.bounds.y) / scale_y),
                ]
            });
            for (axis, value) in local.into_iter().flatten() {
                if let Some(n) = serde_json::Number::from_f64(value) {
                    intent.metadata.insert(axis.to_owned(), Value::Number(n));
                }
            }
            resolution.push_intent(RendererIntentHit {
                command_id: cmd.id.clone(),
                intent,
            });
        };
        if previous_hovered_id != next_hovered_id {
            if let Some(old) = previous_hovered_id
                .as_ref()
                .and_then(|id| frame.graph.commands().iter().find(|cmd| cmd.id == *id))
            {
                if let Some(leave) = old
                    .node_events
                    .as_ref()
                    .and_then(|e| e.pointer_leave.as_ref())
                {
                    emit(old, leave);
                }
            }
            if let Some(cmd) = hit_command {
                if let Some(enter) = cmd
                    .node_events
                    .as_ref()
                    .and_then(|e| e.pointer_enter.as_ref())
                {
                    emit(cmd, enter);
                }
            }
        }
        if let Some(cmd) = hit_command {
            if let Some(events) = &cmd.node_events {
                let event_intent = match event.phase {
                    NativePointerEventPhase::Press => events.pointer_down.as_ref(),
                    NativePointerEventPhase::Release => events.pointer_up.as_ref(),
                    NativePointerEventPhase::Move => events.pointer_move.as_ref(),
                    NativePointerEventPhase::Cancel => None,
                };
                if let Some(intent) = event_intent {
                    emit(cmd, intent);
                }
            }
        }
        Some(resolution)
    }

    /// The focused text field and its text.
    fn focused_field(&self) -> Option<(&UiControlDrawParam, &str)> {
        let focused = self.pointer_interaction.focused_command_id()?;
        let mut commands = self.frame.as_ref()?.graph.commands().iter();
        let command = commands.find(|command| command.id == focused && command.interactive)?;
        let control = command.control.as_ref()?;
        match &control.control {
            Control::TextField { value, .. } => Some((control, value)),
            _ => None,
        }
    }

    pub fn focused_text_field(&self) -> bool {
        self.focused_field().is_some()
    }

    /// Type at the end of the focused text field.
    pub fn dispatch_text_input(&self, text: &str) -> Vec<RendererIntent> {
        let Some((field, value)) = self.focused_field() else {
            return Vec::new();
        };
        let end = value.chars().count();
        let edited = field.control.insert_text(value, end, end, text);
        let intent = edited.and_then(|(next, _)| field.control.text_field_intent(false, &next));
        intent
            .map(|intent| field.intent(intent))
            .into_iter()
            .collect()
    }

    /// Intents that input and new frames add on their own: focus and blur, and
    /// the values of sliders moved by a controller or let go. In order.
    pub fn take_pending_intents(&mut self) -> Vec<RendererIntentHit> {
        let mut intents = self.pointer_interaction.focus.take_intents();
        intents.extend(self.pointer_interaction.controls.take_pending());
        intents
    }

    /// Close the open list of a select. Returns whether there was one.
    pub fn close_select(&mut self) -> bool {
        self.pointer_interaction.controls.close_select()
    }

    /// Scroll the open list of a select by a distance in the window. Returns
    /// whether there is one.
    pub fn scroll_select(&mut self, client_delta_y: f64) -> bool {
        let scale = self.frame.as_ref().map_or(1.0, |f| f.graph.layout.scale);
        self.pointer_interaction
            .controls
            .scroll_select(client_delta_y / scale)
    }

    /// Give the open list of a select a key. It uses every key but Tab, which
    /// closes it. Returns `None` when no list used the key.
    pub fn dispatch_select_key(&mut self, key: &str) -> Option<Option<RendererIntentHit>> {
        let graph = &self.frame.as_ref()?.graph;
        // Named keys arrive under their physical name.
        let key = if key == "Space" { " " } else { key };
        self.pointer_interaction.controls.select_key(graph, key)
    }

    /// What a key sends: the innermost key binding around the focus first, then
    /// the focused text field.
    pub fn dispatch_key_event(&self, input: NativeKeyInput<'_>) -> Vec<RendererIntent> {
        let key = input.key;
        let binding = self.pointer_interaction.focus.key_intent(input);
        let edit = self.focused_field().and_then(|(field, value)| {
            let control = &field.control;
            let end = value.chars().count();
            let multiline = matches!(control, Control::TextField { multiline, .. } if *multiline);
            let edited = match key {
                "Enter" if !multiline => {
                    let submit = control.text_field_intent(true, value)?;
                    return Some(field.intent(submit));
                }
                "Enter" => control.insert_text(value, end, end, "\n")?.0,
                "Backspace" => control.delete_text(value, end.saturating_sub(1), end)?.0,
                "ArrowUp" | "ArrowDown" => control.step_number(value, key == "ArrowUp")?,
                _ => return None,
            };
            let change = control.text_field_intent(false, &edited)?;
            Some(field.intent(change))
        });
        binding
            .map(|hit| hit.intent)
            .into_iter()
            .chain(edit)
            .collect()
    }

    pub fn cancel_pointer_interaction(&mut self, pointer_id: u64) -> bool {
        let removed_interactive = self
            .active_interactive_presses
            .remove(&pointer_id)
            .is_some();
        self.hovered_interactive_commands.remove(&pointer_id);
        let cancelled = self.pointer_interaction.cancel_pointer(pointer_id);
        self.refresh_interaction() || cancelled || removed_interactive
    }
}
