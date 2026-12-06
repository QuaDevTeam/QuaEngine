import type { Pipeline } from '@quajs/pipeline'
import type { RendererPluginContext, ViewBackgroundLayerProjection, ViewBackgroundProjection } from '@quajs/render-core'
import type { WebAssetTargetPackageId } from '../../assets'
import type { QuaWebRendererPluginContext } from '../../controller'
import { LogicToRenderEvents, RenderToLogicEvents, resolveBackgroundLayers } from '@quajs/render-core'
import { bindWebVideoElementSource, detachWebVideoElementSource, runtimePackageCandidatesFromMetadata, WebAssetUrlHandle } from '../../assets'
import { normalizeBackgroundLayerAssetType } from '../../projection'
import { preparePicture } from './picture'
import { BackgroundShaderCanvas } from './shader'

interface PreparedBackground {
  id: string
  handles: WebAssetUrlHandle[]
  media: Array<HTMLImageElement | HTMLVideoElement>
  shader?: BackgroundShaderCanvas
  shaderReady?: boolean
  updateVideo?: () => void
  cancel: AbortController
  disposed: boolean
}
const prepared = new WeakMap<Pipeline, PreparedBackground>()
const livePictures = new WeakMap<Pipeline, { id: string, root: HTMLElement, videos: Map<string, HTMLVideoElement> }>()

export function backgroundVideoKey(slot: string, name: string, playbackId: string | undefined, packages: WebAssetTargetPackageId | undefined): string {
  return JSON.stringify([slot, name, playbackId, packages])
}

export function backgroundLayerVideoKey(layer: Readonly<ViewBackgroundLayerProjection>): string {
  return backgroundVideoKey(layer.videoSlot ?? `layer:${layer.id}`, layer.assetName, layer.video?.playbackId, runtimePackageCandidatesFromMetadata(layer.video?.metadata, layer.metadata))
}

function liveVideo(pipeline: Pipeline, id: string, key: string): HTMLVideoElement | undefined {
  const picture = livePictures.get(pipeline)
  const video = picture?.id === id ? picture.videos.get(key) : undefined
  return video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.seeking ? video : undefined
}

function release(entry: PreparedBackground): void {
  if (entry.disposed)
    return
  entry.disposed = true
  entry.cancel.abort()
  entry.shader?.dispose()
  for (const media of entry.media) {
    if (media instanceof HTMLVideoElement) {
      detachWebVideoElementSource(media)
      if (!media.paused)
        media.pause()
      media.removeAttribute('src')
      if (media.readyState > 0)
        media.load()
    }
  }
  for (const handle of entry.handles) handle.dispose({ defer: true })
}

export function setupBackgroundPreparation(context: RendererPluginContext): void {
  const web = context as QuaWebRendererPluginContext
  const pipeline = context.getPipeline()
  context.addDisposer(context.onLogicToRender(LogicToRenderEvents.BACKGROUND_PREPARE, async ({ id, background }) => {
    const previous = prepared.get(pipeline)
    if (previous)
      release(previous)
    const entry: PreparedBackground = { id, handles: [], media: [], cancel: new AbortController(), disposed: false }
    prepared.set(pipeline, entry)
    try {
      const layers = resolveBackgroundLayers(background)
      const load = async (type: ReturnType<typeof normalizeBackgroundLayerAssetType>, name: string, packageIds?: WebAssetTargetPackageId, videoStyle?: ViewBackgroundLayerProjection['video']) => {
        const handle = new WebAssetUrlHandle({ getAssets: web.getAssets, getType: () => type, getName: () => name, getTargetPackageId: () => packageIds })
        entry.handles.push(handle)
        await handle.load()
        if (entry.disposed)
          throw new Error('Background preparation cancelled')
        const state = handle.getState()
        if (!state.url)
          throw state.error ?? new Error(`Background asset not found: ${name}`)
        if (type === 'video') {
          const video = document.createElement('video')
          entry.media.push(video)
          video.muted = true
          video.playsInline = true
          video.preload = 'auto'
          video.loop = videoStyle?.loop !== false
          video.playbackRate = videoStyle?.playbackRate ?? 1
          await new Promise<void>((resolve, reject) => {
            const signal = entry.cancel.signal
            const clearHandlers = () => {
              video.onloadeddata = video.onseeked = video.onloadedmetadata = video.onerror = null
            }
            const aborted = () => {
              clearHandlers()
              reject(new Error('Background preparation cancelled'))
            }
            const done = (error?: Error) => {
              clearHandlers()
              signal.removeEventListener('abort', aborted)
              if (error)
                reject(error)
              else resolve()
            }
            signal.addEventListener('abort', aborted, { once: true })
            video.onloadedmetadata = () => {
              const at = Math.max(0, videoStyle?.seekMs ?? videoStyle?.offsetMs ?? 0) / 1000
              if (at > 0 && video.duration > 0)
                video.currentTime = video.loop ? at % video.duration : Math.min(at, video.duration)
            }
            video.onloadeddata = video.onseeked = () => {
              if (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
                done()
            }
            video.onerror = () => done(new Error(`Background video failed: ${name}`))
            void bindWebVideoElementSource(video, state.url!)
          })
          return video
        }
        const image = new Image()
        entry.media.push(image)
        image.src = state.url
        await image.decode()
        return image
      }
      const videoKeys = layers.map(layer => layer.assetType === 'video' ? backgroundLayerVideoKey(layer) : undefined)
      const images = await Promise.all(layers.map((layer, i) => (videoKeys[i] && liveVideo(pipeline, id, videoKeys[i]!))
        || load(normalizeBackgroundLayerAssetType(layer.assetType), layer.assetName, runtimePackageCandidatesFromMetadata(layer.video?.metadata, layer.metadata), layer.video)))
      const pictures = background.shaderTransition?.pictures ?? background.crossfade
      const roots = [pictures?.from, pictures?.to]
      const loadMask = (layer?: Readonly<ViewBackgroundProjection | ViewBackgroundLayerProjection>) =>
        layer?.composition?.mask?.assetName ? load(normalizeBackgroundLayerAssetType(layer.composition.mask.assetType), layer.composition.mask.assetName, runtimePackageCandidatesFromMetadata(layer.metadata)) : undefined
      const [masks, rootMasks] = await Promise.all([Promise.all(layers.map(loadMask)), Promise.all(roots.map(loadMask))])
      if (entry.disposed)
        return
      if (background.shaderTransition) {
        const layout = context.getViewState().layout
        const height = layout?.height ?? 1080
        const width = layout?.aspectRatio ? height * layout.aspectRatio : layout?.width ?? 1920
        const shader = new BackgroundShaderCanvas(document, background.shaderTransition.shader, width, height)
        entry.shader = shader
        await shader.ready
        if (entry.disposed)
          return
        const incoming = new Set(background.shaderTransition.incomingLayerIds)
        const sources = layers.map((layer, i) => {
          const key = videoKeys[i]
          return { layer, image: images[i]!, mask: masks[i], video: key ? () => liveVideo(pipeline, id, key) : undefined }
        })
        const sides = roots.map((root, side) => {
          const inputs = sources.filter(({ layer }) => incoming.has(layer.id) === Boolean(side))
          const paint = preparePicture(root, inputs, rootMasks[side], width, height)
          if (inputs.some(({ image }) => image instanceof HTMLVideoElement))
            return paint
          const cached = paint()
          return () => cached
        })
        const paint = () => shader.upload(sides[0]!(), sides[1]!())
        paint()
        if (images.some(image => image instanceof HTMLVideoElement)) {
          entry.updateVideo = paint
          for (const image of entry.media) {
            if (image instanceof HTMLVideoElement)
              void image.play().catch(() => {})
          }
        }
        shader.draw(0)
        entry.shaderReady = true
      }
      context.refresh()
      await context.emitRenderToLogic(RenderToLogicEvents.BACKGROUND_READY, { id })
    }
    catch (error) {
      if (!entry.disposed)
        await context.emitRenderToLogic(RenderToLogicEvents.BACKGROUND_READY, { id, error: error instanceof Error ? error.message : String(error) })
      release(entry)
    }
  }))
  context.addDisposer(context.onLogicToRender(LogicToRenderEvents.VIEW_UPDATE, () => {
    const entry = prepared.get(pipeline)
    const currentId = context.getViewState().background?.preparationId
    if (livePictures.get(pipeline)?.id !== currentId)
      livePictures.delete(pipeline)
    if (entry && currentId !== entry.id) {
      prepared.delete(pipeline)
      release(entry)
    }
  }))
  context.addDisposer(() => {
    livePictures.delete(pipeline)
    const entry = prepared.get(pipeline)
    if (entry)
      release(entry)
    prepared.delete(pipeline)
  })
}

export function projectBackgroundShaderCanvas(pipeline: Pipeline, background: Readonly<ViewBackgroundProjection>, videoRoot?: HTMLElement): HTMLCanvasElement | undefined {
  const id = background.preparationId
  if (videoRoot && id && (livePictures.get(pipeline)?.root !== videoRoot || livePictures.get(pipeline)?.id !== id)) {
    const videos = new Map<string, HTMLVideoElement>()
    for (const video of videoRoot.querySelectorAll<HTMLVideoElement>('video[data-background-video-key]'))
      videos.set(video.dataset.backgroundVideoKey!, video)
    livePictures.set(pipeline, { id, root: videoRoot, videos })
  }
  const entry = prepared.get(pipeline)
  if (!entry || entry.id !== background.preparationId || entry.disposed || !entry.shaderReady || !background.shaderTransition)
    return
  entry.updateVideo?.()
  entry.shader?.draw(background.shaderTransition.progress)
  return entry.shader?.canvas
}
