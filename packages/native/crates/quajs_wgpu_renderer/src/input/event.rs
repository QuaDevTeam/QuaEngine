use std::collections::BTreeMap;

use crate::projection::ui::UiProjection;
use crate::render_graph::{DrawCommand, RenderGraph};
use crate::stage_layout::{StageClientPoint, StageClientRectOrigin};

use super::control::NativeUiControlInteractionState;
use super::focus::NativeFocusState;
use super::nodes::NativeNodePointer;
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
    /// Numbered as in a DOM `PointerEvent`: 3 is back and 4 is forward.
    Other(u16),
}

impl NativePointerButton {
    /// The `button` of a DOM `PointerEvent`.
    pub fn number(self) -> u16 {
        match self {
            Self::Primary => 0,
            Self::Auxiliary => 1,
            Self::Secondary => 2,
            Self::Other(number) => number,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NativePointerEvent {
    pub phase: NativePointerEventPhase,
    pub pointer_id: u64,
    pub point: StageClientPoint,
    pub container_rect: StageClientRectOrigin,
    pub button: Option<NativePointerButton>,
    /// A finger, which is less steady and can rest to open a context menu.
    pub touch: bool,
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
            touch: false,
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

    pub fn with_touch(mut self) -> Self {
        self.touch = true;
        self
    }

    pub(crate) fn is_primary(&self) -> bool {
        matches!(self.button, None | Some(NativePointerButton::Primary))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct NativePointerEventResolution {
    pub event: NativePointerEvent,
    pub pointer: PointerIntentResolution,
    pub intent_to_dispatch: Option<RendererIntentHit>,
    pub additional_intents: Vec<RendererIntentHit>,
    pub visual_state_changed: bool,
    /// The UI used the event, so a press here does not advance the story.
    pub used_by_ui: bool,
}

impl NativePointerEventResolution {
    pub(crate) fn push_intent(&mut self, hit: RendererIntentHit) {
        if self.intent_to_dispatch.is_none() {
            self.intent_to_dispatch = Some(hit);
        } else {
            self.additional_intents.push(hit);
        }
    }

    pub(crate) fn take_intents(&mut self) -> Vec<RendererIntentHit> {
        let mut intents = std::mem::take(&mut self.additional_intents);
        intents.splice(0..0, self.intent_to_dispatch.take());
        intents
    }
}

#[derive(Clone, Debug, Default)]
pub struct NativePointerInteractionState {
    active_presses: BTreeMap<u64, NativePointerPress>,
    hovered_command_id: Option<String>,
    pub(crate) focus: NativeFocusState,
    pub(crate) controls: NativeUiControlInteractionState,
    pub(crate) nodes: NativeNodePointer,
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

    /// Whether a pointer has to be followed outside the window: it drags
    /// something or could start to.
    pub fn holds_pointer(&self, pointer_id: u64) -> bool {
        self.is_dragging_range(pointer_id)
            || self.nodes.captures(pointer_id, 1.0, 0.0)
            || self.nodes.captures(pointer_id, 0.0, 1.0)
    }

    /// Whether a finger moving this way drags something instead of scrolling.
    pub fn captures(&self, pointer_id: u64, delta_x: f64, delta_y: f64) -> bool {
        self.is_dragging_range(pointer_id) || self.nodes.captures(pointer_id, delta_x, delta_y)
    }

    /// Whether the press of a pointer became a drag or a context menu, or was
    /// cancelled, so that it is no click any more.
    pub fn is_claimed(&self, pointer_id: u64) -> bool {
        self.nodes.claimed(pointer_id)
    }

    /// Forget the press of a pointer, so that its release is no click.
    pub(crate) fn drop_press(&mut self, pointer_id: u64) {
        self.active_presses.remove(&pointer_id);
    }

    pub(crate) fn hover(&mut self, command: Option<&DrawCommand>) {
        self.hovered_command_id = command.map(|command| command.target_id().to_owned());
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
        self.nodes.commit(ui);
        self.controls.reconcile(graph);
    }

    pub fn clear(&mut self) {
        self.active_presses.clear();
        self.hovered_command_id = None;
        self.focus.clear();
        self.nodes.clear();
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
        used_by_ui: false,
        visual_state_changed,
    }
}

fn remember_pressed_intent(
    interaction: &mut NativePointerInteractionState,
    pointer_id: u64,
    event: &NativePointerEvent,
    hit: Option<&RendererIntentHit>,
) {
    if !event.is_primary() {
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
    if event.phase != NativePointerEventPhase::Release || !event.is_primary() {
        return false;
    }

    match (pressed, hit) {
        (Some(pressed), Some(hit)) => pressed.command_id == hit.command_id,
        _ => false,
    }
}
