//! Interaction states and CSS transitions of the UI overlays.
use std::collections::BTreeMap;

use quaui::motion::{run_interaction_state, Interaction, Motion};

use super::builder::drawn_overlays;
use super::layout::ui_overlay_surface;
use super::types::{UiProjection, UiSurfaceNodeProjection, UiSurfacePseudoStateProjection};

/// One [`Motion`] for each overlay on screen. Times are milliseconds on the
/// caller's monotonic clock.
#[derive(Clone, Debug, Default)]
pub(crate) struct UiMotion {
    overlays: BTreeMap<String, Motion>,
    /// The state of each link that has a style for it, by command id.
    links: BTreeMap<String, UiSurfacePseudoStateProjection>,
}

/// Whether text on screen is laid out here, which depends on loaded fonts.
pub(crate) fn has_text_runs(ui: &UiProjection) -> bool {
    ui.visible && any_node(ui, &|node| !node.runs.is_empty())
}

fn any_node(ui: &UiProjection, test: &impl Fn(&UiSurfaceNodeProjection) -> bool) -> bool {
    fn any(
        node: &UiSurfaceNodeProjection,
        test: &impl Fn(&UiSurfaceNodeProjection) -> bool,
    ) -> bool {
        test(node) || node.children.iter().any(|child| any(child, test))
    }
    ui.overlays
        .iter()
        .filter_map(|overlay| ui_overlay_surface(overlay)?.root.as_ref())
        .any(|root| any(root, test))
}

impl UiMotion {
    /// Whether any node of `ui` can look different from its authored style.
    pub fn applies_to(ui: &UiProjection) -> bool {
        any_node(ui, &|node| {
            !node.state_styles.is_empty()
                || !node.transitions.is_empty()
                || node.runs.iter().any(|run| !run.state_styles.is_empty())
        })
    }

    /// Adopt the UI and the interaction with it, given by command id. Returns
    /// whether a node or link entered or left an interaction state.
    pub fn update(
        &mut self,
        ui: &UiProjection,
        now: f64,
        interaction: impl Fn(&str) -> Interaction,
    ) -> bool {
        let mut previous = std::mem::take(&mut self.overlays);
        let links = std::mem::take(&mut self.links);
        let mut changed = false;
        for overlay in drawn_overlays(ui) {
            let id = overlay.element_id.as_str();
            let root = ui_overlay_surface(overlay).and_then(|surface| surface.root.as_ref());
            let mut motion = previous.remove(id).unwrap_or_default();
            changed |= motion.update_root(root, now, |node| {
                interaction(&format!("ui:{id}:{}", node.id))
            });
            if let Some(root) = root {
                self.update_links(id, root, &interaction);
            }
            self.overlays.insert(id.to_owned(), motion);
        }
        changed |= self.links != links;
        changed || previous.values().any(|motion| !motion.at_rest(now))
    }

    fn update_links(
        &mut self,
        overlay: &str,
        node: &UiSurfaceNodeProjection,
        interaction: &impl Fn(&str) -> Interaction,
    ) {
        if !node.visible {
            return;
        }
        for run in node.runs.iter().filter(|run| !run.state_styles.is_empty()) {
            let Some(id) = run.id.as_ref().map(|id| format!("ui:{overlay}:{id}")) else {
                continue;
            };
            if let Some(state) = run_interaction_state(run, interaction(&id)) {
                self.links.insert(id, state);
            }
        }
        for child in &node.children {
            self.update_links(overlay, child, interaction);
        }
    }

    pub fn is_active(&self, now: f64) -> bool {
        self.overlays.values().any(|motion| motion.is_active(now))
    }

    pub fn at_rest(&self, now: f64) -> bool {
        self.links.is_empty() && self.overlays.values().all(|motion| motion.at_rest(now))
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

    /// The state to paint the link of a command in.
    pub fn link(&self, command_id: &str) -> Option<UiSurfacePseudoStateProjection> {
        self.motion?.links.get(command_id).copied()
    }
}
