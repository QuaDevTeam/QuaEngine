use crate::texture_sync::LoadingFrame;
use quajs_native_runtime::NativeRendererIntent;
use serde_json::Value;

/// A hidden or occluded preparation has no outro. For a visible loader report
/// 100% immediately, then release the game's handoff on the host's own clock.
#[derive(Default)]
pub(super) struct LoadingHandoff {
    presented: bool,
    completion: Option<NativeRendererIntent>,
}

impl LoadingHandoff {
    pub(super) fn presented(&mut self, frame: LoadingFrame) {
        self.presented = matches!(frame, LoadingFrame::Loading | LoadingFrame::Finishing);
        if !self.presented {
            self.completion = None;
        }
    }

    pub(super) fn pending(&self) -> bool {
        self.completion.is_some()
    }

    pub(super) fn update(&mut self, intents: &mut Vec<NativeRendererIntent>, holding: bool) {
        for intent in intents
            .iter_mut()
            .filter(|event| event.r#type == "asset-loading/renderer-progress")
        {
            let Some(Value::Object(mut progress)) = intent
                .payload_json
                .as_deref()
                .and_then(|json| serde_json::from_str(json).ok())
            else {
                continue;
            };
            // A newer request or a failure supersedes any pending release.
            self.completion = None;
            progress.insert("presented".into(), self.presented.into());
            if holding
                && self.presented
                && progress.get("error").is_none_or(Value::is_null)
                && progress
                    .get("total")
                    .and_then(Value::as_u64)
                    .is_some_and(|total| total > 0)
                && progress.get("completed") == progress.get("total")
            {
                self.completion = Some(NativeRendererIntent {
                    r#type: intent.r#type.clone(),
                    payload_json: Some(Value::Object(progress.clone()).to_string()),
                });
                progress.insert("handoffPending".into(), true.into());
            }
            intent.payload_json = Some(Value::Object(progress).to_string());
        }
        if !holding {
            intents.extend(self.completion.take());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn progress(error: Value) -> NativeRendererIntent {
        NativeRendererIntent {
            r#type: "asset-loading/renderer-progress".into(),
            payload_json: Some(
                json!({"id":"startup","completed":1,"total":1,"error":error}).to_string(),
            ),
        }
    }

    fn payload(intents: &[NativeRendererIntent]) -> Value {
        assert_eq!(intents.len(), 1);
        serde_json::from_str(intents[0].payload_json.as_deref().unwrap()).unwrap()
    }

    #[test]
    fn only_an_actually_presented_loader_holds_the_outro_and_releases_it_once() {
        let mut handoff = LoadingHandoff::default();
        let mut intents = vec![progress(Value::Null)];
        handoff.update(&mut intents, false);
        assert_eq!(payload(&intents)["presented"], false);
        assert!(!handoff.pending());
        handoff.presented(LoadingFrame::Loading);
        let mut intents = vec![progress(Value::Null)];
        handoff.update(&mut intents, true);
        assert_eq!(payload(&intents)["handoffPending"], true);
        assert!(handoff.pending());
        let mut intents = Vec::new();
        handoff.update(&mut intents, true);
        assert!(intents.is_empty());
        handoff.update(&mut intents, false);
        assert_eq!(
            payload(&intents),
            json!({"id":"startup","completed":1,"total":1,"error":null,"presented":true})
        );
        handoff.update(&mut intents, false);
        assert!(!handoff.pending());
        assert_eq!(intents.len(), 1);
    }

    #[test]
    fn errors_cancel_the_pending_handoff_immediately() {
        let mut handoff = LoadingHandoff::default();
        handoff.presented(LoadingFrame::Loading);
        handoff.update(&mut vec![progress(Value::Null)], true);
        assert!(handoff.pending());
        let mut intents = vec![progress(json!("missing"))];
        handoff.update(&mut intents, true);
        assert_eq!(payload(&intents)["error"], "missing");
        assert!(payload(&intents).get("handoffPending").is_none());
        assert!(!handoff.pending());
    }
}
