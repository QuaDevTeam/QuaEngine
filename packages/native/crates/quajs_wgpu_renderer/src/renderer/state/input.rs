use crate::input::{
    resolve_pointer_event_with_interaction, NativePointerButton, NativePointerEvent,
    NativePointerEventPhase, NativePointerEventResolution, PointerIntentResolution,
    RendererIntentHit,
};
use crate::render_graph::{RendererIntent, UiToggleKind};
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
        let hit_command = (resolution.pointer.point.inside_viewport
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
            _ => hit_command.map(|cmd| cmd.id.clone()),
        };
        if let Some(id) = &next_hovered_id {
            self.hovered_interactive_commands
                .insert(event.pointer_id, id.clone());
        }

        if event.phase == NativePointerEventPhase::Press && is_primary_pointer_button(&event) {
            if let Some(cmd) = hit_command {
                if cmd.text_field.is_some()
                    || cmd.toggle.is_some()
                    || cmd
                        .node_events
                        .as_ref()
                        .is_some_and(|ev| ev.key_down.is_some())
                {
                    if self.pointer_interaction.focused_command_id() != Some(cmd.id.as_str()) {
                        self.pointer_interaction
                            .focus_command(&cmd.id, cmd.text_field.is_some());
                        resolution.visual_state_changed = true;
                    }
                }
                self.active_interactive_presses
                    .insert(event.pointer_id, cmd.id.clone());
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
                    if clicked_same_cmd {
                        if let Some(toggle) = &cmd.toggle {
                            let next_checked = match toggle.kind {
                                UiToggleKind::Checkbox => Some(!toggle.checked),
                                UiToggleKind::Radio => (!toggle.checked).then_some(true),
                            };
                            if let (Some(checked), Some(change)) =
                                (next_checked, toggle.change.as_ref())
                            {
                                let mut intent = change.clone();
                                intent
                                    .metadata
                                    .insert("checked".to_string(), Value::Bool(checked));
                                resolution.push_intent(RendererIntentHit {
                                    command_id: cmd.id.clone(),
                                    intent,
                                });
                            }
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

    pub fn focused_text_field(&self) -> bool {
        self.frame.as_ref().is_some_and(|frame| {
            frame.graph.commands().iter().any(|cmd| {
                cmd.interactive
                    && cmd.text_field.is_some()
                    && Some(cmd.id.as_str()) == self.pointer_interaction.focused_command_id()
            })
        })
    }

    pub fn dispatch_text_input(&self, text: &str) -> Vec<RendererIntent> {
        let Some(frame) = self.frame.as_ref() else {
            return Vec::new();
        };
        let Some(focused_id) = self.pointer_interaction.focused_command_id() else {
            return Vec::new();
        };
        let Some(cmd) = frame.graph.commands().iter().find(|c| c.id == focused_id) else {
            return Vec::new();
        };
        let Some(tf) = &cmd.text_field else {
            return Vec::new();
        };
        let Some(change) = &tf.change else {
            return Vec::new();
        };
        let mut combined = format!("{}{}", tf.value, text);
        if let Some(max_len) = tf.max_length {
            combined = combined.chars().take(max_len as usize).collect();
        }
        let mut intent = change.clone();
        intent
            .metadata
            .insert("value".to_string(), Value::String(combined));
        vec![intent]
    }

    pub fn dispatch_key_event(&self, key: &str, code: &str) -> Vec<RendererIntent> {
        let Some(frame) = self.frame.as_ref() else {
            return Vec::new();
        };
        let Some(focused_id) = self.pointer_interaction.focused_command_id() else {
            return Vec::new();
        };
        let Some(cmd) = frame.graph.commands().iter().find(|c| c.id == focused_id) else {
            return Vec::new();
        };
        let mut intents = Vec::new();
        if let Some(key_down) = cmd
            .node_events
            .as_ref()
            .and_then(|events| events.key_down.as_ref())
        {
            let mut intent = key_down.clone();
            intent
                .metadata
                .insert("key".to_string(), Value::String(key.to_string()));
            intent
                .metadata
                .insert("code".to_string(), Value::String(code.to_string()));
            intents.push(intent);
        }
        if let Some(tf) = &cmd.text_field {
            if key == "Enter" && !tf.multiline {
                if let Some(submit) = &tf.submit {
                    let mut intent = submit.clone();
                    intent
                        .metadata
                        .insert("value".to_string(), Value::String(tf.value.clone()));
                    intents.push(intent);
                }
            } else if key == "Backspace" {
                if let Some(change) = &tf.change {
                    let mut chars: Vec<char> = tf.value.chars().collect();
                    chars.pop();
                    let next_value: String = chars.into_iter().collect();
                    let mut intent = change.clone();
                    intent
                        .metadata
                        .insert("value".to_string(), Value::String(next_value));
                    intents.push(intent);
                }
            } else if key == "Enter" && tf.multiline {
                if let Some(change) = &tf.change {
                    let mut next_value = format!("{}\n", tf.value);
                    if let Some(max_len) = tf.max_length {
                        next_value = next_value.chars().take(max_len as usize).collect();
                    }
                    let mut intent = change.clone();
                    intent
                        .metadata
                        .insert("value".to_string(), Value::String(next_value));
                    intents.push(intent);
                }
            }
        }
        intents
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
