import type { NativeJsPipelineBridge, NativeRendererEngineViewProjection } from '@quajs/engine-native'
import type { NativeRendererIntent } from '@quajs/native-contracts'
import { createMemoryAssetsAdapter } from '@quajs/assets-memory'
import { clearCharacterRuntime, configureCharacterRuntime, resolveCharacterRef } from '@quajs/character'
import { collectUpcomingAssetHints, LogicToRenderEvents, QuaEngine } from '@quajs/engine'
import { emitNativeRendererIntentToPipeline, installNativeJsPipelineBridge, installNativeProductInput } from '@quajs/engine-native'
import { parseNativeRendererIntentPayload } from '@quajs/native-contracts'
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'
import { resolveNativeProductStorage } from '@quajs/store-native'
import { DEMO_NATIVE_STARTUP, DEMO_OPENING_ENABLED, GAME_TITLE, TITLE_BACKGROUND } from '../../game/config'
import { createDemoEngineRuntime, DEMO_TEXT_FACE, DEMO_TITLE_FACE } from '../../game/runtime-shared'
import arrival from '../../game/scenes/prologue-arrival.qs'
import { createDemoSettingsStorage } from '../../game/settings-storage'
import { TITLE_REVEAL_MS } from '../../game/ui/loading'
import { createDemoUiSession } from '../../game/ui/session'
import { installAudioOutputs, OUTPUTS_CHANGED, SELECT_OUTPUT } from './audio-outputs'
import { projectDemoNativeView } from './presentation'

export type DemoNativeSession = Awaited<ReturnType<typeof createDemoNativeSession>>
export async function createDemoNativeSession() {
  QuaEngine.resetInstance()
  const loading = new AssetLoadingPlugin({ nativeStartup: DEMO_NATIVE_STARTUP })
  const storage = resolveNativeProductStorage('call-me-tomorrow-saves')
  const runtime = await createDemoEngineRuntime({
    deferFonts: true,
    plugins: [loading],
    engine: {
      project: {
        name: 'Call Me Again Tomorrow Demo',
        bundleId: 'dev.quajs.demo.callmetomorrow',
        version: '0.1.0',
      },
      layout: 'landscape',
      assets: { adapter: createMemoryAssetsAdapter(), locale: 'default', enableCache: false },
      store: storage ? { storage: storage.store } : undefined,
      flowControl: { skipMode: 'read' },
      dialogue: {
        typewriter: { enabled: true, charactersPerSecond: 36, revealOnAdvance: true },
      },
    },
    settingsStorage: storage && createDemoSettingsStorage(storage),
    systemLocale: 'zh-cn',
  })
  await runtime.fonts.registerFonts([DEMO_TITLE_FACE])
  configureCharacterRuntime({ engine: runtime.engine, waitForAdvance: true })
  const openingAssetHints = collectUpcomingAssetHints(await arrival())

  const ui = await createDemoUiSession(runtime, true)
  let destroyed = false
  let revealingTitle = false
  let finishReveal: (() => void) | undefined
  let startupError: string | undefined
  // Do not await GPU work in bootstrap: the host must return to its frame loop
  // to render the loading scene and service the preparation request.
  const startup = loading.prepareRenderer(GAME_TITLE, [
    { assetType: 'images', assetName: TITLE_BACKGROUND },
  ], async ({ presented }) => {
    revealingTitle = presented && !DEMO_OPENING_ENABLED && !runtime.editorPreview
    await runtime.fonts.registerFonts([DEMO_TEXT_FACE])
    await ui.startOpening()
    if (revealingTitle && !destroyed) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, TITLE_REVEAL_MS)
        finishReveal = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      finishReveal = undefined
      revealingTitle = false
    }
  }).catch((error) => {
    if (!destroyed)
      startupError = String(error)
  })
  const pipeline = runtime.engine.getPipeline()
  const outputs = installAudioOutputs(runtime.engine)
  const disposeInput = installNativeProductInput(runtime.engine, pipeline)
  return {
    connectPipelineBridge(bridge: NativeJsPipelineBridge) {
      const projected: NativeJsPipelineBridge = {
        emit(event, payload) {
          const record = payload as Record<string, unknown> | undefined
          bridge.emit(event, event === LogicToRenderEvents.VIEW_UPDATE && record?.view
            ? { ...record, view: projectDemoNativeView(record.view as NativeRendererEngineViewProjection, revealingTitle) }
            : payload)
        },
      }
      const dispose = installNativeJsPipelineBridge(projected, pipeline, {
        initialView: runtime.engine.getViewState(),
        assetPreload: { resolveCharacter: hint => resolveCharacterRef(hint.name).getSpriteAssets(hint) },
      })
      void pipeline.emit('assets/preload', { hints: openingAssetHints })
      const listeners = ['app/quit', SELECT_OUTPUT, ...(runtime.editorPreview ? ['editor/preview/response', 'editor/preview/error'] : [])].map((event) => {
        const handler = (context: { event: { payload: unknown } }) => bridge.emit(event, context.event.payload)
        pipeline.on(event, handler)
        return () => pipeline.off(event, handler)
      })
      outputs.connect()
      return () => {
        dispose()
        listeners.forEach(fn => fn())
      }
    },
    async dispatchIntent(intent: NativeRendererIntent) {
      if (intent.type === OUTPUTS_CHANGED) {
        await pipeline.emit(intent.type, parseNativeRendererIntentPayload(intent))
        return
      }
      if (intent.type === 'ui/intent' || (intent.type === 'editor/preview/request' && runtime.editorPreview)) {
        await pipeline.emit(intent.type, parseNativeRendererIntentPayload(intent))
        return
      }
      await emitNativeRendererIntentToPipeline(pipeline, intent)
    },
    getInteractionDiagnostics: () => ({ ...ui.getInteractionDiagnostics(), ...(loading.getProjection()?.visible ? { screen: 'loading' } : {}), ...(startupError ? { error: startupError } : {}) }),
    async destroy() {
      destroyed = true
      finishReveal?.()
      outputs.dispose()
      disposeInput()
      ui.dispose()
      runtime.editorPreview?.dispose()
      clearCharacterRuntime()
      await runtime.engine.destroy()
      await startup
      QuaEngine.resetInstance()
    },
  }
}
