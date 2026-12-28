//! Only presentation waits. The VM, required image uploads and readiness
//! notifications keep running on their regular frame cadence.
use crate::texture_sync::{LoadingFrame, NativeStartupProjection};
use quajs_native_runtime::NativeRendererIntent;
use std::time::{Duration, Instant};

const REVEAL_AFTER: Duration = Duration::from_millis(400);
const MIN_VISIBLE: Duration = Duration::from_millis(450);
const HANDOFF_GRACE: Duration = Duration::from_millis(450);

#[derive(Debug, PartialEq, Eq)]
pub(super) enum StartupAction {
    Present,
    Wait,
    Check(NativeRendererIntent),
}

#[derive(Debug)]
pub(super) enum StartupPresentation {
    Hidden {
        first_loader: Option<Instant>,
        finishing: Option<Instant>,
        requested: Option<u64>,
    },
    Showing {
        since: Instant,
        minimum: Duration,
    },
    Live,
}

impl StartupPresentation {
    pub(super) fn new(defer: bool) -> Self {
        if defer {
            Self::Hidden {
                first_loader: None,
                finishing: None,
                requested: None,
            }
        } else {
            Self::Live
        }
    }

    pub(super) fn holding_loader(&self, now: Instant) -> bool {
        matches!(self, Self::Showing { since, minimum } if now.duration_since(*since) < *minimum)
    }

    pub(super) fn decide(
        &mut self,
        frame: LoadingFrame,
        policy: NativeStartupProjection,
        now: Instant,
    ) -> StartupAction {
        use StartupAction::*;
        match (self, frame) {
            (Self::Live, _) | (_, LoadingFrame::Error) => Present,
            (Self::Hidden { .. }, LoadingFrame::Content) => Present,
            (
                Self::Hidden {
                    first_loader,
                    finishing,
                    requested,
                },
                _,
            ) => {
                let elapsed = now.duration_since(*first_loader.get_or_insert(now));
                // The upload itself can span the reveal deadline. Give its
                // completion reply a chance to reach the VM even in that case.
                if frame == LoadingFrame::Finishing {
                    let handoff = now.duration_since(*finishing.get_or_insert(now));
                    if handoff
                        < policy
                            .handoff_grace_ms
                            .map(Duration::from_millis)
                            .unwrap_or(HANDOFF_GRACE)
                    {
                        return Wait;
                    }
                } else {
                    *finishing = None;
                }
                if policy.skip
                    || elapsed
                        < policy
                            .reveal_after_ms
                            .map(Duration::from_millis)
                            .unwrap_or(REVEAL_AFTER)
                {
                    return Wait;
                }
                let Some(id) = policy.check_id else {
                    return Present;
                };
                // A cached projection can span many ticks. Ask exactly once,
                // without waiting synchronously for the game thread to reply.
                if *requested == Some(id) {
                    return Wait;
                }
                *requested = Some(id);
                Check(NativeRendererIntent {
                    r#type: "asset-loading/startup-check".into(),
                    payload_json: Some(
                        serde_json::json!({
                            "checkId": id,
                            "elapsedMs": elapsed.as_millis(),
                            "finishing": frame == LoadingFrame::Finishing,
                        })
                        .to_string(),
                    ),
                })
            }
            (showing @ Self::Showing { .. }, LoadingFrame::Content)
                if showing.holding_loader(now) =>
            {
                Wait
            }
            (Self::Showing { .. }, _) => Present,
        }
    }

    pub(super) fn presented(
        &mut self,
        frame: LoadingFrame,
        policy: NativeStartupProjection,
        now: Instant,
    ) {
        match frame {
            LoadingFrame::Content | LoadingFrame::Error => {
                if !matches!(self, Self::Live) {
                    log::info!("startup revealed {frame:?}");
                    *self = Self::Live;
                }
            }
            _ if matches!(self, Self::Hidden { .. }) => {
                log::info!("startup revealed loading scene");
                *self = Self::Showing {
                    since: now,
                    minimum: policy
                        .min_visible_ms
                        .map(Duration::from_millis)
                        .unwrap_or(MIN_VISIBLE),
                };
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use LoadingFrame::*;
    use StartupAction::*;

    #[test]
    fn fast_launch_and_later_loaders_have_no_forced_wait() {
        let start = Instant::now();
        let mut gate = StartupPresentation::new(true);
        let policy = NativeStartupProjection::default();
        assert_eq!(gate.decide(Loading, policy, start), Wait);
        assert_eq!(
            gate.decide(
                Loading,
                policy,
                start + REVEAL_AFTER - Duration::from_millis(1)
            ),
            Wait
        );
        assert_eq!(gate.decide(Finishing, policy, start + REVEAL_AFTER), Wait);
        assert_eq!(gate.decide(Content, policy, start + REVEAL_AFTER), Present);
        gate.presented(Content, policy, start + REVEAL_AFTER);
        assert_eq!(gate.decide(Loading, policy, start + REVEAL_AFTER), Present);
        assert_eq!(
            StartupPresentation::new(true).decide(Content, policy, start),
            Present
        );
    }

    #[test]
    fn a_long_upload_finishing_on_the_next_frame_does_not_flash_a_stale_loader() {
        let start = Instant::now();
        let mut gate = StartupPresentation::new(true);
        let policy = NativeStartupProjection::default();
        assert_eq!(gate.decide(Loading, policy, start), Wait);
        let complete = start + Duration::from_secs(2);
        assert_eq!(gate.decide(Finishing, policy, complete), Wait);
        assert_eq!(gate.decide(Content, policy, complete), Present);
        assert_eq!(
            gate.decide(Finishing, policy, complete + Duration::from_millis(60)),
            Wait
        );
        assert_eq!(
            gate.decide(Finishing, policy, complete + HANDOFF_GRACE),
            Present
        );
    }

    #[test]
    fn slow_launch_holds_from_actual_present_and_updates_progress() {
        let start = Instant::now();
        let mut gate = StartupPresentation::new(true);
        let policy = NativeStartupProjection::default();
        assert_eq!(gate.decide(Loading, policy, start), Wait);
        let reveal = start + REVEAL_AFTER;
        assert_eq!(gate.decide(Loading, policy, reveal), Present);
        assert_eq!(gate.decide(Content, policy, reveal), Present); // No successful loader present yet.
        gate.presented(Loading, policy, reveal);
        assert_eq!(gate.decide(Finishing, policy, reveal), Present);
        gate.presented(Finishing, policy, reveal + Duration::from_millis(100));
        assert_eq!(
            gate.decide(
                Content,
                policy,
                reveal + MIN_VISIBLE - Duration::from_millis(1)
            ),
            Wait
        );
        assert_eq!(gate.decide(Content, policy, reveal + MIN_VISIBLE), Present);
        assert_eq!(gate.decide(Error, policy, reveal), Present);
    }

    #[test]
    fn skip_never_blocks_content_errors_or_parent_managed_hosts() {
        let start = Instant::now();
        let mut gate = StartupPresentation::new(true);
        let policy = NativeStartupProjection {
            skip: true,
            ..Default::default()
        };
        assert_eq!(gate.decide(Loading, policy, start), Wait);
        let now = start + Duration::from_secs(30);
        assert_eq!(gate.decide(Loading, policy, now), Wait);
        assert_eq!(gate.decide(Content, policy, now), Present);
        assert_eq!(gate.decide(Error, policy, now), Present);
        gate.presented(Error, policy, now);
        assert_eq!(gate.decide(Loading, policy, now), Present);
        assert_eq!(
            StartupPresentation::new(false).decide(Loading, policy, now),
            Present
        );
    }

    #[test]
    fn custom_timing_honors_zero_and_keeps_the_minimum_without_a_loading_view() {
        let start = Instant::now();
        let mut gate = StartupPresentation::new(true);
        let at = |ms| start + Duration::from_millis(ms);
        let policy = NativeStartupProjection {
            reveal_after_ms: Some(60),
            handoff_grace_ms: Some(35),
            min_visible_ms: Some(900),
            ..Default::default()
        };
        assert_eq!(gate.decide(Loading, policy, at(0)), Wait);
        assert_eq!(gate.decide(Loading, policy, at(59)), Wait);
        assert_eq!(gate.decide(Finishing, policy, at(60)), Wait);
        assert_eq!(gate.decide(Finishing, policy, at(94)), Wait);
        assert_eq!(gate.decide(Finishing, policy, at(95)), Present);
        gate.presented(Finishing, policy, at(110));
        assert_eq!(gate.decide(Content, Default::default(), at(1009)), Wait);
        assert_eq!(gate.decide(Content, Default::default(), at(1010)), Present);
        let policy = NativeStartupProjection {
            reveal_after_ms: Some(0),
            handoff_grace_ms: Some(0),
            min_visible_ms: Some(0),
            ..Default::default()
        };
        let mut gate = StartupPresentation::new(true);
        assert_eq!(gate.decide(Finishing, policy, start), Present);
        gate.presented(Finishing, policy, start);
        assert_eq!(gate.decide(Content, Default::default(), start), Present);
    }

    #[test]
    fn each_strategy_check_fires_once_and_a_new_deadline_does_not_restart_the_clock() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let mut gate = StartupPresentation::new(true);
        let mut policy = NativeStartupProjection {
            reveal_after_ms: Some(50),
            handoff_grace_ms: Some(0),
            check_id: Some(1),
            ..Default::default()
        };
        assert_eq!(gate.decide(Loading, policy, start), Wait);
        let Check(intent) = gate.decide(Loading, policy, at(52)) else {
            panic!("missing check")
        };
        assert_eq!(intent.r#type, "asset-loading/startup-check");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&intent.payload_json.unwrap()).unwrap(),
            serde_json::json!({"checkId":1,"elapsedMs":52,"finishing":false})
        );
        assert_eq!(gate.decide(Loading, policy, at(72)), Wait);
        assert_eq!(gate.decide(Content, policy, at(73)), Present);
        assert_eq!(gate.decide(Error, policy, at(74)), Present);
        policy.check_id = Some(2);
        policy.reveal_after_ms = Some(120);
        assert_eq!(gate.decide(Loading, policy, at(119)), Wait);
        let Check(intent) = gate.decide(Finishing, policy, at(120)) else {
            panic!("missing recheck")
        };
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&intent.payload_json.unwrap()).unwrap(),
            serde_json::json!({"checkId":2,"elapsedMs":120,"finishing":true})
        );
        policy.check_id = None;
        assert_eq!(gate.decide(Finishing, policy, at(121)), Present);
    }
}
