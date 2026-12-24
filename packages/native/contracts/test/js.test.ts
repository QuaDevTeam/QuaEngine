import { describe, expect, it } from 'vitest'
import {
  assertNativeJsEvaluationResponse,
  assertNativeJsGameStepCommand,
  assertNativeJsGameStepFactoryCallRequest,
  assertNativeJsGameStepFactoryCallResponse,
  assertNativeJsGameStepHelperCallRequest,
  assertNativeJsGameStepResumeRequest,
  assertNativeJsGameStepRunRequest,
  assertNativeJsGameStepRunResponse,
  assertNativeJsModuleExportCallRequest,
  assertNativeJsPipelineListenerDispatchRequest,
  assertNativeJsPipelineListenerDispatchResponse,
  assertNativeJsPipelineSubscriptionChange,
  createNativeJsEvaluationRequest,
  createNativeJsGameStepFactoryCallRequest,
  createNativeJsGameStepResumeRequest,
  createNativeJsGameStepRunRequest,
  createNativeJsModuleExportCallRequest,
  createNativeJsPipelineListenerDispatchRequest,
  DEFAULT_NATIVE_JS_SANDBOX_LIMITS,
  parseNativeJsModuleExportCallResponse,
  validateNativeJsEvaluationRequest,
} from '../src'

describe('native JavaScript contracts', () => {
  it('creates evaluation requests matching the Rust JsEvaluationRequest wire shape', () => {
    expect(createNativeJsEvaluationRequest({
      assetName: 'scripts/opening.js',
      bundleName: 'runtime.chapter.native-ui',
      packageId: 'runtime.chapter.native-ui',
      kind: 'script',
      code: 'export default function opening() {}',
      bytes: new Uint8Array([1, 2, 3]),
    })).toEqual({
      module: {
        assetName: 'scripts/opening.js',
        bundleName: 'runtime.chapter.native-ui',
        packageId: 'runtime.chapter.native-ui',
        kind: 'script',
        code: 'export default function opening() {}',
        bytes: [1, 2, 3],
      },
      limits: DEFAULT_NATIVE_JS_SANDBOX_LIMITS,
    })
  })

  it('allows sandbox limit overrides while preserving defaults', () => {
    expect(DEFAULT_NATIVE_JS_SANDBOX_LIMITS.maxExecutionTimeMs).toBe(0)
    expect(createNativeJsEvaluationRequest({
      assetName: 'scripts/opening.js',
      bundleName: 'runtime.chapter.native-ui',
      packageId: 'runtime.chapter.native-ui',
      kind: 'uiSurface',
      code: '',
      bytes: new Uint8Array(),
      limits: {
        maxModuleBytes: 1024,
        maxExecutionTimeMs: 500,
      },
    }).limits).toEqual({
      ...DEFAULT_NATIVE_JS_SANDBOX_LIMITS,
      maxModuleBytes: 1024,
      maxExecutionTimeMs: 500,
    })

    const invalid = validateNativeJsEvaluationRequest({
      ...createNativeJsEvaluationRequest({
        assetName: 'scripts/opening.js',
        bundleName: 'runtime.chapter.native-ui',
        packageId: 'runtime.chapter.native-ui',
        kind: 'script',
        code: '',
        bytes: new Uint8Array(),
      }),
      limits: {
        maxModuleBytes: 1024,
        maxExecutionTimeMs: -1,
      },
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.errors.map(error => error.code)).toContain('invalidArguments')
  })

  it('accepts JavaScript module assets with inert query or hash suffixes', () => {
    for (const assetName of ['scripts/opening.js?cache=1', 'scripts/opening.mjs#runtime', 'scripts/opening.cjs?cache=1#runtime']) {
      const result = validateNativeJsEvaluationRequest(createNativeJsEvaluationRequest({
        assetName,
        bundleName: 'runtime.chapter.native-ui',
        packageId: 'runtime.chapter.native-ui',
        kind: 'script',
        code: '',
        bytes: new Uint8Array(),
      }))

      expect(result).toEqual({
        ok: true,
        errors: [],
      })
    }
  })

  it('rejects unsafe JavaScript evaluation request asset names at the wire boundary', () => {
    const base = createNativeJsEvaluationRequest({
      assetName: 'scripts/opening.js',
      bundleName: 'runtime.chapter.native-ui',
      packageId: 'runtime.chapter.native-ui',
      kind: 'script',
      code: '',
      bytes: new Uint8Array(),
    })

    expect(validateNativeJsEvaluationRequest({
      ...base,
      module: {
        ...base.module,
        assetName: '',
      },
    }).errors.map(error => error.code)).toContain('missingAssetName')

    expect(validateNativeJsEvaluationRequest({
      ...base,
      module: {
        ...base.module,
        assetName: '../escape.js',
      },
    }).errors.map(error => error.code)).toContain('forbiddenAssetName')

    expect(validateNativeJsEvaluationRequest({
      ...base,
      module: {
        ...base.module,
        assetName: 'scripts\\opening.js',
      },
    }).errors.map(error => error.code)).toContain('forbiddenAssetName')

    expect(validateNativeJsEvaluationRequest({
      ...base,
      module: {
        ...base.module,
        assetName: 'scripts/native.wasm?raw',
      },
    }).errors.map(error => error.code)).toContain('forbiddenNativePayload')

    expect(validateNativeJsEvaluationRequest({
      ...base,
      module: {
        ...base.module,
        assetName: 'ui/menu.qui.json',
      },
    }).errors.map(error => error.code)).toContain('unsupportedModuleAsset')
  })

  it('rejects JavaScript evaluation requests that exceed sandbox module byte limits', () => {
    const request = createNativeJsEvaluationRequest({
      assetName: 'scripts/opening.js',
      bundleName: 'runtime.chapter.native-ui',
      packageId: 'runtime.chapter.native-ui',
      kind: 'script',
      code: 'export const label = "序章"',
      bytes: new Uint8Array([1, 2, 3]),
    })
    const result = validateNativeJsEvaluationRequest({
      ...request,
      limits: {
        ...request.limits,
        maxModuleBytes: 4,
      },
    })

    expect(result.ok).toBe(false)
    expect(result.errors).toEqual([
      expect.objectContaining({
        code: 'moduleTooLarge',
        detail: 'code bytes: 29; maxModuleBytes: 4',
      }),
    ])
  })

  it('unwraps successful evaluation responses and throws structured errors', () => {
    expect(assertNativeJsEvaluationResponse({
      ok: true,
      moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
    })).toBe('runtime.chapter.native-ui:scripts/opening.js')

    expect(() => assertNativeJsEvaluationResponse({
      ok: false,
      error: {
        code: 'unsupportedRuntime',
        message: 'JavaScript host is not initialized.',
        assetName: 'scripts/opening.js',
      },
    })).toThrow('JavaScript host is not initialized.')

    expect(() => assertNativeJsEvaluationResponse({
      ok: true,
    })).toThrow('Native JavaScript module evaluation succeeded without a module namespace id.')
  })

  it('creates and validates JSON-safe module export call requests', () => {
    expect(createNativeJsModuleExportCallRequest({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      args: [{ scene: 'opening' }],
    })).toEqual({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      argsJson: '[{"scene":"opening"}]',
    })

    expect(() => assertNativeJsModuleExportCallRequest({
      moduleNamespaceId: ' js:1',
      exportName: 'default',
      argsJson: '[]',
    })).toThrow(/moduleNamespaceId/)

    expect(() => assertNativeJsModuleExportCallRequest({
      moduleNamespaceId: 'js:1',
      exportName: 'constructor',
      argsJson: '[]',
    })).toThrow(/blocked/)

    expect(() => assertNativeJsModuleExportCallRequest({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      argsJson: '{"not":"array"}',
    })).toThrow(/JSON array/)
  })

  it('parses JSON-safe module export call responses', () => {
    expect(parseNativeJsModuleExportCallResponse({
      ok: true,
      valueJson: '{"value":5}',
    })).toEqual({ value: 5 })

    expect(parseNativeJsModuleExportCallResponse({
      ok: true,
    })).toBeUndefined()

    expect(() => parseNativeJsModuleExportCallResponse({
      ok: false,
      error: {
        code: 'missingExport',
        message: 'Missing export.',
      },
    })).toThrow('Missing export.')
  })

  it('creates and validates GameStep factory and run bridge requests', () => {
    expect(createNativeJsGameStepFactoryCallRequest({
      moduleNamespaceId: 'js:1',
      scope: { title: 'Opening' },
    })).toEqual({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      scopeJson: '{"title":"Opening"}',
    })

    expect(createNativeJsGameStepRunRequest({
      runHandleId: 'js:step:1',
      ctx: { stepId: 'intro.1' },
    })).toEqual({
      runHandleId: 'js:step:1',
      ctxJson: '{"stepId":"intro.1"}',
    })

    expect(createNativeJsGameStepResumeRequest({
      resumeHandleId: 'js:resume:1',
      payload: { choiceId: 'go' },
    })).toEqual({
      resumeHandleId: 'js:resume:1',
      payloadJson: '{"choiceId":"go"}',
    })

    expect(() => assertNativeJsGameStepFactoryCallRequest({
      moduleNamespaceId: 'js:1',
      exportName: 'constructor',
      scopeJson: '{}',
    })).toThrow(/blocked/)

    expect(() => assertNativeJsGameStepFactoryCallRequest({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      scopeJson: '[]',
    })).toThrow(/JSON object/)

    expect(() => assertNativeJsGameStepRunRequest({
      runHandleId: ' js:step:1',
      ctxJson: '{}',
    })).toThrow(/runHandleId/)

    expect(() => assertNativeJsGameStepRunRequest({
      runHandleId: 'js:step:1',
      ctxJson: 'null',
    })).toThrow(/JSON object/)

    expect(() => assertNativeJsGameStepResumeRequest({
      resumeHandleId: ' js:resume:1',
      payloadJson: '{}',
    })).toThrow(/resumeHandleId/)

    expect(() => assertNativeJsGameStepResumeRequest({
      resumeHandleId: 'js:resume:1',
      payloadJson: '{',
    })).toThrow(/JSON/)
  })

  it('unwraps GameStep factory and run responses', () => {
    expect(assertNativeJsGameStepFactoryCallResponse({
      ok: true,
      steps: [{
        uuid: 'intro.1',
        runHandleId: 'js:step:1',
        metadataJson: '{"title":"Opening"}',
      }],
    })).toEqual([{
      uuid: 'intro.1',
      runHandleId: 'js:step:1',
      metadataJson: '{"title":"Opening"}',
    }])

    expect(() => assertNativeJsGameStepFactoryCallResponse({
      ok: false,
      error: {
        code: 'invalidStepFactoryResult',
        message: 'Factory did not return steps.',
      },
    })).toThrow('Factory did not return steps.')

    expect(() => assertNativeJsGameStepFactoryCallResponse({ ok: true }))
      .toThrow(/without step descriptors/)

    expect(assertNativeJsGameStepRunResponse({ ok: true })).toEqual({
      ok: true,
      commands: [],
      pipelineSubscriptions: [],
    })

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'showChoices',
        argsJson: '[[{"id":"go","text":"Go"}]]',
      }],
      pendingWait: {
        resumeHandleId: 'js:resume:1',
        event: 'user/choice_select',
      },
    })).toEqual({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'showChoices',
        argsJson: '[[{"id":"go","text":"Go"}]]',
      }],
      pendingWait: {
        resumeHandleId: 'js:resume:1',
        event: 'user/choice_select',
      },
      pipelineSubscriptions: [],
    })

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      pendingTranslation: {
        resumeHandleId: 'js:resume:2',
        key: 'runtime.greeting',
        optionsJson: '{"values":{"name":"Mira"}}',
      },
    })).toEqual({
      ok: true,
      commands: [],
      pendingTranslation: {
        resumeHandleId: 'js:resume:2',
        key: 'runtime.greeting',
        optionsJson: '{"values":{"name":"Mira"}}',
      },
      pipelineSubscriptions: [],
    })

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      pendingTranslation: {
        resumeHandleId: 'js:resume:3',
        key: 'runtime.indexed',
        optionsJson: '["Mira"]',
      },
    }).pendingTranslation?.optionsJson).toBe('["Mira"]')

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      pendingPipelineEmit: {
        resumeHandleId: 'js:resume:5',
        event: 'plugin/custom_event',
        payloadJson: '{"ok":true}',
      },
    })).toEqual({
      ok: true,
      commands: [],
      pendingPipelineEmit: {
        resumeHandleId: 'js:resume:5',
        event: 'plugin/custom_event',
        payloadJson: '{"ok":true}',
      },
      pipelineSubscriptions: [],
    })

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      pendingHelperCall: {
        resumeHandleId: 'js:resume:7',
        module: '@quajs/plugin-background',
        exportName: 'setBackgroundWithEngine',
        argsJson: '["bg/opening.png",{"transition":{"type":"fade"}}]',
      },
    })).toEqual({
      ok: true,
      commands: [],
      pendingHelperCall: {
        resumeHandleId: 'js:resume:7',
        module: '@quajs/plugin-background',
        exportName: 'setBackgroundWithEngine',
        argsJson: '["bg/opening.png",{"transition":{"type":"fade"}}]',
      },
      pipelineSubscriptions: [],
    })

    expect(assertNativeJsGameStepRunResponse({
      ok: true,
      pipelineSubscriptions: [{
        op: 'subscribe',
        subscriptionId: 'js:1:pipeline:1',
        moduleNamespaceId: 'js:1',
        event: 'plugin/custom_event',
      }],
    }).pipelineSubscriptions).toEqual([{
      op: 'subscribe',
      subscriptionId: 'js:1:pipeline:1',
      moduleNamespaceId: 'js:1',
      event: 'plugin/custom_event',
    }])

    expect(() => assertNativeJsGameStepHelperCallRequest({
      resumeHandleId: 'js:resume:8',
      module: '@quajs/plugin-background',
      exportName: 'constructor',
      argsJson: '[]',
    })).toThrow(/blocked/)

    expect(() => assertNativeJsGameStepHelperCallRequest({
      resumeHandleId: 'js:resume:9',
      module: ' @quajs/plugin-background',
      exportName: 'setBackgroundWithEngine',
      argsJson: '[]',
    })).toThrow(/module name/)

    expect(() => assertNativeJsGameStepHelperCallRequest({
      resumeHandleId: 'js:resume:10',
      module: '@quajs/plugin-background',
      exportName: 'setBackgroundWithEngine',
      argsJson: '{"not":"array"}',
    })).toThrow(/JSON array/)

    expect(() => assertNativeJsGameStepRunResponse({
      ok: true,
      pendingWait: {
        resumeHandleId: 'js:resume:1',
        event: 'user/choice_select',
      },
      pendingTranslation: {
        resumeHandleId: 'js:resume:2',
        key: 'runtime.greeting',
      },
      pendingPipelineEmit: {
        resumeHandleId: 'js:resume:5',
        event: 'plugin/custom_event',
      },
      pendingHelperCall: {
        resumeHandleId: 'js:resume:7',
        module: '@quajs/plugin-background',
        exportName: 'setBackgroundWithEngine',
      },
    })).toThrow(/one pending continuation/)

    expect(() => assertNativeJsGameStepRunResponse({
      ok: true,
      pendingTranslation: {
        resumeHandleId: 'js:resume:4',
        key: 'runtime.greeting',
        optionsJson: '"Mira"',
      },
    })).toThrow(/JSON object or array/)

    expect(() => assertNativeJsGameStepRunResponse({
      ok: true,
      pendingPipelineEmit: {
        resumeHandleId: 'js:resume:6',
        event: ' plugin/custom_event',
      },
    })).toThrow(/event name/)

    expect(() => assertNativeJsGameStepRunResponse({
      ok: false,
      error: {
        code: 'missingRunHandle',
        message: 'Missing run handle.',
      },
    })).toThrow('Missing run handle.')
  })

  it('validates GameStep run command descriptors', () => {
    expect(() => assertNativeJsGameStepCommand({
      target: 'engine',
      method: 'clearChoices',
      argsJson: '[]',
    })).not.toThrow()

    expect(() => assertNativeJsGameStepCommand({
      target: 'engine',
      method: 'quickSave',
      argsJson: '[{"name":"Before choice"}]',
    })).not.toThrow()

    expect(() => assertNativeJsGameStepCommand({
      target: 'engine',
      method: 'markRollbackBoundary',
      argsJson: '["no-rollback"]',
    })).not.toThrow()

    expect(() => assertNativeJsGameStepCommand({
      target: 'pipeline' as any,
      method: 'clearChoices',
      argsJson: '[]',
    })).toThrow(/target/)

    expect(() => assertNativeJsGameStepCommand({
      target: 'engine',
      method: 'waitFor' as any,
      argsJson: '["user/choice_select"]',
    })).toThrow(/allowlisted/)

    expect(() => assertNativeJsGameStepCommand({
      target: 'engine',
      method: 'showChoices',
      argsJson: '{"not":"array"}',
    })).toThrow(/JSON array/)
  })

  it('creates and validates pipeline listener dispatch wire payloads', () => {
    expect(createNativeJsPipelineListenerDispatchRequest({
      subscriptionId: 'js:1:pipeline:1',
      context: {
        event: {
          type: 'plugin/custom_event',
          payload: { value: 42 },
        },
      },
    })).toEqual({
      subscriptionId: 'js:1:pipeline:1',
      contextJson: '{"event":{"type":"plugin/custom_event","payload":{"value":42}}}',
    })

    expect(() => assertNativeJsPipelineSubscriptionChange({
      op: 'subscribe',
      subscriptionId: 'js:1:pipeline:1',
      moduleNamespaceId: 'js:1',
      event: 'plugin/custom_event',
    })).not.toThrow()

    expect(assertNativeJsPipelineListenerDispatchResponse({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'showDialogue',
        argsJson: '[{"text":"Dispatched"}]',
      }],
      pipelineSubscriptions: [{
        op: 'unsubscribe',
        subscriptionId: 'js:1:pipeline:1',
        moduleNamespaceId: 'js:1',
        event: 'plugin/custom_event',
      }],
    })).toEqual({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'showDialogue',
        argsJson: '[{"text":"Dispatched"}]',
      }],
      pipelineSubscriptions: [{
        op: 'unsubscribe',
        subscriptionId: 'js:1:pipeline:1',
        moduleNamespaceId: 'js:1',
        event: 'plugin/custom_event',
      }],
    })

    expect(() => assertNativeJsPipelineSubscriptionChange({
      op: 'replace' as any,
      subscriptionId: 'js:1:pipeline:1',
      moduleNamespaceId: 'js:1',
      event: 'plugin/custom_event',
    })).toThrow(/subscribe.*unsubscribe/)

    expect(() => assertNativeJsPipelineListenerDispatchRequest({
      subscriptionId: ' js:1:pipeline:1',
      contextJson: '{}',
    })).toThrow(/subscriptionId/)

    expect(() => assertNativeJsPipelineListenerDispatchRequest({
      subscriptionId: 'js:1:pipeline:1',
      contextJson: '[]',
    })).toThrow(/JSON object/)
  })
})
