//! Overlay element ids stay stable for intents. A surface's opt-in page key
//! distinguishes navigation from an ordinary projection refresh.
use super::{PresencePhase, PresenceRecord, OVERLAY_ENTER_MS, OVERLAY_EXIT_MS};
use quaui::page::PageTransition;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Key {
    element: String,
    page: Option<String>,
}

impl Key {
    fn read(overlay: &Value) -> Option<Self> {
        Some(Self {
            element: overlay.get("elementId")?.as_str()?.into(),
            page: overlay
                .pointer("/surface/pageTransition/key")
                .and_then(Value::as_str)
                .map(String::from),
        })
    }
}

#[derive(Debug, Default)]
pub(super) struct OverlayPresence {
    initialized: bool,
    known: BTreeMap<Key, Value>,
    fades: BTreeMap<Key, PresenceRecord>,
}

impl OverlayPresence {
    pub(super) fn active_count(&self, now: f64) -> usize {
        self.fades
            .values()
            .filter(|fade| !fade.is_done(now))
            .count()
    }

    pub(super) fn prune(&mut self, now: f64) {
        self.fades.retain(|_, fade| !fade.is_done(now));
    }

    pub(super) fn sync(&mut self, frame: &Value, now: f64) -> bool {
        let next: BTreeMap<_, _> = frame
            .pointer("/view/ui/overlays")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|o| o.get("visible").and_then(Value::as_bool) != Some(false))
            .filter_map(|o| Some((Key::read(o)?, o.clone())))
            .collect();
        let previous = std::mem::replace(&mut self.known, next);
        // A loading boundary owns the entire presentation. Do not request
        // resources for a stale destination while preparing its textures.
        if previous
            .keys()
            .chain(self.known.keys())
            .any(|k| k.element == "asset-loading")
        {
            self.fades.clear();
            self.initialized = true;
            return true;
        }
        self.prune(now);
        for (key, snapshot) in previous
            .iter()
            .filter(|(k, _)| !self.known.contains_key(*k))
        {
            if snapshot
                .get("contentPackageId")
                .and_then(Value::as_str)
                .is_some()
            {
                self.fades.remove(key);
                continue;
            }
            let mut fade = PresenceRecord::exiting(now, OVERLAY_EXIT_MS, snapshot.clone());
            configure_page(&mut fade, self.fades.get(key), snapshot, now);
            self.fades.insert(key.clone(), fade);
        }
        for (key, overlay) in self
            .known
            .iter()
            .filter(|(k, _)| !previous.contains_key(*k))
        {
            // On first paint there's no page to replace.
            if !self.initialized && key.page.is_some() {
                continue;
            }
            let mut fade = PresenceRecord::entering(now, OVERLAY_ENTER_MS);
            configure_page(&mut fade, self.fades.get(key), overlay, now);
            self.fades.insert(key.clone(), fade);
        }
        self.initialized = true;
        false
    }

    pub(super) fn apply(&mut self, view: &mut Map<String, Value>, now: f64) -> bool {
        self.prune(now);
        if self.fades.is_empty() {
            return false;
        }
        let Some(ui) = view.get_mut("ui").and_then(Value::as_object_mut) else {
            return false;
        };
        let Some(overlays) = ui
            .entry("overlays")
            .or_insert_with(|| json!([]))
            .as_array_mut()
        else {
            return false;
        };
        let mut serial = 0;
        for (key, fade) in &self.fades {
            match fade.phase {
                PresencePhase::Enter => {
                    if let Some(page) = overlays
                        .iter_mut()
                        .find(|o| Key::read(o).as_ref() == Some(key))
                    {
                        page["presenceOpacity"] = json!(fade.opacity(now));
                    }
                }
                PresencePhase::Exit => {
                    let Some(mut old) = fade.snapshot.clone() else {
                        continue;
                    };
                    old["presenceOpacity"] = json!(fade.opacity(now));
                    old["exiting"] = json!(true);
                    if key.page.is_some() {
                        // Page keys are arbitrary strings, not dispatch ids.
                        // Never shadow the live destination or a sibling.
                        loop {
                            let id = format!("__qua_page_{serial}");
                            serial += 1;
                            if !overlays.iter().any(|overlay| overlay["elementId"] == id) {
                                old["elementId"] = json!(id);
                                break;
                            }
                        }
                        overlays.insert(0, old);
                    } else {
                        overlays.push(old);
                    }
                }
            }
        }
        true
    }
}

fn configure_page(
    fade: &mut PresenceRecord,
    prior: Option<&PresenceRecord>,
    overlay: &Value,
    now: f64,
) {
    let Some(duration) = overlay
        .pointer("/surface/pageTransition/durationMs")
        .and_then(Value::as_f64)
    else {
        return;
    };
    fade.page = Some(match prior.and_then(|f| f.page) {
        Some(clock) => clock.reverse(now, duration),
        None if fade.phase == PresencePhase::Enter => PageTransition::enter(now, duration),
        None => PageTransition::exit(now, duration),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projection::ui::{build_ui_commands, UiProjection};
    use crate::render_graph::DrawCommandParams;
    use crate::stage_layout::resolve_stage_layout;

    fn page(key: &str) -> Value {
        json!({ "view": { "ui": { "overlays": [{
            "elementId": "app",
            "surface": { "key": "demo", "pageTransition": {"key":key, "durationMs":200},
                "root": {"kind":"Stack","id":"root","bounds":{"width":600,"height":360},"children":[
                    {"kind":"Backdrop","id":"cover","bounds":{"width":600,"height":360},
                      "style":{"backdropFilter":{"blurRadius":12}}},
                    {"kind":"Button","id":"action","text":key,"bounds":{"width":100,"height":36},
                      "intent":{"action":"go"}}
                ]}
            }
        }] } } })
    }

    fn project(state: &mut OverlayPresence, key: &str, now: f64) -> UiProjection {
        let mut view = page(key)["view"].take();
        state.apply(view.as_object_mut().unwrap(), now);
        serde_json::from_value(view["ui"].take()).unwrap()
    }

    #[test]
    fn updates_do_not_restart_pages_and_an_interrupted_exit_reverses() {
        let mut state = OverlayPresence::default();
        state.sync(&page("A"), 0.);
        assert_eq!(state.active_count(0.), 0);
        state.sync(&page("B"), 10.);
        state.sync(&page("B"), 40.);
        let before = project(&mut state, "B", 60.);
        assert_eq!(before.overlays.len(), 2);
        let opacity = before.overlays[1].presence_opacity;
        assert_eq!(opacity, 0.15625);
        state.sync(&page("A"), 60.);
        let after = project(&mut state, "A", 60.);
        assert_eq!(after.overlays[0].presence_opacity, opacity);
        assert_eq!(after.overlays[1].presence_opacity, 1. - opacity);
        assert_eq!(project(&mut state, "A", 110.).overlays.len(), 1);
        assert_eq!(state.active_count(110.), 0);
    }

    #[test]
    fn fading_backdrops_sample_the_stage_and_only_the_destination_is_interactive() {
        let mut state = OverlayPresence::default();
        state.sync(&page("chapter/1"), 0.);
        state.sync(&page("B"), 10.);
        let ui = project(&mut state, "B", 110.);
        let commands = build_ui_commands(&resolve_stage_layout(None, Default::default()), &ui);
        let blurs: Vec<_> = commands
            .iter()
            .filter(|c| matches!(c.params, DrawCommandParams::BackdropBlur(_)))
            .collect();
        assert_eq!(blurs.len(), 2);
        assert!(blurs
            .iter()
            .all(|c| c.opacity == 0.5 && c.composite_groups.is_empty()));
        let buttons: Vec<_> = commands
            .iter()
            .filter(|c| c.id.ends_with(":action"))
            .collect();
        assert_eq!(buttons.len(), 2);
        assert!(!buttons[0].interactive);
        assert!(buttons[1].interactive);
        assert_eq!(buttons[1].id, "ui:app:action");
        assert!(buttons.iter().all(|c| c.composite_groups[0].opacity == 0.5));
    }
}
