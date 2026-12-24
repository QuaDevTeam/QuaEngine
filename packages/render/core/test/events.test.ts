import { Pipeline } from '@quajs/pipeline'
import { describe, expect, it, vi } from 'vitest'
import {
  compareOverlayStackPlacement,
  compareUiOverlayStackPlacement,
  createFlowControlProjection,
  createViewLayoutProjection,
  DEFAULT_OVERLAY_STACK_PRIORITIES,
  DEFAULT_UI_OVERLAY_Z_INDEXES,
  easeProgress,
  emitLogicToRender,
  emitRenderToLogic,
  getUiOverlaySurfaceProjection,
  getUiSceneSurfaceProjection,
  LogicToRenderEvents,
  onLogicToRender,
  onRenderToLogic,
  projectAudioProjection,
  RendererPluginHost,
  RenderToLogicEvents,
  resolveActiveUiSceneProjection,
  resolveOverlayStackPlacement,
  uiOverlayIsInteractive,
  uiOverlayIsRenderOnly,
  uiOverlayIsVisible,
  uiOverlayRenderMode,
  uiSceneAllowsDefaultChrome,
  uiSceneAllowsDialogueChrome,
  uiSceneAllowsHudChrome,
  uiSceneIsInteractive,
  uiSceneIsRenderOnly,
  uiSceneRenderMode,
  waitForPipelineEvent,
} from '../src'

describe('render-core event contracts', () => {
  it('projects animation tracks onto outgoing BGM projections', () => {
    const projected = projectAudioProjection<any>({
      plugins: {
        audio: {
          buses: {},
          bgmOutgoing: [
            {
              id: 'bgm-old',
              kind: 'bgm',
              assetKey: 'bgm/old.ogg',
              state: 'stopping',
              gainDb: -80,
            },
          ],
          voices: [],
          sfx: [],
          ambients: [],
        },
      },
      animations: [
        {
          id: 'fade-old-bgm',
          state: 'running',
          startedAt: 0,
          duration: 1000,
          playbackRate: 1,
          resolvedTracks: [
            {
              target: 'audioTrack:bgm-old',
              property: 'gainDb',
              keyframes: [
                { at: 0, value: -80 },
                { at: 1000, value: -12 },
              ],
            },
          ],
        },
      ],
    } as any, 1000)

    expect(projected?.bgmOutgoing[0].gainDb).toBe(-12)
  })

  it('normalizes project layout presets for aspect-interval rendering', () => {
    expect(createViewLayoutProjection('landscape')).toEqual(expect.objectContaining({
      orientation: 'landscape',
      width: 1920,
      height: 1080,
      aspectRatio: 16 / 9,
      minAspectRatio: 16 / 10,
      maxAspectRatio: 16 / 9,
    }))

    expect(createViewLayoutProjection('portrait')).toEqual(expect.objectContaining({
      orientation: 'portrait',
      width: 1080,
      height: 2340,
      aspectRatio: 9 / 19.5,
      minAspectRatio: 9 / 21,
      maxAspectRatio: 9 / 16,
    }))

    expect(createViewLayoutProjection({
      preset: 'landscape',
      aspectRatio: 2,
    }).aspectRatio).toBe(16 / 9)

    expect(createViewLayoutProjection({
      preset: 'portrait',
      aspectRatio: 0.3,
    }).aspectRatio).toBe(9 / 21)

    expect(createViewLayoutProjection({
      preset: 'landscape',
      orientation: 'portrait',
    }).orientation).toBe('landscape')
  })

  it('accepts background composition payloads for layered projection', () => {
    const background = {
      mode: 'layered' as const,
      fit: 'cover' as const,
      origin: 'center center',
      composition: {
        isolation: true,
        filter: { brightness: 1.1 },
      },
      layers: [{
        id: 'fog',
        assetName: 'fog.png',
        fit: 'cover' as const,
        width: '100%',
        height: '100%',
        composition: {
          blendMode: 'screen',
          filter: { blur: 4, hueRotate: 12 },
          mask: { assetName: 'fog-mask.png', mode: 'alpha' },
        },
      }],
    }

    expect(background.layers[0].composition.mask.assetName).toBe('fog-mask.png')
  })

  it('resolves active UI scene chrome policy from projection metadata', () => {
    const active = resolveActiveUiSceneProjection({
      gameMenu: {
        scene: {
          id: 'game:menu',
          presentation: 'overlay',
          overlay: {
            defaultChrome: false,
          },
        },
      },
      settings: {
        scene: {
          id: 'system:settings',
          presentation: 'scene',
          overlay: {
            hideHud: true,
            hideDialogue: true,
          },
        },
      },
    })

    expect(active?.id).toBe('system:settings')
    expect(uiSceneAllowsDefaultChrome(active)).toBe(true)
    expect(uiSceneAllowsHudChrome(active)).toBe(false)
    expect(uiSceneAllowsDialogueChrome(active)).toBe(false)
    expect(uiSceneAllowsDefaultChrome({ id: 'bare' })).toBe(true)
    expect(uiSceneAllowsDefaultChrome({
      id: 'chrome-free',
      overlay: { defaultChrome: false },
    })).toBe(false)
  })

  it('resolves render-only UI overlay surface metadata', () => {
    const renderOnly = {
      renderMode: 'render-only' as const,
      surface: {
        key: 'fx/rain-canvas',
        props: { density: 0.7 },
      },
    }

    expect(uiOverlayRenderMode(renderOnly)).toBe('render-only')
    expect(uiOverlayIsRenderOnly(renderOnly)).toBe(true)
    expect(uiOverlayIsVisible(renderOnly)).toBe(true)
    expect(uiOverlayIsInteractive(renderOnly)).toBe(false)
    expect(uiOverlayIsInteractive({ ...renderOnly, interactive: true })).toBe(true)
    expect(uiOverlayIsVisible({ ...renderOnly, visible: false } as any)).toBe(false)
    expect(uiOverlayIsInteractive({ ...renderOnly, visible: false, interactive: true } as any)).toBe(false)
    expect(getUiOverlaySurfaceProjection(renderOnly)?.key).toBe('fx/rain-canvas')
    expect(uiOverlayRenderMode({})).toBe('ui')
    expect(uiOverlayIsInteractive({})).toBe(true)
    expect(getUiOverlaySurfaceProjection({ surface: { key: '   ' } } as any)).toBeUndefined()
  })

  it('resolves render-only UI scene surface metadata', () => {
    const renderOnlyScene = {
      id: 'system:rain',
      presentation: 'scene' as const,
      renderMode: 'render-only' as const,
      interactive: false,
      surface: {
        key: 'fx/rain-canvas',
        props: { density: 0.7 },
      },
    }
    const overlay = {
      scene: renderOnlyScene,
    }

    expect(uiSceneRenderMode(renderOnlyScene)).toBe('render-only')
    expect(uiSceneIsRenderOnly(renderOnlyScene)).toBe(true)
    expect(uiSceneIsInteractive(renderOnlyScene)).toBe(false)
    expect(uiSceneAllowsDefaultChrome(renderOnlyScene)).toBe(false)
    expect(getUiSceneSurfaceProjection(renderOnlyScene)?.key).toBe('fx/rain-canvas')
    expect(uiOverlayRenderMode(overlay)).toBe('render-only')
    expect(uiOverlayIsRenderOnly(overlay)).toBe(true)
    expect(uiOverlayIsInteractive(overlay)).toBe(false)
    expect(getUiOverlaySurfaceProjection(overlay)?.key).toBe('fx/rain-canvas')
    expect(uiOverlayIsInteractive({
      interactive: true,
      surface: { key: 'overlay/fx' },
      scene: renderOnlyScene,
    })).toBe(false)
    expect(uiOverlayIsInteractive({
      scene: {
        ...renderOnlyScene,
        interactive: true,
      },
    })).toBe(true)
    expect(getUiOverlaySurfaceProjection({
      surface: { key: 'overlay/fx' },
      scene: renderOnlyScene,
    })?.key).toBe('fx/rain-canvas')
  })

  it('resolves built-in, custom, and invalid overlay stack placement', () => {
    expect(resolveOverlayStackPlacement({ overlayStack: 'toast', zIndex: 2 })).toEqual({
      overlayStack: 'toast',
      stackPriority: DEFAULT_OVERLAY_STACK_PRIORITIES.toast,
      zIndex: 2,
      effectiveZIndex: DEFAULT_OVERLAY_STACK_PRIORITIES.toast * 1_000_000 + 2,
    })

    expect(resolveOverlayStackPlacement({ overlayStack: 'system', stackPriority: 250, zIndex: 4 })).toMatchObject({
      overlayStack: 'system',
      stackPriority: 250,
      zIndex: 4,
    })

    expect(resolveOverlayStackPlacement({ overlayStack: 'custom' })).toMatchObject({
      overlayStack: 'custom',
      stackPriority: DEFAULT_OVERLAY_STACK_PRIORITIES.overlay,
      zIndex: 0,
    })

    expect(resolveOverlayStackPlacement({ overlayStack: '  ', stackPriority: Number.NaN, zIndex: Number.POSITIVE_INFINITY })).toMatchObject({
      overlayStack: 'overlay',
      stackPriority: DEFAULT_OVERLAY_STACK_PRIORITIES.overlay,
      zIndex: 0,
    })
  })

  it('sorts overlay placement by stack priority, stack-local zIndex, and stable id', () => {
    const entries = [
      ['settings', { zIndex: DEFAULT_UI_OVERLAY_Z_INDEXES.settings }],
      ['toast', { overlayStack: 'toast', zIndex: 0 }],
      ['custom', { overlayStack: 'custom', stackPriority: 150, zIndex: 1 }],
      ['menu', { overlayStack: 'overlay', zIndex: 10 }],
      ['backlog', { overlayStack: 'overlay', zIndex: DEFAULT_UI_OVERLAY_Z_INDEXES.backlog }],
      ['hud', { overlayStack: 'hud', zIndex: 999 }],
    ] as const

    expect([...entries].sort(compareUiOverlayStackPlacement).map(([id]) => id)).toEqual([
      'hud',
      'menu',
      'backlog',
      'settings',
      'custom',
      'toast',
    ])

    expect(compareOverlayStackPlacement(
      { overlayStack: 'overlay', zIndex: 999 },
      { overlayStack: 'modal', zIndex: -999 },
    )).toBeLessThan(0)
    expect(compareOverlayStackPlacement(
      { overlayStack: 'overlay', zIndex: 1 },
      { overlayStack: 'overlay', zIndex: 1 },
      'a',
      'b',
    )).toBeLessThan(0)
  })

  it('normalizes common animation timing function aliases', () => {
    expect(easeProgress(0.5, 'easeOutCubic')).toBeCloseTo(easeProgress(0.5, 'cubic-out'))
    expect(easeProgress(0.5, 'easeInOutCubic')).toBeCloseTo(easeProgress(0.5, 'cubic-in-out'))
    expect(easeProgress(0.5, 'cubic-bezier(0.2, 0, 0, 1)')).toBeGreaterThan(0)
  })

  it('resolves active UI scenes from the topmost overlay placement', () => {
    const topScene = resolveActiveUiSceneProjection({
      menu: {
        zIndex: 10,
        scene: { id: 'game:menu', presentation: 'overlay' },
      },
      settings: {
        zIndex: 60,
        scene: { id: 'system:settings', presentation: 'scene' },
      },
      confirm: {
        overlayStack: 'modal',
        zIndex: 0,
        scene: { id: 'system:confirm', presentation: 'overlay' },
      },
    })
    expect(topScene?.id).toBe('system:confirm')

    const samePlacementScene = resolveActiveUiSceneProjection({
      a: {
        zIndex: 1,
        scene: { id: 'overlay:a', presentation: 'overlay' },
      },
      b: {
        zIndex: 1,
        scene: { id: 'scene:b', presentation: 'scene' },
      },
    })
    expect(samePlacementScene?.id).toBe('scene:b')

    const defaultedScene = resolveActiveUiSceneProjection({
      menu: {
        zIndex: 10,
        scene: { id: 'game:menu', presentation: 'overlay' },
      },
      confirm: {
        scene: { id: 'system:confirm', presentation: 'overlay' },
      },
    }, elementId => elementId === 'confirm' ? { overlayStack: 'modal' } : {})
    expect(defaultedScene?.id).toBe('system:confirm')

    const hiddenTopScene = resolveActiveUiSceneProjection({
      visible: {
        zIndex: 1,
        scene: { id: 'system:visible', presentation: 'overlay' },
      },
      hidden: {
        visible: false,
        zIndex: 999,
        scene: {
          id: 'system:hidden',
          presentation: 'scene',
          renderMode: 'render-only',
        },
      } as any,
    })
    expect(hiddenTopScene?.id).toBe('system:visible')
  })

  it('dispatches typed logic-to-render events through @quajs/pipeline', async () => {
    const pipeline = new Pipeline()
    const handler = vi.fn()
    const off = onLogicToRender(pipeline, LogicToRenderEvents.DIALOGUE_SHOW, handler)

    await emitLogicToRender(pipeline, LogicToRenderEvents.DIALOGUE_SHOW, {
      characterId: 'Alice',
      characterName: 'Alice',
      avatar: { type: 'characters', name: 'alice/avatar.png' },
      text: 'Hello',
    })
    off()
    await emitLogicToRender(pipeline, LogicToRenderEvents.DIALOGUE_SHOW, {
      text: 'Ignored',
    })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({
      avatar: { type: 'characters', name: 'alice/avatar.png' },
      text: 'Hello',
    }), expect.any(Object))
  })

  it('dispatches typed render-to-logic intent events through @quajs/pipeline', async () => {
    const pipeline = new Pipeline()
    const handler = vi.fn()
    onRenderToLogic(pipeline, RenderToLogicEvents.USER_CHOICE_SELECT, handler)

    await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_CHOICE_SELECT, { choiceId: 'yes' })

    expect(handler).toHaveBeenCalledWith({ choiceId: 'yes' }, expect.any(Object))
  })

  it('dispatches semantic renderer input commands before built-in intents', async () => {
    const pipeline = new Pipeline()
    const commands: unknown[] = []
    onRenderToLogic(pipeline, RenderToLogicEvents.USER_INPUT_COMMAND, payload => commands.push(payload))

    await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_INPUT_COMMAND, {
      command: 'advance',
      device: 'keyboard',
      source: 'keyboard:Enter',
      pressed: true,
      timestamp: 123,
      metadata: { code: 'Enter' },
    })

    expect(commands).toEqual([expect.objectContaining({
      command: 'advance',
      device: 'keyboard',
      source: 'keyboard:Enter',
    })])
  })

  it('dispatches renderer text input projection events through @quajs/pipeline', async () => {
    const pipeline = new Pipeline()
    const textInputs: unknown[] = []
    onRenderToLogic(pipeline, RenderToLogicEvents.USER_TEXT_INPUT, payload => textInputs.push(payload))

    await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_TEXT_INPUT, {
      phase: 'preedit',
      source: 'ime',
      text: '候補',
      cursorStart: 0,
      cursorEnd: 1,
      timestamp: 456,
      metadata: { textByteCount: 6 },
    })

    expect(textInputs).toEqual([expect.objectContaining({
      phase: 'preedit',
      source: 'ime',
      text: '候補',
      cursorStart: 0,
      cursorEnd: 1,
    })])
  })

  it('normalizes renderer errors through the shared render-to-logic channel', async () => {
    const pipeline = new Pipeline()
    const errors: unknown[] = []
    onRenderToLogic(pipeline, RenderToLogicEvents.RENDER_ERROR, payload => errors.push(payload))

    await emitRenderToLogic(pipeline, RenderToLogicEvents.RENDER_ERROR, {
      message: 'Layer failed',
      source: 'renderer',
      phase: 'layer:render',
      error: { message: 'boom' },
      recoverable: true,
    })

    expect(errors).toEqual([expect.objectContaining({
      message: 'Layer failed',
      source: 'renderer',
      phase: 'layer:render',
      recoverable: true,
    })])
  })

  it('waits for matching pipeline events, timeout, and cancellation', async () => {
    const pipeline = new Pipeline()

    const wait = waitForPipelineEvent(
      pipeline,
      RenderToLogicEvents.USER_CLICK,
      payload => payload.target === 'stage',
      { timeout: 1000 },
    )
    await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_CLICK, { target: 'dialogue' })
    await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_CLICK, { target: 'stage', x: 1 })

    await expect(wait).resolves.toEqual({ target: 'stage', x: 1 })
    await expect(waitForPipelineEvent(pipeline, RenderToLogicEvents.USER_ADVANCE, undefined, { timeout: 1 }))
      .rejects
      .toThrow('Timed out waiting for pipeline event')

    const controller = new AbortController()
    const cancelled = waitForPipelineEvent(pipeline, RenderToLogicEvents.USER_ADVANCE, undefined, {
      signal: controller.signal,
    })
    controller.abort()

    await expect(cancelled).rejects.toThrow('cancelled')
  })

  it('runs renderer plugins through pipeline helpers without creating another bus', async () => {
    const pipeline = new Pipeline()
    const refresh = vi.fn()
    const host = new RendererPluginHost([{
      name: 'probe',
      setup(context) {
        context.addDisposer(context.onLogicToRender(LogicToRenderEvents.VIEW_UPDATE, () => context.refresh()))
      },
    }])

    await host.init({
      getPipeline: () => pipeline,
      getViewState: () => ({
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 0, unlocked: false } },
      }),
      refresh,
      emitRenderToLogic: (type, payload) => emitRenderToLogic(pipeline, type as any, payload as any),
      onLogicToRender: (type, handler) => onLogicToRender(pipeline, type as any, handler as any),
      onRenderToLogic: (type, handler) => onRenderToLogic(pipeline, type as any, handler as any),
    })

    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 1, unlocked: true } },
      },
    })

    expect(refresh).toHaveBeenCalledTimes(1)
    await host.destroy()
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 2, unlocked: true } },
      },
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('reports renderer plugin setup failures and keeps healthy plugins active', async () => {
    const pipeline = new Pipeline()
    const reportError = vi.fn(async () => {})
    const failedDisposer = vi.fn()
    const failedDestroy = vi.fn()
    const healthySetup = vi.fn()
    const healthyDestroy = vi.fn()
    const host = new RendererPluginHost([{
      name: 'broken-plugin',
      setup(context) {
        context.addDisposer(failedDisposer)
        throw new Error('plugin setup failed')
      },
      destroy: failedDestroy,
    }, {
      name: 'healthy-plugin',
      setup: healthySetup,
      destroy: healthyDestroy,
    }])

    await expect(host.init({
      getPipeline: () => pipeline,
      getViewState: () => ({
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 0, unlocked: false } },
      }),
      refresh: vi.fn(),
      emitRenderToLogic: (type, payload) => emitRenderToLogic(pipeline, type as any, payload as any),
      onLogicToRender: (type, handler) => onLogicToRender(pipeline, type as any, handler as any),
      onRenderToLogic: (type, handler) => onRenderToLogic(pipeline, type as any, handler as any),
      reportError,
    })).resolves.toBeUndefined()

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({
      phase: 'renderer-plugin:setup',
      pluginName: 'broken-plugin',
    }))
    expect(failedDisposer).toHaveBeenCalledTimes(1)
    expect(healthySetup).toHaveBeenCalledTimes(1)

    await host.destroy()

    expect(failedDestroy).not.toHaveBeenCalled()
    expect(failedDisposer).toHaveBeenCalledTimes(1)
    expect(healthyDestroy).toHaveBeenCalledTimes(1)
  })

  it('releases only the interrupted setup when the host restarts before it finished', async () => {
    const log: string[] = []
    const pending: Array<() => void> = []
    let attempt = 0
    const host = new RendererPluginHost([
      {
        name: 'slow',
        async setup(context) {
          const id = ++attempt
          context.addDisposer(() => log.push(`early:${id}`))
          await new Promise<void>(resolve => pending.push(resolve))
          context.addDisposer(() => log.push(`late:${id}`))
        },
        destroy: () => { log.push('slow:destroy') },
      },
      { name: 'next', setup: () => { log.push('next:setup') } },
    ])
    const context = {} as Parameters<RendererPluginHost['init']>[0]

    const interrupted = host.init(context)
    await host.destroy()
    expect(log).toEqual(['early:1'])

    const restarted = host.init(context)
    pending[0]()
    await interrupted
    expect(log).toEqual(['early:1', 'late:1', 'slow:destroy'])

    pending[1]()
    await restarted
    expect(log).toEqual(['early:1', 'late:1', 'slow:destroy', 'next:setup'])

    await host.destroy()
    expect(log).toEqual(['early:1', 'late:1', 'slow:destroy', 'next:setup', 'late:2', 'early:2', 'slow:destroy'])
  })

  it('reports renderer plugin event handler failures without recursively reporting error-channel failures', async () => {
    const pipeline = new Pipeline()
    const reportError = vi.fn(async () => {})
    const host = new RendererPluginHost([{
      name: 'event-plugin',
      setup(context) {
        context.addDisposer(context.onLogicToRender(LogicToRenderEvents.VIEW_UPDATE, () => {
          throw new Error('handler failed')
        }))
        context.addDisposer(context.onRenderToLogic(RenderToLogicEvents.RENDER_ERROR, () => {
          throw new Error('error handler failed')
        }))
      },
    }])

    await host.init({
      getPipeline: () => pipeline,
      getViewState: () => ({
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 0, unlocked: false } },
      }),
      refresh: vi.fn(),
      emitRenderToLogic: (type, payload) => emitRenderToLogic(pipeline, type as any, payload as any),
      onLogicToRender: (type, handler) => onLogicToRender(pipeline, type as any, handler as any),
      onRenderToLogic: (type, handler) => onRenderToLogic(pipeline, type as any, handler as any),
      reportError,
    })

    await expect(emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        layout: createViewLayoutProjection(),
        characters: [],
        dialogue: { visible: false, text: '' },
        choices: [],
        ui: { visible: true },
        flowControl: createFlowControlProjection(),
        effects: [],
        animations: [],
        plugins: { audio: { revision: 1, unlocked: true } },
      },
    })).resolves.toBeUndefined()

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({
      phase: 'renderer-plugin:on-logic-to-render',
      pluginName: 'event-plugin',
      metadata: { event: LogicToRenderEvents.VIEW_UPDATE },
    }))
    await emitRenderToLogic(pipeline, RenderToLogicEvents.RENDER_ERROR, {
      message: 'existing renderer error',
      source: 'renderer',
    })
    expect(reportError).toHaveBeenCalledTimes(1)
    await host.destroy()
  })

  it('binds global timers so strict browser WebIDL timer brand checks do not throw Illegal invocation', async () => {
    const originalSetTimeout = globalThis.setTimeout
    const originalClearTimeout = globalThis.clearTimeout
    const strictSetTimeout = function (this: unknown, handler: (...args: unknown[]) => void, timeout?: number) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation')
      }
      return originalSetTimeout(handler, timeout)
    }
    const strictClearTimeout = function (this: unknown, id?: ReturnType<typeof setTimeout>) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation')
      }
      return originalClearTimeout(id)
    }

    globalThis.setTimeout = strictSetTimeout as typeof globalThis.setTimeout
    globalThis.clearTimeout = strictClearTimeout as typeof globalThis.clearTimeout
    try {
      const pipeline = new Pipeline()
      const waiting = waitForPipelineEvent(pipeline, RenderToLogicEvents.RENDER_ERROR, undefined, { timeout: 500 })
      await emitRenderToLogic(pipeline, RenderToLogicEvents.RENDER_ERROR, {
        message: 'timer brand check event',
        source: 'renderer',
      })
      await expect(waiting).resolves.toMatchObject({ message: 'timer brand check event' })
    }
    finally {
      globalThis.setTimeout = originalSetTimeout
      globalThis.clearTimeout = originalClearTimeout
    }
  })
})
