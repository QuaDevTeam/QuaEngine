//! What scripts can rely on: exports, story steps, listeners, timers and the console.

use serde_json::json;

use super::tests::{call, load_script};
use super::*;
use crate::js::JsPipelineSubscriptionOperation;

fn steps(evaluator: &mut HermesAotEvaluator, namespace: &str, export: &str) -> Vec<String> {
    evaluator
        .call_game_step_factory(&JsGameStepFactoryCallRequest {
            module_namespace_id: namespace.into(),
            export_name: export.into(),
            scope_json: None,
        })
        .unwrap()
        .steps
        .unwrap()
        .into_iter()
        .map(|step| step.run_handle_id)
        .collect()
}

fn run(evaluator: &mut HermesAotEvaluator, step: &str) -> JsGameStepRunResult {
    evaluator.call_game_step_run(&JsGameStepRunRequest {
        run_handle_id: step.into(),
        ctx_json: Some(json!({ "stepId": "test" }).to_string()),
    })
}

fn resume(
    evaluator: &mut HermesAotEvaluator,
    handle: &str,
    payload: serde_json::Value,
) -> JsGameStepRunResult {
    evaluator.resume_game_step_run(&JsGameStepResumeRequest {
        resume_handle_id: handle.into(),
        payload_json: Some(payload.to_string()),
    })
}

fn dispatch(
    evaluator: &mut HermesAotEvaluator,
    subscription: &str,
    payload: serde_json::Value,
) -> JsPipelineListenerDispatchResult {
    evaluator.dispatch_pipeline_listener(&JsPipelineListenerDispatchRequest {
        subscription_id: subscription.into(),
        context_json: json!({ "event": { "type": "test", "payload": payload } }).to_string(),
    })
}

#[test]
fn exports_return_json_and_report_why_a_call_failed() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => ({
            value: 42,
            add: (a, b) => ({ value: a + b }),
            async later() { await Promise.resolve(); return { ready: true }; },
            async rejects() { await Promise.resolve(); throw new Error('later bug'); },
            throws() { throw new TypeError('export bug'); },
            nothing() {},
            text: () => '凛\u0000🎵',
            abort() {
                const controller = new AbortController();
                const before = controller.signal.aborted;
                controller.abort('cancelled');
                return [before, controller.signal.aborted, controller.signal.reason];
            },
        }))()"#,
        "exports",
        0,
    );
    let mut run = |export: &str, args| call(&mut evaluator, &namespace, export, args);
    assert_eq!(run("add", json!([2, 3])).unwrap(), json!({ "value": 5 }));
    assert_eq!(run("later", json!([])).unwrap(), json!({ "ready": true }));
    assert_eq!(run("nothing", json!([])).unwrap(), json!(null));
    assert_eq!(run("text", json!([])).unwrap(), "凛\0🎵");
    assert_eq!(
        run("abort", json!([])).unwrap(),
        json!([false, true, "cancelled"])
    );
    for (export, args, code, detail) in [
        (
            "missing",
            json!([]),
            JsEvaluationErrorCode::MissingExport,
            "",
        ),
        (
            "value",
            json!([]),
            JsEvaluationErrorCode::ExportNotCallable,
            "",
        ),
        (
            "add",
            json!({ "not": "array" }),
            JsEvaluationErrorCode::InvalidArguments,
            "",
        ),
        (
            "throws",
            json!([]),
            JsEvaluationErrorCode::EvaluationFailed,
            "TypeError: export bug",
        ),
        (
            "rejects",
            json!([]),
            JsEvaluationErrorCode::EvaluationFailed,
            "later bug",
        ),
    ] {
        let error = run(export, args).unwrap_err();
        assert_eq!(error.code, code, "{export}");
        assert!(
            error.detail.unwrap_or_default().contains(detail),
            "{export}"
        );
    }
}

#[test]
fn a_time_limit_covers_loading_and_calls_and_the_runtime_recovers() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let request = |source: &str, tag: &str| JsEvaluationRequest {
        module: crate::js::JsRuntimeModuleRecord {
            asset_name: format!("scripts/{tag}.hbc"),
            bundle_name: "runtime.test".into(),
            package_id: "runtime.test".into(),
            kind: crate::js::JsRuntimeModuleKind::Script,
            code: String::new(),
            bytes: super::tests::compile_test_hbc(source, tag),
        },
        limits: JsSandboxLimits {
            max_module_bytes: 1024 * 1024,
            max_execution_time_ms: 20,
        },
    };
    let error = evaluator
        .evaluate_module(&request("(() => { for (;;) {} })()", "endless-load"))
        .unwrap_err();
    assert_eq!(error.code, JsEvaluationErrorCode::EvaluationFailed);
    assert_eq!(evaluator.namespace_count(), 0);

    let namespace = evaluator
        .evaluate_module(&request(
            "(() => ({ loop() { for (;;) {} }, alive: () => 'alive' }))()",
            "endless-call",
        ))
        .unwrap()
        .module_namespace_id
        .unwrap();
    let started = std::time::Instant::now();
    assert!(call(&mut evaluator, &namespace, "loop", json!([])).is_err());
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(
        call(&mut evaluator, &namespace, "alive", json!([])).unwrap(),
        "alive"
    );
}

#[test]
fn timers_fire_when_pumped_and_can_be_cancelled() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    assert_eq!(evaluator.native_job_delay().unwrap(), None);
    let namespace = load_script(
        &mut evaluator,
        r#"(() => {
            const events = [];
            let late;
            return {
                events: () => events,
                later() { late = setTimeout(() => events.push('late'), 60000); },
                now() {
                    clearTimeout(late);
                    clearTimeout(setTimeout(() => events.push('cancelled'), 0));
                    Promise.resolve().then(() => setTimeout(value => events.push(value), 0, 'ready'));
                },
            };
        })()"#,
        "timers",
        0,
    );
    call(&mut evaluator, &namespace, "later", json!([])).unwrap();
    let delay = evaluator.native_job_delay().unwrap().unwrap();
    assert!((59..=60).contains(&delay.as_secs()), "{delay:?}");
    call(&mut evaluator, &namespace, "now", json!([])).unwrap();
    assert_eq!(evaluator.native_job_delay().unwrap(), Some(Duration::ZERO));
    evaluator.pump_native_jobs().unwrap();
    assert_eq!(evaluator.native_job_delay().unwrap(), None);
    assert_eq!(
        call(&mut evaluator, &namespace, "events", json!([])).unwrap(),
        json!(["ready"])
    );
}

#[test]
fn pipeline_messages_keep_their_order_and_the_payload_at_emit_time() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => ({
            emit() {
                const payload = { text: 'quote"\n日本語' };
                __quaNativePipelineBridge.emit('view/update', payload);
                payload.text = 'changed';
                __quaNativePipelineBridge.emit('scene/change', payload);
            },
        }))()"#,
        "messages",
        0,
    );
    call(&mut evaluator, &namespace, "emit", json!([])).unwrap();
    let messages: Vec<_> = evaluator
        .drain_native_pipeline_messages()
        .unwrap()
        .into_iter()
        .map(|message| (message.event, message.payload_json))
        .collect();
    assert_eq!(
        messages,
        [
            (
                "view/update".to_string(),
                json!({ "text": "quote\"\n日本語" }).to_string()
            ),
            (
                "scene/change".to_string(),
                json!({ "text": "changed" }).to_string()
            ),
        ]
    );
    assert!(evaluator
        .drain_native_pipeline_messages()
        .unwrap()
        .is_empty());
}

#[test]
fn renderer_intents_reach_the_subscriber_until_it_leaves() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let intent = NativeRendererIntent {
        r#type: "ui/intent".into(),
        payload_json: Some(json!({ "action": "settings-update" }).to_string()),
    };
    assert!(!evaluator.dispatch_renderer_intent(&intent).unwrap());
    let namespace = load_script(
        &mut evaluator,
        r#"(() => {
            const received = [];
            const leave = __quaNativeRendererBridge.subscribe(async intent => { received.push(intent); });
            return { received: () => received, leave };
        })()"#,
        "intents",
        0,
    );
    assert!(evaluator.dispatch_renderer_intent(&intent).unwrap());
    call(&mut evaluator, &namespace, "leave", json!([])).unwrap();
    assert!(!evaluator.dispatch_renderer_intent(&intent).unwrap());
    assert_eq!(
        call(&mut evaluator, &namespace, "received", json!([])).unwrap(),
        json!([{ "type": "ui/intent", "payloadJson": "{\"action\":\"settings-update\"}" }])
    );
}

#[test]
fn step_factories_receive_the_scope_and_steps_receive_their_context() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => {
            let lastRun = null;
            return {
                async default(scope = {}) {
                    const title = await Promise.resolve(scope.title);
                    return [{
                        uuid: 'intro.1',
                        metadata: { title, point: { nodeId: 'intro' } },
                        run(ctx) {
                            lastRun = [ctx.stepId, ctx.previousStepId];
                            ctx.engine.showChoices([{ id: 'go', text: title }]);
                            ctx.engine.quickSave({ name: 'Before choice' });
                            ctx.engine.clearChoices();
                        },
                    }];
                },
                lastRun: () => lastRun,
                notSteps: () => ({}),
                noRun: () => [{ uuid: 'broken' }],
            };
        })()"#,
        "factories",
        0,
    );
    let mut factory = |export: &str| {
        evaluator.call_game_step_factory(&JsGameStepFactoryCallRequest {
            module_namespace_id: namespace.clone(),
            export_name: export.into(),
            scope_json: Some(json!({ "title": "Opening" }).to_string()),
        })
    };
    assert_eq!(
        factory("notSteps").unwrap_err().code,
        JsEvaluationErrorCode::InvalidStepFactoryResult
    );
    assert_eq!(
        factory("noRun").unwrap_err().code,
        JsEvaluationErrorCode::InvalidStepDescriptor
    );
    let step = factory("default").unwrap().steps.unwrap().remove(0);
    assert_eq!(step.uuid, "intro.1");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&step.metadata_json.unwrap()).unwrap(),
        json!({ "title": "Opening", "point": { "nodeId": "intro" } })
    );
    let commands = evaluator
        .call_game_step_run(&JsGameStepRunRequest {
            run_handle_id: step.run_handle_id,
            ctx_json: Some(json!({ "stepId": "intro.1", "previousStepId": "intro.0" }).to_string()),
        })
        .unwrap()
        .commands
        .unwrap();
    let recorded: Vec<_> = commands
        .iter()
        .map(|command| {
            (
                command.method.as_str(),
                command.args_json.as_deref().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        recorded,
        [
            ("showChoices", r#"[[{"id":"go","text":"Opening"}]]"#),
            ("quickSave", r#"[{"name":"Before choice"}]"#),
            ("clearChoices", "[]"),
        ]
    );
    assert!(commands.iter().all(|command| command.target == "engine"));
    assert_eq!(
        call(&mut evaluator, &namespace, "lastRun", json!([])).unwrap(),
        json!(["intro.1", "intro.0"])
    );
}

#[test]
fn a_suspended_step_continues_with_the_value_it_waited_for() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => {
            const results = [];
            const { setBackgroundWithEngine } = __quaNativeSharedModules['@quajs/plugin-background'];
            return {
                default: () => [{
                    uuid: 'waits',
                    async run(ctx) {
                        results.push(await ctx.engine.waitFor('user/choice_select', choice => choice.choiceId === 'go'));
                        results.push(await setBackgroundWithEngine(ctx.engine, 'bg/opening.png', { transition: { type: 'fade' } }));
                    },
                }],
                results: () => results,
            };
        })()"#,
        "suspended",
        0,
    );
    let step = steps(&mut evaluator, &namespace, "default").remove(0);
    let wait = run(&mut evaluator, &step).unwrap().pending_wait.unwrap();
    // A choice the script did not ask for leaves the step waiting on the same handle.
    let still = resume(
        &mut evaluator,
        &wait.resume_handle_id,
        json!({ "choiceId": "stay" }),
    )
    .unwrap();
    assert_eq!(
        still.pending_wait.unwrap().resume_handle_id,
        wait.resume_handle_id
    );
    assert_eq!(evaluator.step_resume_handle_count(), 1);
    let helper = resume(
        &mut evaluator,
        &wait.resume_handle_id,
        json!({ "choiceId": "go" }),
    )
    .unwrap()
    .pending_helper_call
    .unwrap();
    assert_eq!(helper.module, "@quajs/plugin-background");
    assert_eq!(
        helper.args_json.as_deref(),
        Some(r#"["bg/opening.png",{"transition":{"type":"fade"}}]"#)
    );
    resume(&mut evaluator, &helper.resume_handle_id, json!("applied")).unwrap();
    assert_eq!(evaluator.step_resume_handle_count(), 0);
    assert_eq!(
        call(&mut evaluator, &namespace, "results", json!([])).unwrap(),
        json!([{ "choiceId": "go" }, "applied"])
    );
}

#[test]
fn steps_cannot_pass_unsafe_values_to_the_host() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => {
            const { setBackgroundWithEngine } = __quaNativeSharedModules['@quajs/plugin-background'];
            const step = run => () => [{ uuid: 'unsafe', run: async ctx => { await run(ctx); } }];
            return {
                numberKey: step(ctx => ctx.t(42)),
                textOptions: step(ctx => ctx.t('greeting', 'Mira')),
                spacedEvent: step(ctx => ctx.pipeline.emit(' bad/event', { ok: true })),
                lostPayload: step(ctx => ctx.pipeline.emit('plugin/event', { bad: undefined })),
                lostArgument: step(ctx => setBackgroundWithEngine(ctx.engine, undefined)),
                foreignEngine: step(() => setBackgroundWithEngine({}, 'bg/opening.png')),
                functionCommand: step(ctx => ctx.engine.showDialogue({ text: () => 'late' })),
                unresolved: step(() => new Promise(() => {})),
                translation: step(ctx => ctx.t('greeting')),
            };
        })()"#,
        "unsafe-values",
        0,
    );
    for export in [
        "numberKey",
        "textOptions",
        "spacedEvent",
        "lostPayload",
        "lostArgument",
        "foreignEngine",
        "functionCommand",
        "unresolved",
    ] {
        let step = steps(&mut evaluator, &namespace, export).remove(0);
        let error = run(&mut evaluator, &step).expect_err(export);
        assert_eq!(error.code, JsEvaluationErrorCode::StepRunFailed, "{export}");
        assert_eq!(evaluator.step_resume_handle_count(), 0, "{export}");
    }
    let step = steps(&mut evaluator, &namespace, "translation").remove(0);
    let pending = run(&mut evaluator, &step)
        .unwrap()
        .pending_translation
        .unwrap();
    let error = resume(
        &mut evaluator,
        &pending.resume_handle_id,
        json!({ "text": "Hello" }),
    )
    .unwrap_err();
    assert_eq!(error.code, JsEvaluationErrorCode::InvalidResumePayload);
}

#[test]
fn listeners_receive_events_until_they_unsubscribe() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => ({
            default: () => {
                let show;
                return [{
                    uuid: 'listen',
                    async run(ctx) {
                        show = context => ctx.engine.showDialogue({ text: String(context.event.payload.value) });
                        ctx.pipeline.on('plugin/event', show);
                        ctx.pipeline.on('plugin/event', show);
                    },
                }, {
                    uuid: 'unlisten',
                    async run(ctx) { ctx.pipeline.off('plugin/event', show); },
                }, {
                    uuid: 'once-while-waiting',
                    async run(ctx) {
                        const once = () => ctx.pipeline.off('plugin/once', once);
                        ctx.pipeline.on('plugin/once', once);
                        await ctx.engine.waitFor('plugin/release');
                    },
                }];
            },
        }))()"#,
        "subscriptions",
        0,
    );
    let steps = steps(&mut evaluator, &namespace, "default");
    let changes = run(&mut evaluator, &steps[0])
        .unwrap()
        .pipeline_subscriptions
        .unwrap();
    assert_eq!(changes.len(), 1, "the same listener subscribes once");
    assert_eq!(changes[0].op, JsPipelineSubscriptionOperation::Subscribe);
    assert_eq!(changes[0].module_namespace_id, namespace);
    let subscription = changes[0].subscription_id.clone();
    let commands = dispatch(&mut evaluator, &subscription, json!({ "value": 42 }))
        .unwrap()
        .commands
        .unwrap();
    assert_eq!(commands[0].args_json.as_deref(), Some(r#"[{"text":"42"}]"#));

    let changes = run(&mut evaluator, &steps[1])
        .unwrap()
        .pipeline_subscriptions
        .unwrap();
    assert_eq!(changes[0].op, JsPipelineSubscriptionOperation::Unsubscribe);
    assert_eq!(changes[0].subscription_id, subscription);
    assert_eq!(evaluator.pipeline_listener_handle_count(), 0);
    assert_eq!(
        dispatch(&mut evaluator, &subscription, json!({}))
            .unwrap_err()
            .code,
        JsEvaluationErrorCode::InvalidPipelineRequest
    );

    let waiting = run(&mut evaluator, &steps[2]).unwrap();
    let subscription = waiting.pipeline_subscriptions.unwrap()[0]
        .subscription_id
        .clone();
    let changes = dispatch(&mut evaluator, &subscription, json!({}))
        .unwrap()
        .pipeline_subscriptions
        .unwrap();
    assert_eq!(changes[0].op, JsPipelineSubscriptionOperation::Unsubscribe);
    let resumed = resume(
        &mut evaluator,
        &waiting.pending_wait.unwrap().resume_handle_id,
        json!(null),
    )
    .unwrap();
    assert!(resumed.pending_wait.is_none());
}

#[test]
fn releasing_a_module_releases_its_steps_listeners_and_continuations() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let source = r#"(() => ({
        default: () => [{
            uuid: 'held',
            async run(ctx) {
                ctx.pipeline.on('plugin/event', () => {});
                await ctx.engine.waitFor('user/advance');
            },
        }],
    }))()"#;
    let kept = load_script(&mut evaluator, source, "kept", 0);
    let released = load_script(&mut evaluator, source, "released", 0);
    let mut released_step = String::new();
    for namespace in [&kept, &released] {
        for _ in 0..3 {
            released_step = steps(&mut evaluator, namespace, "default").remove(0);
        }
        run(&mut evaluator, &released_step).unwrap();
    }
    let counts = |evaluator: &mut HermesAotEvaluator| {
        [
            evaluator.namespace_count(),
            evaluator.step_run_handle_count(),
            evaluator.step_resume_handle_count(),
            evaluator.pipeline_listener_handle_count(),
        ]
    };
    assert_eq!(counts(&mut evaluator), [2, 6, 2, 2]);
    evaluator.release_module_namespace(&released);
    assert_eq!(counts(&mut evaluator), [1, 3, 1, 1]);
    assert_eq!(
        run(&mut evaluator, &released_step).unwrap_err().code,
        JsEvaluationErrorCode::MissingRunHandle
    );
}

#[test]
fn official_story_helpers_are_available_to_scripts() {
    let mut evaluator = HermesAotEvaluator::new().unwrap();
    let namespace = load_script(
        &mut evaluator,
        r#"(() => ({
            exports: () => Object.fromEntries(Object.entries(__quaNativeSharedModules).map(([name, module]) => [name, Object.keys(module)])),
            targets() {
                const { checkpoint, label, node, packageNode, scene, script } = __quaNativeSharedModules['@quajs/engine'];
                return [
                    node('library', { sceneId: 'opening' }), scene('dorm', { entry: 'night' }), label('after'),
                    script('bonus'), packageNode('runtime.extra', 'node-1'), checkpoint('save-1'),
                ];
            },
        }))()"#,
        "helpers",
        0,
    );
    let exports = call(&mut evaluator, &namespace, "exports", json!([])).unwrap();
    for (module, export) in [
        ("@quajs/character", "speakWithEngine"),
        ("@quajs/character/animation", "playCharacterEnterWithEngine"),
        ("@quajs/plugin-achievement", "unlockAchievementWithEngine"),
        ("@quajs/plugin-animation", "playTimelineWithEngine"),
        ("@quajs/plugin-audio", "playBGMWithEngine"),
        ("@quajs/plugin-background", "transitionBackgroundWithEngine"),
        ("@quajs/plugin-backlog", "setBacklogPolicyWithEngine"),
        ("@quajs/plugin-gallery", "unlockGalleryEntryWithEngine"),
        ("@quajs/plugin-inventory", "grantInventoryItemWithEngine"),
        ("@quajs/plugin-live2d", "showLive2DWithEngine"),
        ("@quajs/plugin-spine", "showSpineWithEngine"),
        ("@quajs/plugin-story-graph", "setStoryMetadataWithEngine"),
    ] {
        assert!(
            exports[module]
                .as_array()
                .is_some_and(|names| names.contains(&json!(export))),
            "{module} should export {export}"
        );
    }
    assert!(exports["@quajs/plugin-settings"].is_null());
    assert_eq!(
        call(&mut evaluator, &namespace, "targets", json!([])).unwrap(),
        json!([
            { "kind": "node", "id": "library", "sceneId": "opening" },
            { "kind": "scene", "sceneId": "dorm", "entry": "night" },
            { "kind": "label", "id": "after" },
            { "kind": "script", "moduleId": "bonus" },
            { "kind": "package-node", "packageId": "runtime.extra", "nodeId": "node-1" },
            { "kind": "checkpoint", "id": "save-1" },
        ])
    );
}
