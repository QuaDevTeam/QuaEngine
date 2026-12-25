use crate::input::nodes::NodePointerInput;
use crate::input::{
    renderer_intent_from_command, resolve_pointer_event_with_interaction, KeyModifiers,
    NativeKeyInput, NativePointerButton, NativePointerEvent, NativePointerEventPhase,
    NativePointerEventResolution, PointerIntentResolution, RendererIntentHit,
};
use crate::projection::ui::UiSurfaceControlProjection as Control;
use crate::render_graph::{RendererIntent, UiControlDrawParam};
use crate::stage_layout::{client_point_to_stage_logical, StageClientPoint, StageClientRectOrigin};
use quaui::pointer::WheelInput;
use quaui::{UiSurfaceCursor, UiSurfaceEvent};
use std::collections::BTreeMap;
use std::time::Duration;

use super::NativeRendererState;

/// What a turn of the wheel does.
#[derive(Clone, Debug, PartialEq)]
pub enum NativeWheelResolution {
    /// Nothing in the UI uses it.
    Unused,
    /// The UI used it, and may send something.
    Used(Vec<RendererIntentHit>),
    /// The host moves this viewport, named by its command, by a distance in
    /// logical pixels.
    Scroll(String, [f64; 2]),
}

fn set_or_remove(map: &mut BTreeMap<u64, String>, pointer_id: u64, id: Option<&str>) {
    match id {
        Some(id) => map.insert(pointer_id, id.to_owned()),
        None => map.remove(&pointer_id),
    };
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
        use NativePointerEventPhase::{Cancel, Move, Press, Release};
        // Interaction geometry is authoritative from the projected frame. A
        // pseudo-state may translate/resize paint, but must never move the hit
        // target underneath a stationary pointer (which causes hover flicker).
        let graph = &self.frame.as_ref()?.graph;
        let interaction = &mut self.pointer_interaction;
        let point = client_point_to_stage_logical(&graph.layout, event.point, event.container_rect);
        let pointer_id = event.pointer_id;
        let input = NodePointerInput {
            pointer_id,
            x: point.x,
            y: point.y,
            button: event.button.map_or(0, NativePointerButton::number),
            touch: event.touch,
            time: self.clock.now(),
        };
        let hit_test = || {
            let command = (point.inside_viewport && point.inside_stage)
                .then(|| graph.hit_test(point.x, point.y))??;
            Some(command.target_id().to_owned())
        };

        // An open list takes the whole press, also when the press closes it.
        let covered = interaction.controls.open_select().is_some();
        // A release can be the first to report how far the pointer went.
        let mut gestures = Vec::new();
        if event.phase == Release && event.is_primary() && !covered {
            gestures = interaction.nodes.move_to(graph, input);
            if interaction.nodes.claimed(pointer_id) {
                interaction.drop_press(pointer_id);
                self.active_interactive_presses.remove(&pointer_id);
            }
        }
        // What the pointer drags gets all of its events, wherever it is.
        let held = interaction
            .nodes
            .dragging(pointer_id)
            .or_else(|| interaction.controls.dragged_range(pointer_id))
            .map(str::to_owned);
        let hit = if covered || event.phase == Cancel {
            None
        } else {
            held.clone().or_else(hit_test)
        };

        let target = hit
            .as_deref()
            .and_then(|id| interaction.nodes.click_target(graph, id));
        let intent = target.and_then(|command| {
            Some(RendererIntentHit {
                command_id: command.target_id().to_owned(),
                intent: renderer_intent_from_command(command)?,
            })
        });
        let pointer = interaction
            .controls
            .resolve_pointer(graph, PointerIntentResolution { point, intent });
        let mut resolution = resolve_pointer_event_with_interaction(interaction, event, pointer);
        interaction.controls.apply_event(graph, &mut resolution);
        resolution.used_by_ui = resolution.pointer.intent.is_some()
            || hit
                .as_deref()
                .is_some_and(|id| interaction.nodes.takes_press(id));

        // As in browsers, a node hears of the pointer before the click, and of
        // a double-click, a menu or a drag after it.
        let mut sent = Vec::new();
        if held.is_none() || event.phase == Cancel {
            sent = interaction.nodes.point_at(graph, hit.as_deref(), input);
            let look = hit
                .as_deref()
                .and_then(|id| interaction.nodes.look_target(id));
            set_or_remove(&mut self.hovered_interactive_commands, pointer_id, look);
        }
        let plain = match event.phase {
            Press => Some(UiSurfaceEvent::PointerDown),
            Release => Some(UiSurfaceEvent::PointerUp),
            Move => Some(UiSurfaceEvent::PointerMove),
            Cancel => None,
        };
        if let (Some(id), Some(plain)) = (hit.as_deref(), plain) {
            sent.extend(interaction.nodes.innermost(graph, id, plain, input));
        }

        let mut clicks = resolution.take_intents();
        if event.is_primary() {
            if event.phase == Press && !covered {
                let look = hit
                    .as_deref()
                    .and_then(|id| interaction.nodes.look_target(id));
                set_or_remove(&mut self.active_interactive_presses, pointer_id, look);
            } else if event.phase != Move {
                let pressed = self.active_interactive_presses.remove(&pointer_id);
                // Checkboxes and radios have no activation intent of their own.
                let toggled = target
                    .filter(|command| pressed.as_deref() == Some(command.target_id()))
                    .and_then(|command| Some((command, command.control.as_ref()?)))
                    .filter(|(_, control)| event.phase == Release && control.parts.is_none());
                if let Some((command, control)) = toggled {
                    clicks.extend(interaction.controls.toggle(&command.id, control));
                }
            }
        }
        if event.phase == Press && !covered {
            resolution.visual_state_changed |= interaction.focus.press(hit.as_deref());
        }

        gestures.extend(match event.phase {
            _ if covered => Vec::new(),
            Press => interaction.nodes.press(graph, input),
            Move => interaction.nodes.move_to(graph, input),
            Release => interaction.nodes.release(graph, input),
            Cancel => {
                interaction.nodes.cancel(Some(graph), pointer_id);
                interaction.nodes.take_pending()
            }
        });
        sent.extend(clicks);
        sent.extend(gestures);
        resolution.used_by_ui |= interaction.nodes.claimed(pointer_id);

        // The dragged node stays the hovered and pressed one until it is let go.
        let dragged = interaction.nodes.dragging(pointer_id).map(str::to_owned);
        let next = match (&held, &dragged) {
            (None, Some(dragged)) => {
                interaction.drop_press(pointer_id);
                self.active_interactive_presses
                    .insert(pointer_id, dragged.clone());
                let hit = hit.filter(|id| interaction.nodes.is_within(id, dragged));
                Some(hit.or_else(|| Some(dragged.clone())))
            }
            (Some(_), None) if event.phase == Release => Some(hit_test()),
            _ => None,
        };
        if let Some(next) = next {
            let next = next.as_deref();
            sent.extend(interaction.nodes.point_at(graph, next, input));
            let look = dragged
                .as_deref()
                .or_else(|| next.and_then(|id| interaction.nodes.look_target(id)));
            set_or_remove(&mut self.hovered_interactive_commands, pointer_id, look);
            let target = look.and_then(|id| interaction.nodes.click_target(graph, id));
            interaction
                .hover(target.filter(|command| renderer_intent_from_command(command).is_some()));
        }
        for hit in sent {
            resolution.push_intent(hit);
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
        intents.extend(self.pointer_interaction.nodes.take_pending());
        intents
    }

    /// Turn the wheel by a distance in the window, to the right and down.
    pub fn wheel(
        &mut self,
        point: StageClientPoint,
        [client_x, client_y]: [f64; 2],
        modifiers: KeyModifiers,
    ) -> NativeWheelResolution {
        if self.scroll_select(client_y) {
            return NativeWheelResolution::Used(Vec::new());
        }
        let Some(graph) = self.frame.as_ref().map(|frame| &frame.graph) else {
            return NativeWheelResolution::Unused;
        };
        let at = client_point_to_stage_logical(&graph.layout, point, Default::default());
        if !at.inside_stage || !at.inside_viewport {
            return NativeWheelResolution::Unused;
        }
        let scale = graph.layout.scale;
        let [mut delta_x, mut delta_y] = [client_x / scale, client_y / scale];
        // As in browsers, Shift turns a wheel sideways.
        if modifiers.shift && delta_x == 0.0 {
            (delta_x, delta_y) = (delta_y, 0.0);
        }
        let input = WheelInput {
            x: at.x,
            y: at.y,
            delta_x,
            delta_y,
            modifiers,
        };
        match self.pointer_interaction.nodes.wheel(graph, input) {
            (Some(viewport), _) => NativeWheelResolution::Scroll(viewport, [delta_x, delta_y]),
            (None, intents) if intents.is_empty() => NativeWheelResolution::Unused,
            (None, intents) => NativeWheelResolution::Used(intents),
        }
    }

    /// Give a drag, a context menu or a resized node a key. `None` when none of
    /// them uses it.
    pub fn dispatch_pointer_key(
        &mut self,
        input: NativeKeyInput<'_>,
    ) -> Option<Vec<RendererIntentHit>> {
        let graph = &self.frame.as_ref()?.graph;
        let interaction = &mut self.pointer_interaction;
        let focused = interaction.focus.current().map(str::to_owned);
        let sent = interaction
            .nodes
            .key(graph, focused.as_deref(), input.key, input.modifiers)?;
        self.release_claimed();
        Some(sent)
    }

    /// How long until [`tick_pointer`](Self::tick_pointer) has to be called for
    /// a resting finger to open a context menu.
    pub fn pointer_deadline(&self) -> Option<Duration> {
        let deadline = self.pointer_interaction.nodes.deadline()?;
        let left = (deadline - self.clock.now()).max(0.0);
        Some(Duration::from_secs_f64(left / 1000.0))
    }

    /// Open the context menu of a finger that rested long enough. Returns
    /// whether it did, and leaves what that sends to
    /// [`take_pending_intents`](Self::take_pending_intents).
    pub fn tick_pointer(&mut self) -> bool {
        let Some(frame) = &self.frame else {
            return false;
        };
        if self.pointer_deadline() != Some(Duration::ZERO) {
            return false;
        }
        let now = self.clock.now();
        self.pointer_interaction.nodes.tick(&frame.graph, now);
        self.release_claimed();
        true
    }

    /// Pointers that opened a menu or stopped dragging press nothing any more.
    fn release_claimed(&mut self) {
        let nodes = &self.pointer_interaction.nodes;
        let mut dropped = Vec::new();
        self.active_interactive_presses.retain(|pointer_id, _| {
            let keep = !nodes.claimed(*pointer_id) || nodes.dragging(*pointer_id).is_some();
            if !keep {
                dropped.push(*pointer_id);
            }
            keep
        });
        for pointer_id in dropped {
            self.pointer_interaction.drop_press(pointer_id);
        }
        self.refresh_interaction();
    }

    /// The CSS cursor at a point in the window.
    pub fn cursor(&self, point: StageClientPoint) -> UiSurfaceCursor {
        let Some(graph) = self.frame.as_ref().map(|frame| &frame.graph) else {
            return UiSurfaceCursor::Default;
        };
        let at = client_point_to_stage_logical(&graph.layout, point, Default::default());
        self.pointer_interaction.nodes.cursor(graph, at.x, at.y)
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
        let graph = self.frame.as_ref().map(|frame| &frame.graph);
        self.pointer_interaction.nodes.cancel(graph, pointer_id);
        let cancelled = self.pointer_interaction.cancel_pointer(pointer_id);
        self.refresh_interaction() || cancelled || removed_interactive
    }
}

#[cfg(test)]
mod tests;
