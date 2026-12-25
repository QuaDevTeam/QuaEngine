//! What input does to sliders, selects and switches. [`quaui::controls`] holds
//! the rules; this keeps drags, the open list, and the values shown until the
//! engine projects them.
use std::collections::BTreeMap;

use quaui::controls::{RangeDrag, SelectKey, SelectPopup, SelectPopupLayout};

use crate::projection::ui::{UiSurfaceControlProjection as Control, UiSurfaceNodeRect as Rect};
use crate::render_graph::{DrawCommand, RenderGraph, UiControlDrawParam};

use super::{
    NativePointerButton, NativePointerEventPhase, NativePointerEventResolution,
    PointerIntentResolution, RendererIntentHit,
};

const SELECT_OPTION_HEIGHT: f64 = 42.0;
/// How far a wheel or finger moves the open list's highlight by one option.
const SELECT_SCROLL_STEP: f64 = 40.0;

#[derive(Clone, Debug, PartialEq)]
struct Drag {
    command_id: String,
    control: UiControlDrawParam,
    range: RangeDrag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct NativeUiControlInteractionState {
    drags: BTreeMap<u64, Drag>,
    /// Positions the user chose that the engine has yet to project.
    local: BTreeMap<String, f64>,
    projected: BTreeMap<String, f64>,
    /// Its id is the command of the open select.
    popup: SelectPopup,
    popup_scroll: f64,
    /// What a cancelled drag or a controller sends, in order.
    pending: Vec<RendererIntentHit>,
}

/// The value of a slider, or the option index of a select or switch.
fn position(control: &Control) -> Option<f64> {
    match control {
        Control::Range { .. } => control.range_position(),
        Control::Select { selected_index, .. } | Control::Switch { selected_index, .. } => {
            Some(*selected_index as f64)
        }
        _ => None,
    }
}

fn hit(
    command_id: &str,
    control: &UiControlDrawParam,
    intent: quaui::UiIntentProjection,
) -> RendererIntentHit {
    RendererIntentHit {
        command_id: command_id.to_owned(),
        intent: control.intent(intent),
    }
}

impl NativeUiControlInteractionState {
    pub(crate) fn clear(&mut self) {
        *self = Self::default();
    }

    /// Stop a drag where it is. Its last value goes to
    /// [`take_pending`](Self::take_pending).
    pub(crate) fn cancel_pointer(&mut self, pointer_id: u64) -> bool {
        let Some(drag) = self.drags.remove(&pointer_id) else {
            return false;
        };
        let end = drag.range.end(&drag.control.control);
        self.pending
            .extend(end.map(|intent| hit(&drag.command_id, &drag.control, intent)));
        true
    }

    pub(crate) fn take_pending(&mut self) -> Vec<RendererIntentHit> {
        std::mem::take(&mut self.pending)
    }

    pub(crate) fn is_dragging_range(&self, pointer_id: u64) -> bool {
        self.dragged_range(pointer_id).is_some()
    }

    /// The slider a pointer drags.
    pub(crate) fn dragged_range(&self, pointer_id: u64) -> Option<&str> {
        let drag = self.drags.get(&pointer_id)?;
        Some(&drag.command_id)
    }

    pub(crate) fn has_feedback(&self) -> bool {
        !self.drags.is_empty() || !self.local.is_empty() || self.popup.id().is_some()
    }

    pub(crate) fn open_select(&self) -> Option<&str> {
        self.popup.id()
    }

    pub(crate) fn close_select(&mut self) -> bool {
        let open = self.popup.id().is_some();
        self.popup.close();
        open
    }

    /// The option of the open select that Enter would choose.
    pub(crate) fn highlighted_option(&self) -> usize {
        self.popup.highlighted()
    }

    /// The control as the user left it.
    pub(crate) fn shown(&self, command_id: &str, control: &UiControlDrawParam) -> Control {
        let mut shown = control.control.clone();
        let Some(local) = self.local.get(command_id).copied() else {
            return shown;
        };
        let last = shown.options().len().saturating_sub(1);
        match &mut shown {
            Control::Range {
                scale: Some(scale), ..
            } => scale.value = local,
            Control::Range { selected_index, .. }
            | Control::Select { selected_index, .. }
            | Control::Switch { selected_index, .. } => {
                *selected_index = (local as usize).min(last);
            }
            _ => {}
        }
        shown
    }

    /// Activate a checkbox, radio or switch.
    pub(crate) fn toggle(
        &mut self,
        command_id: &str,
        control: &UiControlDrawParam,
    ) -> Option<RendererIntentHit> {
        let shown = self.shown(command_id, control);
        let intent = shown.toggle_intent()?;
        if let Control::Switch { selected_index, .. } = shown {
            let other = if selected_index == 1 { 0.0 } else { 1.0 };
            self.local.insert(command_id.to_owned(), other);
        }
        Some(hit(command_id, control, intent))
    }

    /// Move a slider or select one step from a controller. Returns whether
    /// `control` is one; what it sends goes to [`take_pending`](Self::take_pending).
    pub(crate) fn step(
        &mut self,
        command_id: &str,
        control: &UiControlDrawParam,
        backwards: bool,
    ) -> bool {
        let shown = self.shown(command_id, control);
        let (next, intents) = match &shown {
            Control::Range { .. } => {
                let key = if backwards { "ArrowLeft" } else { "ArrowRight" };
                let intents = shown.range_key_intents(key).unwrap_or_default();
                (shown.range_key(key), intents)
            }
            Control::Select {
                options,
                selected_index,
                ..
            } => {
                let next = if backwards {
                    selected_index.checked_sub(1)
                } else {
                    Some(selected_index + 1)
                };
                let option = next.and_then(|next| options.get(next));
                let intents = option.map(|option| option.intent.clone());
                (
                    next.filter(|_| option.is_some()).map(|next| next as f64),
                    intents.into_iter().collect(),
                )
            }
            _ => return false,
        };
        if let Some(next) = next.filter(|next| Some(*next) != position(&shown)) {
            self.local.insert(command_id.to_owned(), next);
        }
        let intents = intents.into_iter();
        self.pending
            .extend(intents.map(|intent| hit(command_id, control, intent)));
        true
    }

    /// Open a select's list, or close it when it is open already.
    pub(crate) fn toggle_select(
        &mut self,
        graph: &RenderGraph,
        command_id: &str,
        control: &UiControlDrawParam,
    ) {
        let shown = self.shown(command_id, control);
        self.popup.toggle(command_id, Some(&shown));
        self.popup_scroll = 0.0;
        self.place_popup(graph);
    }

    /// Give an open list a key. Returns what it sends, or `None` when no list
    /// used the key.
    pub(crate) fn select_key(
        &mut self,
        graph: &RenderGraph,
        key: &str,
    ) -> Option<Option<RendererIntentHit>> {
        let command_id = self.popup.id()?.to_owned();
        let index = self.popup.highlighted();
        let SelectKey::Handled(intent) = self.popup.key(key)? else {
            return None;
        };
        Some(intent.and_then(|intent| self.chosen(graph, &command_id, index, intent)))
    }

    /// Scroll an open list. Returns whether there is one.
    pub(crate) fn scroll_select(&mut self, delta: f64) -> bool {
        if self.popup.id().is_none() {
            return false;
        }
        self.popup_scroll += delta;
        let steps = (self.popup_scroll / SELECT_SCROLL_STEP).trunc();
        self.popup_scroll -= steps * SELECT_SCROLL_STEP;
        let index = self.popup.highlighted() as f64 + steps;
        self.popup.highlight(index.max(0.0) as usize);
        true
    }

    fn chosen(
        &mut self,
        graph: &RenderGraph,
        command_id: &str,
        index: usize,
        intent: quaui::UiIntentProjection,
    ) -> Option<RendererIntentHit> {
        let control = control_command(graph, command_id)?.control.as_ref()?;
        self.local.insert(command_id.to_owned(), index as f64);
        Some(hit(command_id, control, intent))
    }

    /// Where the open list goes, in the space of its select.
    pub(crate) fn popup_layout(&self, graph: &RenderGraph) -> Option<SelectPopupLayout> {
        self.popup.clone().place(graph)
    }

    /// Fit the list to the stage, which decides how many options it shows.
    fn place_popup(&mut self, graph: &RenderGraph) {
        self.popup.place(graph);
    }

    pub(crate) fn reconcile(&mut self, graph: &RenderGraph) {
        let controls: BTreeMap<&str, &UiControlDrawParam> = graph
            .commands()
            .iter()
            .filter_map(|command| Some((command.id.as_str(), command.control.as_ref()?)))
            .collect();
        let projected: BTreeMap<String, f64> = controls
            .iter()
            .filter_map(|(id, control)| Some(((*id).to_owned(), position(&control.control)?)))
            .collect();

        self.drags
            .retain(|_, drag| match controls.get(drag.command_id.as_str()) {
                Some(control) if matches!(control.control, Control::Range { .. }) => {
                    drag.control = (*control).clone();
                    true
                }
                _ => false,
            });
        let (drags, previous) = (&self.drags, &self.projected);
        self.local.retain(|command_id, local| {
            let Some(next) = projected.get(command_id) else {
                return false;
            };
            // The engine can still be catching up with a drag.
            let dragging = drags.values().any(|drag| drag.command_id == *command_id);
            let changed = previous.get(command_id).is_some_and(|last| last != next);
            dragging || !changed || local == next
        });
        self.projected = projected;
        if let Some(command_id) = self.popup.id().map(str::to_owned) {
            let control = controls.get(command_id.as_str());
            let shown = control.map(|control| self.shown(&command_id, control));
            self.popup.commit(shown.as_ref());
            self.place_popup(graph);
        }
    }

    /// While a select is open, a pointer hits one of its options or else the
    /// select, which closes it. Nothing below gets the press.
    pub(crate) fn resolve_pointer(
        &mut self,
        graph: &RenderGraph,
        mut pointer: PointerIntentResolution,
    ) -> PointerIntentResolution {
        let Some(command_id) = self.popup.id().map(str::to_owned) else {
            return pointer;
        };
        let command = control_command(graph, &command_id);
        let (Some(command), Some(layout)) = (command, self.popup_layout(graph)) else {
            self.popup.close();
            return pointer;
        };
        let Some(control) = command.control.as_ref() else {
            return pointer;
        };
        let local = command.local_point(pointer.point.x, pointer.point.y);
        let is_over = |x: f64, y: f64, width: f64, height: f64| {
            local.is_some_and(|[px, py]| {
                (x..=x + width).contains(&px) && (y..=y + height).contains(&py)
            })
        };
        let row = layout
            .rows
            .iter()
            .find(|(_, row)| is_over(row.x, row.y, row.width, row.height));
        let options = control.control.options();
        pointer.intent = match row {
            Some((index, _)) => options.get(*index).map(|option| {
                let id = select_option_command_id(&command.id, *index);
                hit(&id, control, option.intent.clone())
            }),
            None => Some(RendererIntentHit {
                command_id: command.id.clone(),
                intent: control.pressed(),
            }),
        };
        pointer
    }

    pub(crate) fn apply_event(
        &mut self,
        graph: &RenderGraph,
        resolution: &mut NativePointerEventResolution,
    ) {
        let previous = self.clone();
        self.apply(graph, resolution);
        resolution.visual_state_changed |= *self != previous;
    }

    fn apply(&mut self, graph: &RenderGraph, resolution: &mut NativePointerEventResolution) {
        use NativePointerEventPhase::{Cancel, Move, Press, Release};
        let event = resolution.event;
        let pointer_id = event.pointer_id;
        if event.phase == Cancel {
            self.cancel_pointer(pointer_id);
            return;
        }
        if self.is_dragging_range(pointer_id) {
            resolution.intent_to_dispatch = None;
            self.drag(graph, resolution);
            if event.phase == Release {
                self.cancel_pointer(pointer_id);
                for hit in self.take_pending() {
                    resolution.push_intent(hit);
                }
            }
            return;
        }

        let target = resolution.pointer.intent.as_ref();
        let target = target.map(|hit| hit.command_id.clone());
        let option = target.as_deref().and_then(parse_select_option_command_id);
        if let Some((_, index)) = option {
            self.popup.highlight(index);
        }
        let command = target.as_deref().and_then(|id| control_command(graph, id));
        let control = command.and_then(|command| Some((command, command.control.as_ref()?)));
        match event.phase {
            Press => {
                let primary = matches!(event.button, None | Some(NativePointerButton::Primary));
                if let Some((command, control)) = control.filter(|_| primary) {
                    let shown = self.shown(&command.id, control);
                    if let Some(range) = RangeDrag::new(&shown) {
                        let drag = Drag {
                            command_id: command.id.clone(),
                            control: control.clone(),
                            range,
                        };
                        self.drags.insert(pointer_id, drag);
                        self.drag(graph, resolution);
                    }
                }
            }
            Release if resolution.intent_to_dispatch.is_some() => {
                if let Some((command_id, index)) = option {
                    let intent = self.popup.choose(index);
                    resolution.intent_to_dispatch =
                        intent.and_then(|intent| self.chosen(graph, command_id, index, intent));
                } else if let Some((command, control)) = control {
                    resolution.intent_to_dispatch = None;
                    match &control.control {
                        Control::Select { .. } => self.toggle_select(graph, &command.id, control),
                        Control::Switch { .. } => {
                            resolution.intent_to_dispatch = self.toggle(&command.id, control);
                        }
                        _ => {}
                    }
                }
            }
            Release | Move | Cancel => {}
        }
    }

    /// Move a slider to the pointer dragging it.
    fn drag(&mut self, graph: &RenderGraph, resolution: &mut NativePointerEventResolution) {
        let Some(drag) = self.drags.get_mut(&resolution.event.pointer_id) else {
            return;
        };
        let Some(command) = control_command(graph, &drag.command_id) else {
            return;
        };
        let point = resolution.pointer.point;
        let Some([x, _]) = command.local_point(point.x, point.y) else {
            return;
        };
        if command.bounds.width <= 0.0 {
            return;
        }
        let fraction = (x - command.bounds.x) / command.bounds.width;
        let intent = drag.range.move_to(&drag.control.control, fraction);
        self.local
            .insert(drag.command_id.clone(), drag.range.position());
        if let Some(intent) = intent {
            resolution.push_intent(hit(&drag.command_id, &drag.control, intent));
        }
    }
}

trait PlacePopup {
    fn place(&mut self, graph: &RenderGraph) -> Option<SelectPopupLayout>;
}

impl PlacePopup for SelectPopup {
    fn place(&mut self, graph: &RenderGraph) -> Option<SelectPopupLayout> {
        let anchor = control_command(graph, self.id()?)?.bounds;
        let anchor = Rect {
            x: anchor.x,
            y: anchor.y,
            width: anchor.width,
            height: anchor.height,
        };
        let stage = Rect {
            x: 0.0,
            y: 0.0,
            width: graph.layout.logical_width,
            height: graph.layout.logical_height,
        };
        self.layout(anchor, stage, SELECT_OPTION_HEIGHT)
    }
}

/// The slider, select or switch drawn by a command.
pub(crate) fn control_command<'a>(
    graph: &'a RenderGraph,
    command_id: &str,
) -> Option<&'a DrawCommand> {
    graph.commands().iter().find(|command| {
        let control = command.control.as_ref();
        command.id == command_id && control.is_some_and(|control| control.parts.is_some())
    })
}

pub(crate) fn select_option_command_id(command_id: &str, index: usize) -> String {
    format!("{command_id}::option:{index}")
}

fn parse_select_option_command_id(command_id: &str) -> Option<(&str, usize)> {
    let (command_id, index) = command_id.rsplit_once("::option:")?;
    Some((command_id, index.parse().ok()?))
}
