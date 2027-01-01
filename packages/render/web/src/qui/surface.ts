import type { AssetType, QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { NativeUiSurfaceEmbedProjection } from '@quajs/quaui/runtime'
import type { DomEmbedBinding, DomEmbedMountContext, DomPointer } from '@quajs/quaui/web'
import { isAssetAffectedByChange } from '@quajs/assets'
import { createDomSurface } from '@quajs/quaui/web'
import { RenderToLogicEvents } from '@quajs/render-core'
import { bindWebVideoElementSource, detachWebVideoElementSource, isQuaLixAssetUrl, runtimePackageCandidatesFromMetadata, subscribeWebAssetChanges, WebAssetUrlHandle } from '../assets'
import { observeStagePixelRatio } from '../layout'

export interface QuiWebSurfaceOptions {
  container: HTMLElement
  pipeline: Pipeline
  assets?: QuaAssets
  elementId: string
  surfaceKey?: string
  /** Host-owned address when several windows share one pipeline. */
  windowId?: string
  /** Shared by surfaces that nodes can be dragged between. */
  pointer?: DomPointer
  embeds?: Readonly<Record<string, DomEmbedBinding>>
  resolveEmbed?: (embed: Readonly<NativeUiSurfaceEmbedProjection>, context: DomEmbedMountContext) => DomEmbedBinding | undefined
}

/** Bind a QuaUI DOM surface to the engine's pipeline and package-aware assets. */
export function createQuiWebSurface(options: QuiWebSurfaceOptions) {
  const { assets, container, embeds, elementId, pipeline, pointer, resolveEmbed, surfaceKey, windowId } = options
  const report = (error: unknown) => {
    void pipeline.emit('render/error', { message: String(error), source: 'qui', error })
  }
  const surface = createDomSurface({
    container,
    pointer,
    embeds,
    resolveEmbed,
    onError: report,
    onIntent(intent) {
      const metadata = intent.metadata ? { ...intent.metadata } : undefined
      if (metadata) {
        delete metadata.windowId
      }
      const payload = {
        ...(metadata || {}),
        ...(windowId === undefined ? {} : { windowId }),
        ...(surfaceKey ? { surfaceKey } : {}),
        elementId,
        action: intent.action,
        choiceId: intent.choiceId,
      }
      void pipeline.emit(intent.event === 'choice/select' ? RenderToLogicEvents.USER_CHOICE_SELECT : intent.event, payload).catch(report)
    },
    acquireAsset(image, provenance, _revision, onChange) {
      const type = image.assetType as AssetType
      const handle = new WebAssetUrlHandle({
        getAssets: () => assets,
        getType: () => type,
        getName: () => image.assetName,
        getTargetPackageId: () => runtimePackageCandidatesFromMetadata(provenance && { ...provenance }),
        onChange: state => onChange(state.url, state.error),
      })
      // Mounting a second pack must not clear a still-visible image from
      // another pack. Reuse its lease until the actual replacement is ready.
      const unsubscribe = assets && subscribeWebAssetChanges(assets, (change) => {
        if (isAssetAffectedByChange(change, type, image.assetName))
          void handle.load()
      })
      void handle.load()
      return {
        dispose() {
          unsubscribe?.()
          handle.dispose()
        },
      }
    },
  })
  const scroll = (context: { event: { payload: unknown } }) => {
    const payload = context.event.payload as { windowId?: string, elementId?: string, nodeId?: string, edge?: string }
    if (payload.windowId === windowId && payload.elementId === elementId && payload.nodeId && (payload.edge === 'start' || payload.edge === 'end'))
      surface.scrollToEdge(payload.nodeId, payload.edge)
  }
  const focus = (context: { event: { payload: unknown } }) => {
    const payload = context.event.payload as { windowId?: string, elementId?: string, nodeId?: string }
    if (payload.windowId !== windowId || payload.elementId !== elementId)
      return
    if (payload.nodeId)
      surface.focus(payload.nodeId)
    else
      surface.blur()
  }
  pipeline.on('native-ui/scroll', scroll)
  pipeline.on('native-ui/focus', focus)
  const realm = container.ownerDocument.defaultView
  const VideoElement = realm?.HTMLVideoElement ?? HTMLVideoElement
  const DomElement = realm?.Element ?? Element
  const observedVideos = new Set<HTMLVideoElement>()
  const interceptQualixVideo = (element: HTMLVideoElement) => {
    const src = element.getAttribute('src')
    if (src && isQuaLixAssetUrl(src)) {
      element.removeAttribute('src')
      observedVideos.add(element)
      void bindWebVideoElementSource(element, src)
    }
  }
  const scanQualixVideos = (rootNode: Node) => {
    if (rootNode instanceof VideoElement) {
      interceptQualixVideo(rootNode)
      return
    }
    if (rootNode instanceof DomElement) {
      for (const video of rootNode.querySelectorAll('video'))
        interceptQualixVideo(video)
    }
  }
  const Observer = container.ownerDocument?.defaultView?.MutationObserver ?? globalThis.MutationObserver
  const videoObserver = typeof Observer === 'function'
    ? new Observer((records) => {
        for (const record of records) {
          if (record.type === 'attributes' && record.target instanceof VideoElement)
            interceptQualixVideo(record.target)
          for (const added of record.addedNodes)
            scanQualixVideos(added)
          for (const removed of record.removedNodes) {
            if (removed instanceof VideoElement) {
              observedVideos.delete(removed)
              detachWebVideoElementSource(removed)
            }
            else if (removed instanceof DomElement) {
              for (const video of removed.querySelectorAll('video')) {
                observedVideos.delete(video)
                detachWebVideoElementSource(video)
              }
            }
          }
        }
      })
    : undefined
  videoObserver?.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
  let stopPixelRatio: (() => void) | undefined
  return {
    update(root: Parameters<typeof surface.update>[0]) {
      surface.update(root)
      // The browser rasterizes everything else at the stage's scale by itself.
      if (!stopPixelRatio && container.querySelector('canvas.qui-canvas-surface'))
        stopPixelRatio = observeStagePixelRatio(container, surface.setPixelRatio)
    },
    setPageOpacity: surface.setPageOpacity,
    setEmbed: surface.setEmbed,
    clearEmbeds: surface.clearEmbeds,
    dispose() {
      stopPixelRatio?.()
      videoObserver?.disconnect()
      for (const video of observedVideos)
        detachWebVideoElementSource(video)
      observedVideos.clear()
      pipeline.off('native-ui/scroll', scroll)
      pipeline.off('native-ui/focus', focus)
      surface.dispose()
    },
  }
}
