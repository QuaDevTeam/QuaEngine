import type { Pipeline } from '@quajs/pipeline'
import type { BackgroundMaskProjection, ViewBackgroundProjection, ViewVideoBackgroundProjection } from '@quajs/render-core'
import type { WebAssetTargetPackageId } from '../assets'
import type { QuaWebDomLayerContext, QuaWebDomRendererPlugin } from './core'
import { RenderToLogicEvents, resolveBackgroundLayers } from '@quajs/render-core'
import { bindWebVideoElementSource, detachWebVideoElementSource, runtimePackageCandidatesFromMetadata } from '../assets'
import {
  backgroundLayerProjectionVars,
  backgroundMaskImageVars,
  backgroundProjectionVars,
  normalizeBackgroundLayerAssetType,
  projectBackground,
} from '../projection'
import { backgroundVideoKey, projectBackgroundShaderCanvas, setupBackgroundPreparation } from './background-runtime'
import { defineWebRendererPlugin } from './core'
import { applyStyleVars } from './shared'

export { backgroundLayerVideoKey, projectBackgroundShaderCanvas, setupBackgroundPreparation } from './background-runtime'

const backgroundMaskDisposers = new WeakMap<HTMLElement, () => void>()
const videoSeekProjections = new WeakMap<HTMLVideoElement, { signature: string, ready: () => void }>()

/** Browser transport shared by DOM and framework adapters; only native handles. */
export function projectBackgroundVideoTransport(video: HTMLVideoElement, projection?: Readonly<ViewVideoBackgroundProjection>, pipeline?: Pipeline): void {
  video.loop = projection?.loop !== false
  video.muted = projection?.muted !== false
  video.volume = projection?.volume ?? 1
  video.playbackRate = projection?.playbackRate ?? 1
  const signature = JSON.stringify([projection?.assetName, projection?.playbackId, projection?.seekMs, projection?.offsetMs])
  const previous = videoSeekProjections.get(video)
  if (previous?.signature === signature)
    return
  if (previous)
    video.removeEventListener('loadedmetadata', previous.ready)
  const id = projection?.playbackId
  const finish = (outcome: 'ended' | 'error') => {
    if (!id || !video.isConnected || videoSeekProjections.get(video)?.signature !== signature)
      return
    video.onended = null
    video.onerror = null
    void pipeline?.emit(RenderToLogicEvents.VIDEO_RESULT, { id, outcome })
  }
  video.onended = id ? () => finish('ended') : null
  video.onerror = id ? () => finish('error') : null
  const ready = () => {
    if (videoSeekProjections.get(video)?.signature !== signature)
      return
    const offset = projection?.seekMs ?? projection?.offsetMs
    if (offset === undefined)
      return
    const seconds = Math.max(0, offset) / 1000
    video.currentTime = Number.isFinite(video.duration) && video.duration > 0
      ? video.loop ? seconds % video.duration : Math.min(seconds, video.duration)
      : seconds
  }
  videoSeekProjections.set(video, { signature, ready })
  // An asynchronous URL binding can change src after the projection was applied.
  video.addEventListener('loadedmetadata', ready)
  if (video.readyState >= 1)
    ready()
}

export function createBackgroundWebRendererPlugin(): QuaWebDomRendererPlugin {
  return defineWebRendererPlugin({
    name: '@quajs/renderer-web/background',
    setup: setupBackgroundPreparation,
    layers: [{
      id: 'background',
      order: 10,
      plane: 'scene',
      render: renderBackgroundLayer,
      dispose: releaseBackgroundVideos,
      update: updateBackgroundLayer,
    }],
  })
}

export const backgroundWebRendererPlugin = createBackgroundWebRendererPlugin()

type PreviousVideos = Map<string, HTMLVideoElement[]>

function releaseBackgroundVideos(node: Node): void {
  if (!(node instanceof HTMLElement))
    return
  for (const video of node.querySelectorAll('video'))
    releaseBackgroundVideo(video)
}

export function releaseBackgroundVideo(video: HTMLVideoElement): void {
  const transport = videoSeekProjections.get(video)
  if (transport)
    video.removeEventListener('loadedmetadata', transport.ready)
  videoSeekProjections.delete(video)
  video.onended = video.onerror = null
  detachWebVideoElementSource(video)
  if (!video.paused)
    video.pause()
  video.removeAttribute('src')
  video.removeAttribute('poster')
  if (video.readyState > 0)
    video.load()
}

function backgroundVideo(
  context: QuaWebDomLayerContext,
  previous: PreviousVideos,
  slot: string,
  name: string,
  media: Readonly<ViewVideoBackgroundProjection> | undefined,
  packages: WebAssetTargetPackageId | undefined,
): HTMLVideoElement {
  const key = backgroundVideoKey(slot, name, media?.playbackId, packages)
  const video = previous.get(key)?.shift() ?? context.document.createElement('video')
  video.dataset.backgroundVideoKey = key
  video.removeAttribute('style')
  delete video.dataset.backgroundLayerId
  delete video.dataset.backgroundLayerType
  delete video.dataset.backgroundMaskKey
  video.autoplay = true
  video.playsInline = true
  const bind = (type: 'video' | 'images', asset: string | undefined, attr: 'src' | 'poster') => {
    if (!asset) {
      if (attr === 'src')
        detachWebVideoElementSource(video)
      video.removeAttribute(attr)
      return
    }
    context.watchAssetUrl(type, asset, (state) => {
      if (attr === 'src') {
        void bindWebVideoElementSource(video, state.url)
        if (state.error)
          video.dispatchEvent(new Event('error'))
        return
      }
      // Releasing the old subscription and rebinding the same URL during a render
      // must leave the decoder, its last frame, and its playback position intact.
      if (state.url && video.getAttribute(attr) !== state.url) {
        video.setAttribute(attr, state.url)
      }
      else if (state.error) {
        video.removeAttribute(attr)
      }
    }, packages)
  }
  bind('video', name, 'src')
  bind('images', media?.poster, 'poster')
  projectBackgroundVideoTransport(video, media, context.controller.getPipeline())
  return video
}

function renderBackgroundLayer(context: QuaWebDomLayerContext, previous?: Node): Node {
  const videos: PreviousVideos = new Map()
  if (previous instanceof HTMLElement) {
    for (const video of previous.querySelectorAll('video')) {
      const key = video.dataset.backgroundVideoKey
      if (!key)
        continue
      const list = videos.get(key) ?? []
      list.push(video)
      videos.set(key, list)
    }
  }
  const layer = context.document.createElement('div')
  layer.className = 'qua-background-layer'
  const background = projectBackground(context.view.background, context.view.animations, Date.now())
  const projection = background ? renderBackgroundProjection(context, background, videos) : undefined
  if (projection) {
    layer.append(projection)
  }
  return layer
}

export const crossfadeRootStyle = { position: 'absolute', inset: '0', isolation: 'isolate' } as const

export function crossfadeSideStyle(progress: number, incoming: boolean) {
  return { position: 'absolute', inset: '0', opacity: incoming ? progress : 1 - progress, mixBlendMode: incoming ? 'plus-lighter' : 'normal' } as const
}

function renderBackgroundProjection(context: QuaWebDomLayerContext, background: ViewBackgroundProjection, videos: PreviousVideos): Node | undefined {
  if (background.crossfade) {
    const { from, to, progress } = background.crossfade
    const root = context.document.createElement('div')
    root.className = 'qua-background-crossfade'
    Object.assign(root.style, crossfadeRootStyle)
    for (const [i, side] of [from, to].entries()) {
      const wrapper = context.document.createElement('div')
      Object.assign(wrapper.style, crossfadeSideStyle(progress, i === 1))
      const content = renderBackgroundProjection(context, side, videos)
      if (content)
        wrapper.append(content)
      root.append(wrapper)
    }
    return root
  }
  if (background.shaderTransition) {
    const pictures = background.shaderTransition.pictures
    if (pictures && [pictures.from, pictures.to].some(side => resolveBackgroundLayers(side).some(layer => layer.assetType === 'video'))) {
      const root = context.document.createElement('div')
      root.className = 'qua-background-video-transition'
      Object.assign(root.style, crossfadeRootStyle)
      for (const side of [pictures.from, pictures.to]) {
        const wrapper = context.document.createElement('div')
        Object.assign(wrapper.style, { position: 'absolute', inset: '0' })
        const content = renderBackgroundProjection(context, side, videos)
        if (content)
          wrapper.append(content)
        root.append(wrapper)
      }
      updateVideoShader(context, background, root)
      return root
    }
    const canvas = projectBackgroundShaderCanvas(context.controller.getPipeline(), background)
    if (canvas)
      return canvas
    if (background.shaderTransition.pictures)
      return renderBackgroundProjection(context, background.shaderTransition.pictures.from, videos)
    const incoming = new Set(background.shaderTransition.incomingLayerIds)
    return renderBackgroundProjection(context, { ...background, shaderTransition: undefined, layers: background.layers?.filter(layer => !incoming.has(layer.id)) }, videos)
  }
  if (background.mode === 'video' && background.video) {
    const packages = runtimePackageCandidatesFromMetadata(background.video.metadata, background.metadata)
    const video = backgroundVideo(context, videos, 'base', background.video.assetName, background.video, packages)
    video.className = 'qua-background qua-background--video'
    video.setAttribute('aria-hidden', 'true')
    applyStyleVars(video, backgroundProjectionVars(background))
    syncBackgroundMask(context, video, background.composition?.mask, runtimePackageCandidatesFromMetadata(background.metadata, background.video.metadata))
    return video
  }

  if (background.mode === 'layered') {
    const root = context.document.createElement('div')
    root.className = 'qua-layered-background'
    applyStyleVars(root, backgroundProjectionVars(background))
    syncBackgroundMask(context, root, background.composition?.mask, runtimePackageCandidatesFromMetadata(background.metadata))
    for (const item of resolveBackgroundLayers(background)) {
      const assetType = normalizeBackgroundLayerAssetType(item.assetType)
      const layerPackages = runtimePackageCandidatesFromMetadata(item.metadata)
      const mediaPackages = item.video ? runtimePackageCandidatesFromMetadata(item.video.metadata, item.metadata) : layerPackages
      const element = item.assetType === 'video'
        ? backgroundVideo(context, videos, item.videoSlot ?? `layer:${item.id}`, item.assetName, item.video, mediaPackages)
        : context.document.createElement('img')
      element.className = [
        'qua-background-layer-item',
        item.assetType === 'video' ? 'qua-background-layer-item--video' : '',
        item.visible === false ? 'is-hidden' : '',
      ].filter(Boolean).join(' ')
      element.setAttribute('data-background-layer-id', item.id)
      element.setAttribute('data-background-layer-type', item.assetType || 'images')
      element.setAttribute('aria-hidden', 'true')
      if (element instanceof HTMLImageElement) {
        element.alt = ''
        context.bindAssetUrl(element, assetType, item.assetName, 'src', mediaPackages)
      }
      applyStyleVars(element, backgroundLayerProjectionVars(item))
      syncBackgroundMask(context, element, item.composition?.mask, layerPackages)
      root.append(element)
    }
    return root
  }

  if (!background.assetName) {
    return undefined
  }

  const image = context.document.createElement('img')
  image.className = 'qua-background'
  image.alt = ''
  image.setAttribute('aria-hidden', 'true')
  applyStyleVars(image, backgroundProjectionVars(background))
  const targetPackageIds = runtimePackageCandidatesFromMetadata(background.metadata)
  syncBackgroundMask(context, image, background.composition?.mask, targetPackageIds)
  context.bindAssetUrl(image, 'images', background.assetName, 'src', targetPackageIds)
  return image
}

function updateVideoShader(context: QuaWebDomLayerContext, background: ViewBackgroundProjection, root: HTMLElement): void {
  const canvas = projectBackgroundShaderCanvas(context.controller.getPipeline(), background, root)
  const [outgoing, incoming] = Array.from(root.children) as HTMLElement[]
  outgoing!.style.visibility = canvas ? 'hidden' : 'visible'
  incoming!.style.visibility = 'hidden'
  if (canvas && canvas.parentElement !== root)
    root.append(canvas)
}

function updateBackgroundLayer(context: QuaWebDomLayerContext, node: Node): void {
  if (!(node instanceof HTMLElement)) {
    return
  }
  const background = projectBackground(context.view.background, context.view.animations, Date.now())
  if (background?.crossfade) {
    const root = node.firstElementChild
    if (root?.classList.contains('qua-background-crossfade')) {
      for (const [i, wrapper] of Array.from(root.children).entries())
        (wrapper as HTMLElement).style.opacity = String(i === 1 ? background.crossfade.progress : 1 - background.crossfade.progress)
    }
    return
  }
  if (background?.shaderTransition) {
    const root = node.firstElementChild
    if (root instanceof HTMLElement && root.classList.contains('qua-background-video-transition')) {
      updateVideoShader(context, background, root)
      return
    }
    const canvas = projectBackgroundShaderCanvas(context.controller.getPipeline(), background)
    if (canvas && node.firstElementChild !== canvas) {
      releaseBackgroundVideos(node)
      node.replaceChildren(canvas)
    }
    return
  }
  const projection = node.firstElementChild
  if (!background || !(projection instanceof HTMLElement)) {
    return
  }
  if (background.mode === 'layered') {
    applyStyleVars(projection, backgroundProjectionVars(background))
    syncBackgroundMask(context, projection, background.composition?.mask, runtimePackageCandidatesFromMetadata(background.metadata))
    for (const item of resolveBackgroundLayers(background)) {
      const element = findBackgroundLayerElement(projection, item.id)
      if (element instanceof HTMLElement) {
        element.classList.toggle('is-hidden', item.visible === false)
        applyStyleVars(element, backgroundLayerProjectionVars(item))
        syncBackgroundMask(context, element, item.composition?.mask, runtimePackageCandidatesFromMetadata(item.metadata))
        if (item.assetType === 'video')
          projectBackgroundVideoTransport(element as HTMLVideoElement, item.video, context.controller.getPipeline())
      }
    }
    return
  }
  applyStyleVars(projection, backgroundProjectionVars(background))
  if (background.mode === 'video' && projection instanceof HTMLVideoElement)
    projectBackgroundVideoTransport(projection, background.video, context.controller.getPipeline())
  syncBackgroundMask(context, projection, background.composition?.mask, runtimePackageCandidatesFromMetadata(background.metadata, background.video?.metadata))
}

function syncBackgroundMask(
  context: QuaWebDomLayerContext,
  element: HTMLElement,
  mask: Readonly<BackgroundMaskProjection> | undefined,
  targetPackageId?: WebAssetTargetPackageId,
): void {
  const assetType = normalizeBackgroundLayerAssetType(mask?.assetType)
  const key = mask?.assetName
    ? targetPackageId ? JSON.stringify([assetType, mask.assetName, targetPackageId]) : `${assetType}:${mask.assetName}`
    : ''
  if (element.dataset.backgroundMaskKey === key) {
    return
  }

  backgroundMaskDisposers.get(element)?.()
  backgroundMaskDisposers.delete(element)
  element.dataset.backgroundMaskKey = key
  applyStyleVars(element, backgroundMaskImageVars(undefined))

  if (!mask?.assetName) {
    return
  }

  const dispose = context.watchAssetUrl(assetType, mask.assetName, (state) => {
    if (element.dataset.backgroundMaskKey !== key) {
      return
    }
    applyStyleVars(element, backgroundMaskImageVars(state.url))
  }, targetPackageId)
  backgroundMaskDisposers.set(element, dispose)
}

function findBackgroundLayerElement(root: HTMLElement, layerId: string): HTMLElement | undefined {
  for (const element of root.querySelectorAll('[data-background-layer-id]')) {
    if (element instanceof HTMLElement && element.dataset.backgroundLayerId === layerId) {
      return element
    }
  }
  return undefined
}
