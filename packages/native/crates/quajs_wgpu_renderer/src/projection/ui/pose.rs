//! Interaction states and CSS transitions of the UI overlays.
use std::collections::BTreeMap;

use quaui::motion::{Interaction, Motion};

use super::builder::drawn_overlays;
use super::layout::ui_overlay_surface;
use super::types::{UiProjection, UiSurfaceNodeProjection};

/// One [`Motion`] for each overlay on screen. Times are milliseconds on the
/// caller's monotonic clock.
#[derive(Clone, Debug, Default)]
pub(crate) struct UiMotion {
    overlays: BTreeMap<String, Motion>,
}

impl UiMotion {
    /// Whether any node of `ui` can look different from its authored style.
    pub fn applies_to(ui: &UiProjection) -> bool {
        fn any(node: &UiSurfaceNodeProjection) -> bool {
            !node.state_styles.is_empty()
                || !node.transitions.is_empty()
                || node.children.iter().any(any)
        }
        ui.overlays
            .iter()
            .filter_map(|overlay| ui_overlay_surface(overlay)?.root.as_ref())
            .any(any)
    }

    /// Adopt the UI and the interaction with it, given by overlay and node.
    /// Returns whether a node entered or left an interaction state.
    pub fn update(
        &mut self,
        ui: &UiProjection,
        now: f64,
        interaction: impl Fn(&str, &UiSurfaceNodeProjection) -> Interaction,
    ) -> bool {
        let mut previous = std::mem::take(&mut self.overlays);
        let mut changed = false;
        for overlay in drawn_overlays(ui) {
            let id = overlay.element_id.as_str();
            let root = ui_overlay_surface(overlay).and_then(|surface| surface.root.as_ref());
            let mut motion = previous.remove(id).unwrap_or_default();
            changed |= motion.update_root(root, now, |node| interaction(id, node));
            self.overlays.insert(id.to_owned(), motion);
        }
        changed || previous.values().any(|motion| !motion.at_rest(now))
    }

    pub fn is_active(&self, now: f64) -> bool {
        self.overlays.values().any(|motion| motion.is_active(now))
    }

    pub fn at_rest(&self, now: f64) -> bool {
        self.overlays.values().all(|motion| motion.at_rest(now))
    }
}

/// The moment of a [`UiMotion`] to paint. The default paints authored styles.
#[derive(Clone, Copy, Default)]
pub(crate) struct UiPose<'a> {
    motion: Option<&'a UiMotion>,
    pub now: f64,
}

impl<'a> UiPose<'a> {
    pub fn new(motion: &'a UiMotion, now: f64) -> Self {
        Self {
            motion: Some(motion),
            now,
        }
    }

    pub fn overlay(&self, element_id: &str) -> Option<&'a Motion> {
        self.motion?.overlays.get(element_id)
    }
}
