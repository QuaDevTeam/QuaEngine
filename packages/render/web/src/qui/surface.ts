import type { AssetType, QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { NativeUiSurfaceEmbedProjection } from '@quajs/quaui/runtime'
import type { DomEmbedBinding, DomEmbedMountContext } from '@quajs/quaui/web'
import { createDomSurface } from '@quajs/quaui/web'
import { RenderToLogicEvents } from '@quajs/render-core'
import { runtimePackageCandidatesFromMetadata, WebAssetUrlHandle } from '../assets'

export interface QuiWebSurfaceOptions {
  container: HTMLElement
  pipeline: Pipeline
  assets?: QuaAssets
  elementId: string
  embeds?: Readonly<Record<string, DomEmbedBinding>>
  resolveEmbed?: (embed: Readonly<NativeUiSurfaceEmbedProjection>, context: DomEmbedMountContext) => DomEmbedBinding | undefined
}

/** Bind a QuaUI DOM surface to the engine's pipeline and package-aware assets. */
export function createQuiWebSurface(options: QuiWebSurfaceOptions) {
  const { assets, container, embeds, elementId, pipeline, resolveEmbed } = options
  const report = (error: unknown) => {
    void pipeline.emit('render/error', { message: String(error), source: 'qui', error })
  }
  const surface = createDomSurface({
    container,
    embeds,
    resolveEmbed,
    onError: report,
    onIntent(intent) {
      const payload = { ...intent.metadata, elementId, action: intent.action, choiceId: intent.choiceId }
      void pipeline.emit(intent.event === 'choice/select' ? RenderToLogicEvents.USER_CHOICE_SELECT : intent.event, payload).catch(report)
    },
    acquireAsset(image, provenance, revision, onChange) {
      const handle = new WebAssetUrlHandle({
        getAssets: () => assets,
        getType: () => image.assetType as AssetType,
        getName: () => image.assetName,
        getTargetPackageId: () => runtimePackageCandidatesFromMetadata(provenance && { ...provenance }),
        getRevision: () => revision,
        onChange: state => onChange(state.url, state.error),
      })
      void handle.load()
      return handle
    },
  })
  const scroll = (context: { event: { payload: unknown } }) => {
    const payload = context.event.payload as { elementId?: string, nodeId?: string, edge?: string }
    if (payload.elementId === elementId && payload.nodeId && (payload.edge === 'start' || payload.edge === 'end'))
      surface.scrollToEdge(payload.nodeId, payload.edge)
  }
  pipeline.on('native-ui/scroll', scroll)
  assets?.on('asset:changed', surface.refreshAssets)
  return {
    update: surface.update,
    setEmbed: surface.setEmbed,
    clearEmbeds: surface.clearEmbeds,
    dispose() {
      pipeline.off('native-ui/scroll', scroll)
      assets?.off('asset:changed', surface.refreshAssets)
      surface.dispose()
    },
  }
}
