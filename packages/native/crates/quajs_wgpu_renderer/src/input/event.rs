use std::collections::BTreeMap;

use crate::projection::ui::UiProjection;
use crate::render_graph::RenderGraph;
use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};

use super::control::NativeUiControlInteractionState;
use super::focus::NativeFocusState;
use super::{PointerIntentResolution, RendererIntentHit};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NativePointerEventPhase {
    Press,
    Release,
    Move,
    Cancel,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NativePointerButton {
    Primary,
    Secondary,
    Auxiliary,
    Other(u16),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NativePointerEvent {
    pub phase: NativePointerEventPhase,
    pub pointer_id: u64,
    pub point: StageClientPoint,
    pub container_rect: StageClientRectOrigin,
    pub button: Option<NativePointerButton>,
}

impl NativePointerEvent {
    pub fn new(
        phase: NativePointerEventPhase,
        point: StageClientPoint,
        container_rect: StageClientRectOrigin,
    ) -> Self {
        Self {
            phase,
            pointer_id: 0,
            point,
            container_rect,
            button: None,
        }
    }

    pub fn with_pointer_id(mut self, pointer_id: u64) -> Self {
        self.pointer_id = pointer_id;
        self
    }

    pub fn with_button(mut self, button: NativePointerButton) -> Self {
        self.button = Some(button);
        self
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct NativePointerEventResolution {
    pub event: NativePointerEvent,
    pub pointer: PointerIntentResolution,
    pub intent_to_dispatch: Option<RendererIntentHit>,
    pub additional_intents: Vec<RendererIntentHit>,
    pub visual_state_changed: bool,
}

impl NativePointerEventResolution {
    pub(crate) fn push_intent(&mut self, hit: RendererIntentHit) {
        if self.intent_to_dispatch.is_none() {
            self.intent_to_dispatch = Some(hit);
        } else {
            self.additional_intents.push(hit);
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct NativePointerInteractionState {
    active_presses: BTreeMap<u64, NativePointerPress>,
    hovered_command_id: Option<String>,
    pub(crate) focus: NativeFocusState,
    pub(crate) controls: NativeUiControlInteractionState,
}

impl NativePointerInteractionState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn active_press(&self, pointer_id: u64) -> Option<&NativePointerPress> {
        self.active_presses.get(&pointer_id)
    }

    pub fn is_dragging_range(&self, pointer_id: u64) -> bool {
        self.controls.is_dragging_range(pointer_id)
    }

    pub fn active_press_count(&self) -> usize {
        self.active_presses.len()
    }

    pub fn hovered_command_id(&self) -> Option<&str> {
        self.hovered_command_id.as_deref()
    }

    /// Focus a command from a key or a controller.
    pub(crate) fn navigate_to(&mut self, id: &str) {
        self.hovered_command_id = None;
        self.focus.navigate(id);
    }

    pub fn focused_command_id(&self) -> Option<&str> {
        self.focus.current()
    }

    pub fn is_pressed(&self, command_id: &str) -> bool {
        self.active_presses
            .values()
            .any(|press| press.command_id == command_id)
    }

    pub fn has_visual_feedback(&self) -> bool {
        self.hovered_command_id.is_some()
            || self.focus.ring().is_some()
            || !self.active_presses.is_empty()
            || self.controls.has_feedback()
    }

    pub fn cancel_pointer(&mut self, pointer_id: u64) -> bool {
        let press_changed = self.active_presses.remove(&pointer_id).is_some();
        let hover_changed = self.hovered_command_id.take().is_some();
        let control_changed = self.controls.cancel_pointer(pointer_id);
        press_changed || hover_changed || control_changed
    }

    /// Reconcile interaction state against a new frame. Focus follows the UI's
    /// nodes, and controls follow the commands drawn for them.
    pub fn reconcile(&mut self, ui: Option<&UiProjection>, graph: &RenderGraph) {
        self.focus.commit(ui, graph);
        self.controls.reconcile(graph);
    }

    pub fn clear(&mut self) {
        self.active_presses.clear();
        self.hovered_command_id = None;
        self.focus.clear();
        self.controls.clear();
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativePointerPress {
    pub pointer_id: u64,
    pub command_id: String,
}

pub fn resolve_pointer_event(
    event: NativePointerEvent,
    pointer: PointerIntentResolution,
) -> NativePointerEventResolution {
    resolve_pointer_event_with_interaction(
        &mut NativePointerInteractionState::new(),
        event,
        pointer,
    )
}

pub fn resolve_pointer_event_with_interaction(
    interaction: &mut NativePointerInteractionState,
    event: NativePointerEvent,
    pointer: PointerIntentResolution,
) -> NativePointerEventResolution {
    let previous_hover = interaction.hovered_command_id.clone();
    let previous_pressed = interaction.active_presses.clone();

    interaction.hovered_command_id = match event.phase {
        NativePointerEventPhase::Cancel => None,
        _ => pointer.intent.as_ref().map(|hit| hit.command_id.clone()),
    };

    let intent_to_dispatch = match event.phase {
        NativePointerEventPhase::Press => {
            remember_pressed_intent(
                interaction,
                event.pointer_id,
                &event,
                pointer.intent.as_ref(),
            );
            None
        }
        NativePointerEventPhase::Release => {
            let pressed = interaction.active_presses.remove(&event.pointer_id);
            should_dispatch_pointer_intent(&event, pressed.as_ref(), pointer.intent.as_ref())
                .then(|| pointer.intent.clone())
                .flatten()
        }
        NativePointerEventPhase::Cancel => {
            interaction.active_presses.remove(&event.pointer_id);
            None
        }
        NativePointerEventPhase::Move => None,
    };

    let visual_state_changed = previous_hover != interaction.hovered_command_id
        || previous_pressed != interaction.active_presses;
    NativePointerEventResolution {
        event,
        pointer,
        intent_to_dispatch,
        additional_intents: Vec::new(),
        visual_state_changed,
    }
}

fn remember_pressed_intent(
    interaction: &mut NativePointerInteractionState,
    pointer_id: u64,
    event: &NativePointerEvent,
    hit: Option<&RendererIntentHit>,
) {
    if !is_primary_button(event) {
        interaction.active_presses.remove(&pointer_id);
        return;
    }

    match hit {
        Some(hit) => {
            interaction.active_presses.insert(
                pointer_id,
                NativePointerPress {
                    pointer_id,
                    command_id: hit.command_id.clone(),
                },
            );
        }
        None => {
            interaction.active_presses.remove(&pointer_id);
        }
    }
}

fn should_dispatch_pointer_intent(
    event: &NativePointerEvent,
    pressed: Option<&NativePointerPress>,
    hit: Option<&RendererIntentHit>,
) -> bool {
    if event.phase != NativePointerEventPhase::Release || !is_primary_button(event) {
        return false;
    }

    match (pressed, hit) {
        (Some(pressed), Some(hit)) => pressed.command_id == hit.command_id,
        _ => false,
    }
}

fn is_primary_button(event: &NativePointerEvent) -> bool {
    matches!(event.button, None | Some(NativePointerButton::Primary))
}
