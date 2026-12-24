//! Interaction states and transitions of the UI on screen.
use std::collections::BTreeSet;
use std::time::Instant;

use quaui::motion::Interaction;

use super::NativeRendererState;
use crate::frame::builder::prepare_native_frame_with_measurement;
use crate::frame::PreparedNativeFrame;
use crate::projection::dialogue::builder::TextHeightMeasurer;
use crate::projection::ui::pose::{UiMotion, UiPose};
use crate::projection::view::ViewProjection;

/// Milliseconds since the renderer started.
#[derive(Clone, Copy, Debug)]
pub(super) struct UiClock {
    started: Instant,
    #[cfg(test)]
    pub fixed: Option<f64>,
}

impl Default for UiClock {
    fn default() -> Self {
        Self {
            started: Instant::now(),
            #[cfg(test)]
            fixed: None,
        }
    }
}

impl UiClock {
    fn now(&self) -> f64 {
        #[cfg(test)]
        if let Some(now) = self.fixed {
            return now;
        }
        self.started.elapsed().as_secs_f64() * 1000.0
    }
}

/// The commands under the pointers and the focused one.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Targets {
    hovered: BTreeSet<String>,
    pressed: BTreeSet<String>,
    focused: Option<String>,
    focus_visible: bool,
}

/// A view whose nodes have pseudo-state styles or transitions.
#[derive(Clone, Debug)]
pub(super) struct InteractiveView {
    view: ViewProjection,
    motion: UiMotion,
    targets: Targets,
    /// The frame last painted away from rest, and whether it was in motion.
    posed: Option<(PreparedNativeFrame, bool)>,
}

impl NativeRendererState {
    fn targets(&self) -> Targets {
        let pointer = &self.pointer_interaction;
        let hovered: BTreeSet<String> = pointer
            .hovered_command_id()
            .map(str::to_owned)
            .into_iter()
            .chain(self.hovered_interactive_commands.values().cloned())
            .collect();
        Targets {
            pressed: hovered
                .iter()
                .filter(|id| {
                    pointer.is_pressed(id)
                        || self.active_interactive_presses.values().any(|p| p == *id)
                })
                .cloned()
                .collect(),
            hovered,
            focused: pointer.focused_command_id().map(str::to_owned),
            focus_visible: pointer.focus.ring().is_some(),
        }
    }

    /// Start the transitions between the last view and this one.
    pub(super) fn adopt_view(&mut self, view: &ViewProjection) {
        if !view.ui.as_ref().is_some_and(UiMotion::applies_to) {
            self.interactive = None;
            return;
        }
        match &mut self.interactive {
            Some(interactive) => {
                if interactive.view != *view {
                    interactive.view = view.clone();
                }
                interactive.posed = None;
            }
            None => {
                self.interactive = Some(InteractiveView {
                    view: view.clone(),
                    motion: UiMotion::default(),
                    targets: Targets::default(),
                    posed: None,
                });
            }
        }
        let (now, targets) = (self.clock.now(), self.targets());
        if let Some(interactive) = &mut self.interactive {
            interactive.update(targets, now);
        }
    }

    /// Start the transitions of the nodes whose interaction changed. Returns
    /// whether any looks different.
    pub(super) fn refresh_interaction(&mut self) -> bool {
        if self.interactive.is_none() {
            return false;
        }
        let (now, targets) = (self.clock.now(), self.targets());
        let interactive = self.interactive.as_mut().unwrap();
        interactive.targets != targets && interactive.update(targets, now)
    }

    /// Whether the UI has to be drawn again to continue or finish a transition.
    pub fn has_active_interaction_transition(&self) -> bool {
        self.interactive.as_ref().is_some_and(|interactive| {
            interactive
                .posed
                .as_ref()
                .is_some_and(|(_, moving)| *moving)
                || interactive.motion.is_active(self.clock.now())
        })
    }

    /// Prepare the frame that [`painted_frame`](Self::painted_frame) returns.
    pub(super) fn pose_frame(&mut self, measure: &TextHeightMeasurer<'_>) {
        let (Some(resting), Some(interactive)) = (&self.frame, &mut self.interactive) else {
            return;
        };
        let now = self.clock.now();
        if interactive.motion.at_rest(now) {
            interactive.posed = None;
            return;
        }
        if !matches!(interactive.posed, Some((_, false))) {
            let frame = prepare_native_frame_with_measurement(
                resting.graph.layout,
                &interactive.view,
                &self.frame_video_resources,
                measure,
                UiPose::new(&interactive.motion, now),
            );
            interactive.posed = Some((frame, interactive.motion.is_active(now)));
        }
    }

    /// The frame to paint. It differs from [`frame`](Self::frame), which hit
    /// tests use, while the UI is away from rest.
    pub(super) fn painted_frame(&self) -> Option<&PreparedNativeFrame> {
        let posed = self.interactive.as_ref().and_then(|i| i.posed.as_ref());
        posed.map(|(frame, _)| frame).or(self.frame.as_ref())
    }
}

impl InteractiveView {
    fn update(&mut self, targets: Targets, now: f64) -> bool {
        let Some(ui) = &self.view.ui else {
            return false;
        };
        let changed = self.motion.update(ui, now, |overlay, node| {
            let id = format!("ui:{overlay}:{}", node.id);
            let focused = targets.focused.as_ref() == Some(&id);
            Interaction {
                hovered: targets.hovered.contains(&id),
                pressed: targets.pressed.contains(&id),
                focused,
                focus_visible: focused && targets.focus_visible,
            }
        });
        self.targets = targets;
        if changed {
            self.posed = None;
        }
        changed
    }
}

#[cfg(test)]
mod tests;
