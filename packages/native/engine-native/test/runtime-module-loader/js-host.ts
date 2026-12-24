import { describe, expect, it, vi } from 'vitest'
import {
  createHost,
  createModuleLoadContext,
  createNativeHostJsGameStepModuleNamespaceResolver,
  createNativeHostJsJsonModuleNamespaceResolver,
  createNativeHostJsModuleEvaluator,
  createNativeJsGameStepFactoryFunction,
  createNativeJsJsonExportFunction,
  createNativeJsPipelineSubscriptionBridge,
  createNativeRuntimeAdapters,
  createNativeRuntimeModuleLoader,
  executeNativeJsGameStepCommand,
  executeNativeJsGameStepHelperCall,
} from './helpers'

describe('@quajs/engine-native runtime module loader JavaScript host bridge', () => {
  it('can evaluate native runtime modules through the host JavaScript bridge with an explicit namespace resolver', async () => {
    const { ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
    })
    const host = {
      ...createHost(),
      evaluateJsModule: vi.fn(async request => ({
        ok: true,
        moduleNamespaceId: `${request.module.packageId}:${request.module.assetName}`,
      })),
    }
    const resolved: unknown[] = []
    const adapters = createNativeRuntimeAdapters(host, {
      moduleNamespaceResolver(moduleNamespaceId, input) {
        resolved.push({ moduleNamespaceId, input })
        return { default: moduleNamespaceId, assetName: input.assetName }
      },
    })

    await expect(adapters.runtimeModuleLoader?.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).resolves.toEqual({
      default: 'runtime.chapter.native-ui:scripts/opening.js',
      assetName: 'scripts/opening.js',
    })
    expect(host.evaluateJsModule).toHaveBeenCalledWith(expect.objectContaining({
      module: expect.objectContaining({
        assetName: 'scripts/opening.js',
        code: 'export default function opening() {}',
        packageId: 'runtime.chapter.native-ui',
      }),
    }))
    expect(resolved).toEqual([
      expect.objectContaining({
        moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
      }),
    ])
  })

  it('requires native host JavaScript evaluation and a real module namespace object', async () => {
    const { ctx } = createModuleLoadContext()
    const evaluator = createNativeHostJsModuleEvaluator(createHost(), () => ({ default: undefined }))
    const loader = createNativeRuntimeModuleLoader({ evaluator })

    await expect(loader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).rejects.toThrow(/does not provide JavaScript module evaluation/)

    const failingHost = {
      ...createHost(),
      evaluateJsModule: vi.fn(async () => ({
        ok: false,
        error: {
          code: 'evaluationFailed' as const,
          message: 'JavaScript failed.',
        },
      })),
    }
    const failingLoader = createNativeRuntimeModuleLoader({
      evaluator: createNativeHostJsModuleEvaluator(failingHost, () => ({ default: undefined })),
    })
    await expect(failingLoader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).rejects.toThrow(/JavaScript failed/)

    const nonObjectHost = {
      ...createHost(),
      evaluateJsModule: vi.fn(async () => ({
        ok: true,
        moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
      })),
    }
    const nonObjectLoader = createNativeRuntimeModuleLoader({
      evaluator: createNativeHostJsModuleEvaluator(nonObjectHost, () => undefined),
    })
    await expect(nonObjectLoader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).rejects.toThrow(/did not evaluate to a module namespace object/)
  })

  it('validates JavaScript evaluation requests before calling the native host', async () => {
    const host = {
      ...createHost(),
      evaluateJsModule: vi.fn(async () => ({
        ok: true,
        moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
      })),
    }
    const evaluator = createNativeHostJsModuleEvaluator(host, () => ({ default: undefined }))

    await expect(evaluator({
      assetName: '../escape.js',
      bundleName: 'runtime.chapter.native-ui',
      bytes: new Uint8Array(),
      code: '',
      executionMode: 'sandboxed',
      kind: 'script',
      packageId: 'runtime.chapter.native-ui',
      record: {
        id: 'escape',
        assetName: '../escape.js',
      } as any,
      request: {
        module: {
          assetName: '../escape.js',
          bundleName: 'runtime.chapter.native-ui',
          packageId: 'runtime.chapter.native-ui',
          kind: 'script',
          code: '',
          bytes: [],
        },
        limits: {
          maxExecutionTimeMs: 1_000,
          maxModuleBytes: 4 * 1024 * 1024,
        },
      },
    })).rejects.toThrow(/must be package-relative/)

    expect(host.evaluateJsModule).not.toHaveBeenCalled()
  })

  it('creates JSON-safe export proxy functions over native JavaScript namespace handles', async () => {
    const host = {
      ...createHost(),
      callJsModuleExport: vi.fn(async request => ({
        ok: true,
        valueJson: JSON.stringify({
          namespace: request.moduleNamespaceId,
          exportName: request.exportName,
          args: JSON.parse(request.argsJson || '[]'),
        }),
      })),
    }

    const callDefault = createNativeJsJsonExportFunction(host, 'js:1', 'default')
    await expect(callDefault({ scene: 'opening' })).resolves.toEqual({
      namespace: 'js:1',
      exportName: 'default',
      args: [{ scene: 'opening' }],
    })

    const resolver = createNativeHostJsJsonModuleNamespaceResolver(host)
    const namespace = await resolver('js:2', {} as any, {
      ok: true,
      moduleNamespaceId: 'js:2',
    }) as Record<string, unknown>

    expect('default' in namespace).toBe(true)
    expect(typeof namespace.default).toBe('function')
    await expect((namespace.default as (...args: unknown[]) => Promise<unknown>)('hello')).resolves.toEqual({
      namespace: 'js:2',
      exportName: 'default',
      args: ['hello'],
    })
    expect(host.callJsModuleExport).toHaveBeenCalledWith({
      moduleNamespaceId: 'js:2',
      exportName: 'default',
      argsJson: '["hello"]',
    })
  })

  it('creates GameStep factories over native JavaScript step handles', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.1',
          runHandleId: `${request.moduleNamespaceId}:run:1`,
          metadataJson: JSON.stringify({
            title: JSON.parse(request.scopeJson || '{}').title,
            exportName: request.exportName,
          }),
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'showChoices' as const,
          argsJson: '[[{"id":"go","text":"Go"}]]',
        }, {
          target: 'engine' as const,
          method: 'clearChoices' as const,
          argsJson: '[]',
        }],
      })),
      resumeJsGameStepRun: vi.fn(async () => ({
        ok: true,
        commands: [],
      })),
    }

    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default')
    const steps = await factory({ title: 'Opening' })

    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({
      uuid: 'intro.1',
      metadata: {
        title: 'Opening',
        exportName: 'default',
      },
    })
    expect(typeof steps[0].run).toBe('function')

    const showChoices = vi.fn(async () => {})
    const clearChoices = vi.fn(async () => {})

    await steps[0].run({
      stepId: 'intro.1',
      previousStepId: 'intro.0',
      engine: {
        showChoices,
        clearChoices,
      },
    } as any)

    expect(host.callJsGameStepFactory).toHaveBeenCalledWith({
      moduleNamespaceId: 'js:1',
      exportName: 'default',
      scopeJson: '{"title":"Opening"}',
    })
    expect(host.callJsGameStepRun).toHaveBeenCalledWith({
      runHandleId: 'js:1:run:1',
      ctxJson: '{"stepId":"intro.1","previousStepId":"intro.0"}',
    })
    expect(showChoices).toHaveBeenCalledWith([{ id: 'go', text: 'Go' }])
    expect(clearChoices).toHaveBeenCalledWith()
  })

  it('resumes native JavaScript GameSteps through real engine waits', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.wait',
          runHandleId: `${request.moduleNamespaceId}:run:wait`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'showChoices' as const,
          argsJson: '[[{"id":"go","text":"Go"}]]',
        }],
        pendingWait: {
          resumeHandleId: 'js:resume:1',
          event: 'user/choice_select',
        },
      })),
      resumeJsGameStepRun: vi.fn(async request => request.payloadJson === '{"choiceId":"retry"}'
        ? {
            ok: true,
            pendingWait: {
              resumeHandleId: request.resumeHandleId,
              event: 'user/choice_select',
            },
          }
        : {
            ok: true,
            commands: [{
              target: 'engine' as const,
              method: 'clearChoices' as const,
              argsJson: '[]',
            }],
          }),
    }
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default')
    const [step] = await factory()
    const showChoices = vi.fn(async () => {})
    const clearChoices = vi.fn(async () => {})
    const waitFor = vi.fn()
      .mockResolvedValueOnce({ choiceId: 'retry' })
      .mockResolvedValueOnce({ choiceId: 'go' })

    await step.run({
      stepId: 'intro.wait',
      engine: {
        showChoices,
        clearChoices,
        waitFor,
      },
    } as any)

    expect(showChoices).toHaveBeenCalledWith([{ id: 'go', text: 'Go' }])
    expect(waitFor).toHaveBeenCalledTimes(2)
    expect(waitFor).toHaveBeenNthCalledWith(1, 'user/choice_select')
    expect(host.resumeJsGameStepRun).toHaveBeenNthCalledWith(1, {
      resumeHandleId: 'js:resume:1',
      payloadJson: '{"choiceId":"retry"}',
    })
    expect(host.resumeJsGameStepRun).toHaveBeenNthCalledWith(2, {
      resumeHandleId: 'js:resume:1',
      payloadJson: '{"choiceId":"go"}',
    })
    expect(clearChoices).toHaveBeenCalledTimes(1)
  })

  it('resumes native JavaScript GameSteps through real StepContext translations', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.translate',
          runHandleId: `${request.moduleNamespaceId}:run:translate`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        pendingTranslation: {
          resumeHandleId: 'js:resume:t1',
          key: 'runtime.greeting',
          optionsJson: '{"values":{"name":"Mira"}}',
        },
      })),
      resumeJsGameStepRun: vi.fn(async request => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'showDialogue' as const,
          argsJson: `[{"text":${request.payloadJson}}]`,
        }],
      })),
    }
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default')
    const [step] = await factory()
    const showDialogue = vi.fn(async () => {})
    const t = vi.fn(async () => 'Hello, Mira')

    await step.run({
      stepId: 'intro.translate',
      engine: {
        showDialogue,
        waitFor: vi.fn(),
      },
      t,
    } as any)

    expect(t).toHaveBeenCalledWith('runtime.greeting', { values: { name: 'Mira' } })
    expect(host.resumeJsGameStepRun).toHaveBeenCalledWith({
      resumeHandleId: 'js:resume:t1',
      payloadJson: '"Hello, Mira"',
    })
    expect(showDialogue).toHaveBeenCalledWith({ text: 'Hello, Mira' })
  })

  it('resumes native JavaScript GameSteps through real pipeline emits', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.pipeline',
          runHandleId: `${request.moduleNamespaceId}:run:pipeline`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        pendingPipelineEmit: {
          resumeHandleId: 'js:resume:p1',
          event: 'plugin/custom_event',
          payloadJson: '{"value":42}',
        },
      })),
      resumeJsGameStepRun: vi.fn(async () => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'clearChoices' as const,
          argsJson: '[]',
        }],
      })),
    }
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default')
    const [step] = await factory()
    const emit = vi.fn(async () => {})
    const clearChoices = vi.fn(async () => {})

    await step.run({
      stepId: 'intro.pipeline',
      engine: {
        clearChoices,
        waitFor: vi.fn(),
      },
      pipeline: { emit },
      t: vi.fn(),
    } as any)

    expect(emit).toHaveBeenCalledWith('plugin/custom_event', { value: 42 })
    expect(host.resumeJsGameStepRun).toHaveBeenCalledWith({
      resumeHandleId: 'js:resume:p1',
    })
    expect(clearChoices).toHaveBeenCalledTimes(1)
  })

  it('bridges long-lived native JavaScript pipeline listeners through the real StepContext pipeline', async () => {
    const subscription = {
      op: 'subscribe' as const,
      subscriptionId: 'js:1:pipeline:1',
      moduleNamespaceId: 'js:1',
      event: 'plugin/custom_event',
    }
    const unsubscribe = {
      ...subscription,
      op: 'unsubscribe' as const,
    }
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.listener',
          runHandleId: `${request.moduleNamespaceId}:run:listener`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        commands: [],
        pipelineSubscriptions: [subscription],
      })),
      resumeJsGameStepRun: vi.fn(async () => ({ ok: true })),
      dispatchJsPipelineListener: vi.fn(async request => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'showDialogue' as const,
          argsJson: `[{
            "text":"${JSON.parse(request.contextJson).event.payload.value}",
            "mode":"narration"
          }]`.replace(/\s+/g, ''),
        }],
        pipelineSubscriptions: [unsubscribe],
      })),
    }
    const listeners = new Map<string, Set<(context: unknown) => unknown>>()
    const pipeline = {
      on: vi.fn((event: string, listener: (context: unknown) => unknown) => {
        if (!listeners.has(event))
          listeners.set(event, new Set())
        listeners.get(event)!.add(listener)
        return pipeline
      }),
      off: vi.fn((event: string, listener: (context: unknown) => unknown) => {
        listeners.get(event)?.delete(listener)
        return pipeline
      }),
      emit: vi.fn(async (event: string, payload: unknown) => {
        const context = {
          event: {
            type: event,
            payload,
            timestamp: 123,
            id: 'evt-1',
          },
          handled: false,
          stopPropagation: false,
        }
        await Promise.all(Array.from(listeners.get(event) || []).map(listener => listener(context)))
      }),
    }
    const bridge = createNativeJsPipelineSubscriptionBridge(host)
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default', {
      pipelineSubscriptionBridge: bridge,
    })
    const [step] = await factory()
    const showDialogue = vi.fn(async () => {})

    await step.run({
      stepId: 'intro.listener',
      engine: {
        showDialogue,
        waitFor: vi.fn(),
      },
      pipeline,
      t: vi.fn(),
    } as any)

    expect(pipeline.on).toHaveBeenCalledWith('plugin/custom_event', expect.any(Function))
    await pipeline.emit('plugin/custom_event', { value: 42 })

    expect(host.dispatchJsPipelineListener).toHaveBeenCalledWith({
      subscriptionId: 'js:1:pipeline:1',
      contextJson: '{"event":{"type":"plugin/custom_event","payload":{"value":42},"timestamp":123,"id":"evt-1"},"handled":false,"stopPropagation":false}',
    })
    expect(showDialogue).toHaveBeenCalledWith({ text: '42', mode: 'narration' })
    expect(pipeline.off).toHaveBeenCalledWith('plugin/custom_event', expect.any(Function))

    await pipeline.emit('plugin/custom_event', { value: 99 })
    expect(host.dispatchJsPipelineListener).toHaveBeenCalledTimes(1)
  })

  it('fails clearly when JavaScript returns pipeline subscriptions without a TS bridge', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.listener',
          runHandleId: `${request.moduleNamespaceId}:run:listener`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        pipelineSubscriptions: [{
          op: 'subscribe' as const,
          subscriptionId: 'js:1:pipeline:1',
          moduleNamespaceId: 'js:1',
          event: 'plugin/custom_event',
        }],
      })),
      resumeJsGameStepRun: vi.fn(async () => ({ ok: true })),
    }
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default')
    const [step] = await factory()

    await expect(step.run({
      stepId: 'intro.listener',
      engine: {
        waitFor: vi.fn(),
      },
      pipeline: {
        on: vi.fn(),
        off: vi.fn(),
        emit: vi.fn(),
      },
      t: vi.fn(),
    } as any)).rejects.toThrow(/no pipeline subscription bridge/)
  })

  it('resumes native JavaScript GameSteps through registered helper modules', async () => {
    const host = {
      ...createHost(),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.helper',
          runHandleId: `${request.moduleNamespaceId}:run:helper`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
        pendingHelperCall: {
          resumeHandleId: 'js:resume:h1',
          module: '@quajs/plugin-background',
          exportName: 'setBackgroundWithEngine',
          argsJson: '["bg/opening.png",{"transition":{"type":"fade"}}]',
        },
      })),
      resumeJsGameStepRun: vi.fn(async request => ({
        ok: true,
        commands: [{
          target: 'engine' as const,
          method: 'showDialogue' as const,
          argsJson: `[{"text":${request.payloadJson}}]`,
        }],
      })),
    }
    const helper = vi.fn(async (_engine, assetName, options) => `${assetName}:${options.transition.type}`)
    const factory = createNativeJsGameStepFactoryFunction(host, 'js:1', 'default', {
      helperModules: {
        '@quajs/plugin-background': {
          setBackgroundWithEngine: helper,
        },
      },
    })
    const [step] = await factory()
    const showDialogue = vi.fn(async () => {})
    const engine = {
      showDialogue,
      waitFor: vi.fn(),
    }

    await step.run({
      stepId: 'intro.helper',
      engine,
      pipeline: { emit: vi.fn() },
      t: vi.fn(),
    } as any)

    expect(helper).toHaveBeenCalledWith(engine, 'bg/opening.png', { transition: { type: 'fade' } })
    expect(host.resumeJsGameStepRun).toHaveBeenCalledWith({
      resumeHandleId: 'js:resume:h1',
      payloadJson: '"bg/opening.png:fade"',
    })
    expect(showDialogue).toHaveBeenCalledWith({ text: 'bg/opening.png:fade' })
  })

  it('requires native JavaScript helper calls to be registered on the host side', async () => {
    await expect(executeNativeJsGameStepHelperCall({
      stepId: 'intro.helper',
      engine: {
        waitFor: vi.fn(),
      },
    } as any, {
      resumeHandleId: 'js:resume:h2',
      module: '@quajs/plugin-background',
      exportName: 'setBackgroundWithEngine',
      argsJson: '[]',
    })).rejects.toThrow(/not registered/)
  })

  it('rejects unsupported native JavaScript GameStep commands before dispatching to engine', async () => {
    const quickSave = vi.fn()
    const markRollbackBoundary = vi.fn()
    await executeNativeJsGameStepCommand({
      stepId: 'intro.1',
      engine: {
        quickSave,
        markRollbackBoundary,
      },
    } as any, {
      target: 'engine',
      method: 'quickSave',
      argsJson: '[{"name":"Before choice"}]',
    })
    await executeNativeJsGameStepCommand({
      stepId: 'intro.1',
      engine: {
        quickSave,
        markRollbackBoundary,
      },
    } as any, {
      target: 'engine',
      method: 'markRollbackBoundary',
      argsJson: '["no-rollback"]',
    })

    expect(quickSave).toHaveBeenCalledWith({ name: 'Before choice' })
    expect(markRollbackBoundary).toHaveBeenCalledWith('no-rollback')

    await expect(executeNativeJsGameStepCommand({
      stepId: 'intro.1',
      engine: {
        waitFor: vi.fn(),
      },
    } as any, {
      target: 'engine',
      method: 'waitFor' as any,
      argsJson: '["user/choice_select"]',
    })).rejects.toThrow(/allowlisted/)
  })

  it('installs a native GameStep script module loader when the host supports the bridge', async () => {
    const { ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
    })
    const host = {
      ...createHost(),
      evaluateJsModule: vi.fn(async request => ({
        ok: true,
        moduleNamespaceId: `${request.module.packageId}:${request.module.assetName}`,
      })),
      callJsGameStepFactory: vi.fn(async request => ({
        ok: true,
        steps: [{
          uuid: 'intro.1',
          runHandleId: `${request.moduleNamespaceId}:run:1`,
        }],
      })),
      callJsGameStepRun: vi.fn(async () => ({
        ok: true,
      })),
      resumeJsGameStepRun: vi.fn(async () => ({
        ok: true,
      })),
    }
    const adapters = createNativeRuntimeAdapters(host)

    expect(adapters.runtimeModuleLoader?.loadEnginePluginModule).toBeUndefined()
    expect(adapters.runtimeModuleLoader?.loadSceneModule).toBeUndefined()
    expect(adapters.runtimeModuleLoader?.loadStoreMigrationModule).toBeUndefined()

    const loaded = await adapters.runtimeModuleLoader?.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)
    const steps = await loaded?.default?.({ route: 'main' })

    expect(steps?.map(step => step.uuid)).toEqual(['intro.1'])
    expect(host.evaluateJsModule).toHaveBeenCalled()
    expect(host.callJsGameStepFactory).toHaveBeenCalledWith({
      moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
      exportName: 'default',
      scopeJson: '{"route":"main"}',
    })
  })

  it('keeps the GameStep namespace resolver scoped to script modules', async () => {
    const resolver = createNativeHostJsGameStepModuleNamespaceResolver({
      callJsGameStepFactory: vi.fn(),
      callJsGameStepRun: vi.fn(),
      resumeJsGameStepRun: vi.fn(),
    })

    expect(() => resolver('js:1', {
      kind: 'engine-plugin',
    } as any, {
      ok: true,
      moduleNamespaceId: 'js:1',
    })).toThrow(/only load script modules/)
  })
})
