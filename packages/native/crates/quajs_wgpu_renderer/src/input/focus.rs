//! Keyboard and controller focus of the UI and of the controls around it.
use std::collections::HashSet;

use quaui::focus::{Focus, NodeIntent};
pub use quaui::prelude::KeyModifiers;

use super::{renderer_intent_from_command, RendererIntentHit};
use crate::projection::ui::builder::stacked_overlays;
use crate::projection::ui::layout::ui_overlay_surface;
use crate::projection::ui::surface::surface_renderer_intent;
use crate::projection::ui::{
    UiIntentProjection, UiProjection, UiSurfaceNodeKind, UiSurfaceNodeProjection, UiSurfaceNodeRect,
};
use crate::render_graph::RenderGraph;

/// A pressed key, named as in a DOM `KeyboardEvent`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NativeKeyInput<'a> {
    pub key: &'a str,
    pub code: &'a str,
    pub modifiers: KeyModifiers,
    pub repeat: bool,
}

impl<'a> NativeKeyInput<'a> {
    pub fn new(key: &'a str, code: &'a str) -> Self {
        Self {
            key,
            code,
            ..Default::default()
        }
    }
}

/// One QuaUI focus session for all overlays, so that a dialog in one can hold
/// the focus and give it back to another. Its ids are those of the draw
/// commands. Controls outside a surface, such as story choices, count as one
/// more surface.
#[derive(Clone, Debug, Default)]
pub(crate) struct NativeFocusState {
    session: Focus,
    /// The UI is off screen. It keeps its focus until it returns.
    hidden: bool,
    /// Focus and blur intents the host has yet to emit, in order.
    outbox: Vec<RendererIntentHit>,
    /// The last engine request that was applied.
    last_request: u64,
}

impl NativeFocusState {
    pub fn current(&self) -> Option<&str> {
        self.session.current().filter(|_| !self.hidden)
    }

    /// The focused command, if CSS `:focus-visible` matches it.
    pub fn ring(&self) -> Option<&str> {
        self.current().filter(|_| self.session.focus_visible())
    }

    /// Whether an open modal keeps the focus to itself.
    pub fn is_modal(&self) -> bool {
        !self.hidden && self.session.scope().is_some()
    }

    /// The commands a controller may focus now.
    pub fn focusable(&self) -> HashSet<&str> {
        self.session.focusable().filter(|_| !self.hidden).collect()
    }

    /// Adopt the UI of a new frame, then what the engine asked to focus in it.
    pub fn commit(&mut self, ui: Option<&UiProjection>, graph: &RenderGraph) {
        self.hidden = ui.is_some_and(|ui| !ui.visible);
        if self.hidden {
            return;
        }
        let overlays: Vec<_> = ui
            .map(stacked_overlays)
            .unwrap_or_default()
            .into_iter()
            .map(|overlay| (format!("ui:{}:", overlay.element_id), overlay))
            .collect();
        let empty = UiSurfaceNodeRect {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
        };
        let mut story = UiSurfaceNodeProjection::new("story", UiSurfaceNodeKind::Box, empty);
        story.children = graph
            .commands()
            .iter()
            .filter(|command| {
                !overlays
                    .iter()
                    .any(|(prefix, _)| command.id.starts_with(prefix))
                    && renderer_intent_from_command(command).is_some()
            })
            .map(|command| {
                UiSurfaceNodeProjection::new(&command.id, UiSurfaceNodeKind::Button, empty)
                    .with_intent(UiIntentProjection::new("activate"))
            })
            .collect();
        let surfaces = overlays.iter().filter_map(|(prefix, overlay)| {
            // An overlay that fades out has already handed the focus back.
            let root = ui_overlay_surface(overlay)?.root.as_ref()?;
            (!overlay.exiting).then_some((prefix.as_str(), root))
        });
        let changes = self
            .session
            .commit_all(std::iter::once(("", &story)).chain(surfaces));
        self.queue(changes);

        for request in ui
            .map(|ui| ui.focus_requests.as_slice())
            .unwrap_or_default()
        {
            if request.sequence <= self.last_request {
                continue;
            }
            self.last_request = request.sequence;
            let prefix = format!("ui:{}:", request.element_id);
            let changes = match &request.node_id {
                Some(node_id) => self.session.focus(Some(&format!("{prefix}{node_id}"))),
                None if self.current().is_some_and(|id| id.starts_with(&prefix)) => {
                    self.session.focus(None)
                }
                None => continue,
            };
            self.queue(changes);
        }
    }

    /// Focus what a pointer press on a command focuses. Returns whether that
    /// was something else before.
    pub fn press(&mut self, command_id: Option<&str>) -> bool {
        if self.hidden {
            return false;
        }
        let before = self.session.current().map(str::to_owned);
        let changes = self.session.press(command_id);
        self.queue(changes);
        before.as_deref() != self.session.current()
    }

    /// Focus a command from a key or a controller.
    pub fn navigate(&mut self, command_id: &str) {
        self.session.set_keyboard(true);
        let changes = self.session.focus(Some(command_id));
        self.queue(changes);
    }

    /// What the innermost key binding around the focus sends for a key.
    pub fn key_intent(&self, input: NativeKeyInput<'_>) -> Option<RendererIntentHit> {
        let (id, intent) = self.session.key_binding().filter(|_| !self.hidden)?;
        renderer_hit(NodeIntent {
            id: id.to_owned(),
            intent: intent
                .clone()
                .with_key(input.key, input.code, input.modifiers, input.repeat),
        })
    }

    pub fn take_intents(&mut self) -> Vec<RendererIntentHit> {
        std::mem::take(&mut self.outbox)
    }

    pub fn clear(&mut self) {
        *self = Self {
            last_request: self.last_request,
            ..Default::default()
        };
    }

    fn queue(&mut self, changes: Vec<NodeIntent>) {
        self.outbox
            .extend(changes.into_iter().filter_map(renderer_hit));
    }
}

pub(super) fn renderer_hit(NodeIntent { id, intent }: NodeIntent) -> Option<RendererIntentHit> {
    let element_id = id.strip_prefix("ui:")?.to_owned();
    Some(RendererIntentHit {
        intent: surface_renderer_intent(element_id, &intent)?,
        command_id: id,
    })
}
