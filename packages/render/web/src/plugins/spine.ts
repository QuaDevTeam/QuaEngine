import type { AssetChange, AssetType, QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type {
  SpineAssetSource,
  SpineLipSyncConfig,
  SpineStagePlane,
  SpineTrackEntryProjection,
  SpineViewProjection,
} from '@quajs/plugin-spine/contracts'
import type { DomEmbedHandler } from '@quajs/quaui/web'
import type { QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import type { QuaWebRendererController, QuaWebRendererPluginContext } from '../controller'
import type { QuaWebDomLayerContext, QuaWebDomRendererPlugin } from './core'
import type { DynamicBundle } from './dynamic-2d-bundles'
import { projectSpineInstance } from '@quajs/plugin-spine/animation'
import {
  emitSpineRenderToLogic,
  inferSpineAtlasPath,
  parseSpineAtlasPages,
  resolveCharacterSpineProjection,
  resolveSpineRelativeAssetPath,
  SPINE_PLUGIN_ID,
  SpineRenderToLogicEvents,
} from '@quajs/plugin-spine/contracts'
import { defineQuiEmbed } from '@quajs/quaui'
import { runtimePackageCandidatesFromMetadata, subscribeWebAssetChanges } from '../assets'
import { readDevicePixelRatio, readStagePixelRatio, resolveStageLayout } from '../layout'
import { registerWebCharacterVisualRenderer } from './character'
import { defineWebRendererPlugin } from './core'
import { decodeImageBytes } from './cubism-webgl'
import { DynamicBundleCache } from './dynamic-2d-bundles'
import {
  applyDynamicCharacterContainerStyles,
  applyDynamicStageInstanceStyles,
  collectDynamicAssetTypes,
  collectDynamicCanvasesInSubtree,
  collectDynamicPackageCandidates,
  escapeDynamicAttrSelector,
  findDynamicCanvasByKey,
  loadFirstDynamicAssetMatch,
  prioritizeDynamicAssetTypes,
  resolveDynamicSpeakingCharacter,
  sizeDynamicCanvas,
} from './dynamic-2d-helpers'
import { sampleWebDialogueLipSync } from './dynamic-lip-sync'
import { assignData } from './shared'

const SPINE_CANVAS_KEY_ATTR = 'data-qua-spine-key'
const SPINE_SKELETON_ATTR = 'data-spine-skeleton'
const SPINE_PACKAGES_ATTR = 'data-spine-packages'

export interface SpineLoadedAtlasPage {
  name: string
  path: string
  bytes: Uint8Array
  mimeType?: string
}

export interface SpineLoadedSkeletonBundle {
  skeletonPath: string
  atlasPath: string
  format: 'binary' | 'json'
  skeletonBytes: Uint8Array
  skeletonText?: string
  atlasText: string
  pages: readonly SpineLoadedAtlasPage[]
  premultipliedAlpha: boolean
}

export interface SpineWebAnimationCompletion {
  playbackId: string
  trackIndex: number
  animation: string
}

export interface SpineWebSkeletonSyncState {
  targetKind: 'instance' | 'character'
  targetId: string
  visible: boolean
  width: number
  height: number
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SpineTrackEntryProjection[]
  lipSync?: SpineLipSyncConfig
  lipSyncValue?: number
}

export interface SpineWebSkeletonHandle {
  /** Runs after the canvas bitmap was resized. `devicePixelRatio` means the same as in the mount context. */
  resize?: (width: number, height: number, devicePixelRatio?: number) => void
  sync?: (state: Readonly<SpineWebSkeletonSyncState>) => void
  setSkin?: (skin: string | undefined, skins?: readonly string[]) => void
  setTrack?: (
    track: Readonly<SpineTrackEntryProjection>,
    callbacks: {
      onComplete: (playbackId: string, animation: string) => void
      onError?: (error: unknown) => void
    },
  ) => void | Promise<void>
  clearTrack?: (trackIndex: number) => void
  applyLipSync?: (lipSync: Readonly<SpineLipSyncConfig> | undefined, value: number) => void
  update?: (deltaSeconds: number, nowMs: number) => SpineWebAnimationCompletion | void
  render?: () => void
  dispose: () => void
}

export interface SpineWebDriverMountContext {
  canvas: HTMLCanvasElement
  bundle: SpineLoadedSkeletonBundle
  /** Logical size. The canvas bitmap is this size times `devicePixelRatio`. */
  width: number
  height: number
  /** Physical pixels per logical pixel: the screen's DPR times the scale of the fitted stage. */
  devicePixelRatio: number
  targetKind: 'instance' | 'character'
  targetId: string
}

export interface SpineWebDriver {
  readonly name?: string
  mount: (context: SpineWebDriverMountContext) => Promise<SpineWebSkeletonHandle> | SpineWebSkeletonHandle
}

export interface SpineRuntimeTrackEntryLike {
  animation?: { name?: string }
  loop?: boolean
  mixDuration?: number
  timeScale?: number
  alpha?: number
  listener?: {
    complete?: (entry: SpineRuntimeTrackEntryLike) => void
  }
}

export interface SpineRuntimeSkinLike {
  name?: string
  addSkin?: (skin: SpineRuntimeSkinLike) => void
}

export interface SpineRuntimeSkeletonLike {
  data?: {
    findSkin?: (name: string) => SpineRuntimeSkinLike | null | undefined
  }
  x?: number
  y?: number
  scaleX?: number
  scaleY?: number
  setSkin?: (skin: SpineRuntimeSkinLike | null) => void
  setSkinByName?: (skinName: string) => void
  setSlotsToSetupPose?: () => void
  findBone?: (name: string) => { scaleY?: number } | null | undefined
  getBounds?: (offset: { x: number, y: number }, size: { x: number, y: number }, temp?: number[]) => void
  updateWorldTransform?: (...args: any[]) => void
}

export interface SpineRuntimeAnimationStateDataLike {
  defaultMix?: number
}

export interface SpineRuntimeAnimationStateLike {
  timeScale?: number
  data?: SpineRuntimeAnimationStateDataLike
  setAnimation: (trackIndex: number, animationName: string, loop: boolean) => SpineRuntimeTrackEntryLike
  addAnimation?: (trackIndex: number, animationName: string, loop: boolean, delay: number) => SpineRuntimeTrackEntryLike
  clearTrack?: (trackIndex: number) => void
  getCurrent?: (trackIndex: number) => SpineRuntimeTrackEntryLike | null | undefined
  addListener?: (listener: { complete?: (entry: SpineRuntimeTrackEntryLike) => void }) => void
  update: (deltaSeconds: number) => void
  apply: (skeleton: SpineRuntimeSkeletonLike) => void
}

export interface SpineRuntimeInstanceHandle {
  skeleton: SpineRuntimeSkeletonLike
  state: SpineRuntimeAnimationStateLike
  physicsUpdateArg?: unknown
  invalidateFraming?: () => void
  resize?: (width: number, height: number, devicePixelRatio?: number) => void
  render: (skeleton: SpineRuntimeSkeletonLike) => void
  dispose?: () => void
}

export interface SpineWebGLRuntimeAdapter {
  preserveDrawingBuffer?: boolean
  createInstance?: (
    context: SpineWebDriverMountContext,
  ) => Promise<SpineRuntimeInstanceHandle> | SpineRuntimeInstanceHandle
  createWebGLContext?: (canvas: HTMLCanvasElement) => unknown
  createAtlas?: (
    atlasText: string,
    pages: readonly SpineLoadedAtlasPage[],
    context: SpineWebDriverMountContext,
  ) => Promise<unknown> | unknown
  TextureAtlas?: new (atlasText: string, textureLoader?: (path: string) => unknown) => unknown
  createTexture?: (page: SpineLoadedAtlasPage, glContext: unknown) => unknown
  ManagedWebGLRenderingContext?: new (
    canvasOrContext: unknown,
    contextConfig?: WebGLContextAttributes,
  ) => { gl?: WebGLRenderingContext, dispose?: () => void }
  GLTexture?: {
    DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL?: boolean
    new (
      context: unknown,
      image: ImageBitmap | HTMLImageElement,
      useMipMaps?: boolean,
    ): { dispose?: () => void }
  }
  AtlasAttachmentLoader?: new (atlas: unknown) => unknown
  SkeletonBinary?: new (loader: unknown) => { readSkeletonData: (bytes: Uint8Array) => unknown }
  SkeletonJson?: new (loader: unknown) => { readSkeletonData: (json: string | Record<string, unknown>) => unknown }
  Skeleton?: new (skeletonData: unknown) => SpineRuntimeSkeletonLike
  AnimationStateData?: new (skeletonData: unknown) => SpineRuntimeAnimationStateDataLike
  AnimationState?: new (stateData: SpineRuntimeAnimationStateDataLike) => SpineRuntimeAnimationStateLike
  Skin?: new (name: string) => SpineRuntimeSkinLike
  SceneRenderer?: new (
    canvas: HTMLCanvasElement,
    context: unknown,
    twoColorTint?: boolean,
  ) => {
    camera: {
      position: { x: number, y: number }
      zoom: number
      setViewport: (width: number, height: number) => void
      update: () => void
    }
    begin: () => void
    drawSkeleton: (skeleton: SpineRuntimeSkeletonLike, premultipliedAlpha?: boolean) => void
    end: () => void
    dispose: () => void
  }
  Vector2?: new (x?: number, y?: number) => { x: number, y: number }
  Physics?: { update?: unknown }
  createRenderer?: (
    canvas: HTMLCanvasElement,
    glContext: unknown,
    bundle: SpineLoadedSkeletonBundle,
  ) => {
    resize?: (width: number, height: number, devicePixelRatio?: number) => void
    render: (skeleton: SpineRuntimeSkeletonLike) => void
    dispose?: () => void
  }
  physicsUpdateArg?: unknown
}

export interface SpineWebGLDriverOptions {
  runtime: SpineWebGLRuntimeAdapter
  preserveDrawingBuffer?: boolean
}

export type SpineWebGLDriverInput = SpineWebGLRuntimeAdapter | SpineWebGLDriverOptions

export interface SpineCanvasRuntimeAdapter {
  createInstance?: (
    context: SpineWebDriverMountContext,
  ) => Promise<SpineRuntimeInstanceHandle> | SpineRuntimeInstanceHandle
  createAtlas?: (
    atlasText: string,
    pages: readonly SpineLoadedAtlasPage[],
    context: SpineWebDriverMountContext,
  ) => Promise<unknown> | unknown
  TextureAtlas?: new (atlasText: string, textureLoader?: (path: string) => unknown) => unknown
  createTexture?: (page: SpineLoadedAtlasPage, ctx2d: CanvasRenderingContext2D | null) => unknown
  AtlasAttachmentLoader?: new (atlas: unknown) => unknown
  SkeletonBinary?: new (loader: unknown) => { readSkeletonData: (bytes: Uint8Array) => unknown }
  SkeletonJson?: new (loader: unknown) => { readSkeletonData: (json: string | Record<string, unknown>) => unknown }
  Skeleton?: new (skeletonData: unknown) => SpineRuntimeSkeletonLike
  AnimationStateData?: new (skeletonData: unknown) => SpineRuntimeAnimationStateDataLike
  AnimationState?: new (stateData: SpineRuntimeAnimationStateDataLike) => SpineRuntimeAnimationStateLike
  Skin?: new (name: string) => SpineRuntimeSkinLike
  SkeletonRenderer?: new (ctx2d: CanvasRenderingContext2D) => {
    draw: (skeleton: SpineRuntimeSkeletonLike) => void
  }
  createRenderer?: (
    canvas: HTMLCanvasElement,
    ctx2d: CanvasRenderingContext2D | null,
    bundle: SpineLoadedSkeletonBundle,
  ) => {
    resize?: (width: number, height: number, devicePixelRatio?: number) => void
    render: (skeleton: SpineRuntimeSkeletonLike) => void
    dispose?: () => void
  }
  physicsUpdateArg?: unknown
}

export interface SpineWebRendererPluginOptions {
  driver?: SpineWebDriver
  defaultInstanceSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

interface MountedSpineTargetState {
  targetKind: 'instance' | 'character'
  targetId: string
  targetCharacterId?: string
  targetCharacterName?: string
  source: SpineAssetSource
  extraPackages: readonly string[]
  visible: boolean
  width: number
  height: number
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SpineTrackEntryProjection[]
  lipSync?: SpineLipSyncConfig
}

interface TrackRecord {
  signature: string
  playbackId: string
  queuedPlaybackIds: Set<string>
}

interface SpineMountRecord {
  key: string
  canvas: HTMLCanvasElement
  sourceSignature: string
  mountEpoch: number
  state: MountedSpineTargetState
  /** Physical pixels per logical pixel that the canvas is sized for. */
  pixelRatio: number
  bundle?: SpineLoadedSkeletonBundle
  /** Where `bundle` came from, to match asset changes against. */
  loaded?: DynamicBundle<SpineLoadedSkeletonBundle>
  handle?: SpineWebSkeletonHandle
  activeTracks: Map<number, TrackRecord>
  completedPlaybackIds: Set<string>
  lipSyncValue?: number
  loading: boolean
  /** Loading failed; only a change to its assets is worth another try. */
  failed?: boolean
}

const DEFAULT_INSTANCE_SIZE = { width: 512, height: 512 }
const DEFAULT_CHARACTER_SIZE = { width: 512, height: 768 }
const DEFAULT_SPINE_LIP_SYNC_TRACK_INDEX = 8

export function createSpineWebGLDriver(spine: SpineWebGLDriverInput): SpineWebDriver {
  const normalized: SpineWebGLRuntimeAdapter = isSpineWebGLDriverOptions(spine)
    ? {
        ...spine.runtime,
        ...(spine.preserveDrawingBuffer !== undefined ? { preserveDrawingBuffer: spine.preserveDrawingBuffer } : {}),
      }
    : spine
  return {
    name: 'spine-webgl',
    mount: context => mountSpineRuntimeAdapter(context, normalized, 'webgl'),
  }
}

function isSpineWebGLDriverOptions(value: unknown): value is SpineWebGLDriverOptions {
  return Boolean(value && typeof value === 'object' && 'runtime' in value && (value as SpineWebGLDriverOptions).runtime)
}

export function createSpineCanvasDriver(spine: SpineCanvasRuntimeAdapter): SpineWebDriver {
  return {
    name: 'spine-canvas',
    mount: context => mountSpineRuntimeAdapter(context, spine, 'canvas'),
  }
}

async function mountSpineRuntimeAdapter(
  context: SpineWebDriverMountContext,
  adapter: SpineWebGLRuntimeAdapter | SpineCanvasRuntimeAdapter,
  backend: 'webgl' | 'canvas',
): Promise<SpineWebSkeletonHandle> {
  let instance: SpineRuntimeInstanceHandle
  if (adapter.createInstance) {
    instance = await adapter.createInstance(context)
  }
  else {
    instance = await constructRuntimeInstance(context, adapter, backend)
  }

  const entryMetadata = new WeakMap<SpineRuntimeTrackEntryLike, { playbackId: string, animation: string, onComplete: (playbackId: string, animation: string) => void }>()
  instance.state.addListener?.({
    complete: (entry) => {
      const meta = entryMetadata.get(entry)
      if (meta && !entry.loop) {
        meta.onComplete(meta.playbackId, meta.animation)
      }
    },
  })

  const bindEntryCompletion = (
    entry: SpineRuntimeTrackEntryLike | undefined,
    playbackId: string,
    animation: string,
    onComplete: (playbackId: string, animation: string) => void,
  ) => {
    if (!entry) {
      return
    }
    entryMetadata.set(entry, { playbackId, animation, onComplete })
    if (!instance.state.addListener) {
      const previous = entry.listener?.complete
      entry.listener = {
        ...entry.listener,
        complete: (completedEntry) => {
          previous?.(completedEntry)
          if (!completedEntry.loop) {
            onComplete(playbackId, animation)
          }
        },
      }
    }
  }

  let lastSkinKey: string | undefined
  let lastLipSyncTrack: number | undefined

  const applySkin = (skin?: string, skins?: readonly string[]) => {
    const key = JSON.stringify([skin || '', skins || []])
    if (key === lastSkinKey) {
      return
    }
    lastSkinKey = key
    const skeleton = instance.skeleton
    if (skins && skins.length > 0 && adapter.Skin && skeleton.data?.findSkin) {
      const composite = new adapter.Skin('qua-composite')
      let added = 0
      for (const skinName of skins) {
        const found = skeleton.data.findSkin(skinName)
        if (found) {
          composite.addSkin?.(found)
          added += 1
        }
      }
      if (added > 0) {
        skeleton.setSkin?.(composite)
        skeleton.setSlotsToSetupPose?.()
        instance.invalidateFraming?.()
        return
      }
    }
    const primarySkin = skin || skins?.[0]
    if (primarySkin) {
      skeleton.setSkinByName?.(primarySkin)
      skeleton.setSlotsToSetupPose?.()
      instance.invalidateFraming?.()
    }
  }

  const updateWorld = () => {
    if (instance.physicsUpdateArg !== undefined) {
      instance.skeleton.updateWorldTransform?.(instance.physicsUpdateArg)
    }
    else {
      instance.skeleton.updateWorldTransform?.()
    }
  }

  return {
    resize: (width, height, dpr) => {
      instance.resize?.(width, height, dpr)
    },
    sync: (state) => {
      if (state.defaultMix !== undefined && instance.state.data) {
        instance.state.data.defaultMix = state.defaultMix
      }
      if (state.timeScale !== undefined) {
        instance.state.timeScale = state.timeScale
      }
      applySkin(state.skin, state.skins)
    },
    setSkin: (skin, skins) => {
      applySkin(skin, skins)
    },
    setTrack: (track, { onComplete }) => {
      const current = instance.state.getCurrent?.(track.trackIndex)
      const currentMeta = current ? entryMetadata.get(current) : undefined
      if (currentMeta?.playbackId === track.playbackId && !track.queue?.length) {
        if (track.mixDuration !== undefined) {
          current!.mixDuration = track.mixDuration
        }
        if (track.timeScale !== undefined) {
          current!.timeScale = track.timeScale
        }
        if (track.alpha !== undefined) {
          current!.alpha = track.alpha
        }
        return
      }
      const primary = instance.state.setAnimation(track.trackIndex, track.animation, track.loop ?? false)
      if (track.mixDuration !== undefined && primary) {
        primary.mixDuration = track.mixDuration
      }
      if (track.timeScale !== undefined && primary) {
        primary.timeScale = track.timeScale
      }
      if (track.alpha !== undefined && primary) {
        primary.alpha = track.alpha
      }
      bindEntryCompletion(primary, track.playbackId, track.animation, onComplete)

      for (const item of track.queue || []) {
        const queued = instance.state.addAnimation?.(track.trackIndex, item.animation, item.loop ?? false, item.delay ?? 0)
        if (queued) {
          if (item.mixDuration !== undefined) {
            queued.mixDuration = item.mixDuration
          }
          if (item.timeScale !== undefined) {
            queued.timeScale = item.timeScale
          }
          if (item.alpha !== undefined) {
            queued.alpha = item.alpha
          }
          bindEntryCompletion(queued, item.playbackId, item.animation, onComplete)
        }
      }
    },
    clearTrack: (trackIndex) => {
      instance.state.clearTrack?.(trackIndex)
    },
    applyLipSync: (lipSync, value) => {
      if (lipSync?.boneName) {
        const bone = instance.skeleton.findBone?.(lipSync.boneName)
        if (bone) {
          bone.scaleY = 1 + value
        }
      }
      if (lipSync?.animation) {
        const trackIndex = lipSync.trackIndex ?? DEFAULT_SPINE_LIP_SYNC_TRACK_INDEX
        if (value > 0.02) {
          const current = instance.state.getCurrent?.(trackIndex)
          if (!current || current.animation?.name !== lipSync.animation) {
            const entry = instance.state.setAnimation(trackIndex, lipSync.animation, true)
            if (entry) {
              entry.alpha = value
            }
          }
          else {
            current.alpha = value
          }
          lastLipSyncTrack = trackIndex
        }
        else if (lastLipSyncTrack === trackIndex) {
          instance.state.clearTrack?.(trackIndex)
          lastLipSyncTrack = undefined
        }
      }
    },
    update: (deltaSeconds) => {
      instance.state.update(deltaSeconds)
      instance.state.apply(instance.skeleton)
      updateWorld()
    },
    render: () => {
      instance.render(instance.skeleton)
    },
    dispose: () => {
      instance.dispose?.()
    },
  }
}

async function constructRuntimeInstance(
  context: SpineWebDriverMountContext,
  adapter: SpineWebGLRuntimeAdapter | SpineCanvasRuntimeAdapter,
  backend: 'webgl' | 'canvas',
): Promise<SpineRuntimeInstanceHandle> {
  const webglOpts: WebGLContextAttributes | undefined = backend === 'webgl'
    ? {
        alpha: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: Boolean((adapter as SpineWebGLRuntimeAdapter).preserveDrawingBuffer),
      }
    : undefined

  const glOr2d = backend === 'webgl'
    ? ((adapter as SpineWebGLRuntimeAdapter).createWebGLContext?.(context.canvas)
      || context.canvas.getContext('webgl2', webglOpts)
      || context.canvas.getContext('webgl', webglOpts))
    : context.canvas.getContext('2d')

  const webglAdapter = backend === 'webgl' ? (adapter as SpineWebGLRuntimeAdapter) : undefined
  const managedGl = webglAdapter?.ManagedWebGLRenderingContext && glOr2d
    ? new webglAdapter.ManagedWebGLRenderingContext(glOr2d, webglOpts)
    : glOr2d

  const pageByName = new Map(context.bundle.pages.map(page => [page.name, page]))
  const resolvePage = (path: string) => pageByName.get(path) || context.bundle.pages.find(page => page.path.endsWith(`/${path}`) || page.path === path) || context.bundle.pages[0]

  const decodedPageImages = new Map<SpineLoadedAtlasPage, ImageBitmap | HTMLImageElement>()
  const createdTextures: Array<{ dispose?: () => void }> = []
  if (webglAdapter?.GLTexture && !webglAdapter.createTexture) {
    if ('DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL' in webglAdapter.GLTexture) {
      webglAdapter.GLTexture.DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL = true
    }
    const rawGl = ((managedGl as { gl?: WebGLRenderingContext } | null)?.gl || glOr2d) as WebGLRenderingContext | null
    rawGl?.pixelStorei(rawGl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
    await Promise.all(
      context.bundle.pages.map(async (page) => {
        const img = await decodeImageBytes(page.bytes, page.mimeType || 'image/png', 'none')
        decodedPageImages.set(page, img)
      }),
    )
  }

  const createTexture = adapter.createTexture as
    | ((page: SpineLoadedAtlasPage, glContext: unknown) => unknown)
    | undefined
  const atlas = adapter.createAtlas
    ? await adapter.createAtlas(context.bundle.atlasText, context.bundle.pages, context)
    : adapter.TextureAtlas
      ? createTexture
        ? new adapter.TextureAtlas(
            context.bundle.atlasText,
            (path) => {
              const page = resolvePage(path)
              if (!page) {
                throw new Error(`Spine atlas page not found: ${path}`)
              }
              return createTexture(page, managedGl)
            },
          )
        : new adapter.TextureAtlas(context.bundle.atlasText)
      : undefined

  if (atlas && webglAdapter?.GLTexture && !webglAdapter.createTexture) {
    const atlasPages = (atlas as {
      pages?: Array<{ name?: string, texture?: unknown, setTexture?: (tex: unknown) => void }>
    }).pages
    if (Array.isArray(atlasPages)) {
      for (const atlasPage of atlasPages) {
        if (atlasPage.texture) {
          continue
        }
        const matched = atlasPage.name ? resolvePage(atlasPage.name) : context.bundle.pages[0]
        const decoded = matched ? decodedPageImages.get(matched) : undefined
        if (decoded && managedGl) {
          const glTexture = new webglAdapter.GLTexture(managedGl, decoded, false)
          createdTextures.push(glTexture)
          atlasPage.setTexture?.(glTexture)
        }
      }
    }
  }

  if (!atlas || !adapter.AtlasAttachmentLoader || !adapter.Skeleton || !adapter.AnimationStateData || !adapter.AnimationState) {
    throw new Error(`Incomplete Spine ${backend} runtime adapter: supply createInstance or Spine runtime constructors.`)
  }

  const loader = new adapter.AtlasAttachmentLoader(atlas)
  const skeletonData = context.bundle.format === 'binary'
    ? adapter.SkeletonBinary
      ? new adapter.SkeletonBinary(loader).readSkeletonData(context.bundle.skeletonBytes)
      : undefined
    : adapter.SkeletonJson
      ? new adapter.SkeletonJson(loader).readSkeletonData(context.bundle.skeletonText || '')
      : undefined

  if (!skeletonData) {
    throw new Error(`Spine ${backend} runtime adapter does not support ${context.bundle.format} skeletons.`)
  }

  const skeleton = new adapter.Skeleton(skeletonData)
  const stateData = new adapter.AnimationStateData(skeletonData)
  const state = new adapter.AnimationState(stateData)
  const physicsUpdateArg = adapter.physicsUpdateArg ?? webglAdapter?.Physics?.update

  if (backend === 'webgl' && webglAdapter) {
    const customRenderer = webglAdapter.createRenderer?.(context.canvas, managedGl, context.bundle)
    const sceneRenderer = !customRenderer && webglAdapter.SceneRenderer && managedGl
      ? new webglAdapter.SceneRenderer(context.canvas, managedGl, true)
      : undefined

    let cameraFramed = false
    let lastCanvasWidth = 0
    let lastCanvasHeight = 0
    let pixelRatio = context.devicePixelRatio

    const frameCamera = (skel: SpineRuntimeSkeletonLike) => {
      if (!sceneRenderer || context.canvas.width <= 0 || context.canvas.height <= 0) {
        return
      }
      lastCanvasWidth = context.canvas.width
      lastCanvasHeight = context.canvas.height
      if (skel.getBounds) {
        const offset = webglAdapter.Vector2 ? new webglAdapter.Vector2() : { x: 0, y: 0 }
        const size = webglAdapter.Vector2 ? new webglAdapter.Vector2() : { x: 0, y: 0 }
        if (physicsUpdateArg !== undefined) {
          skel.updateWorldTransform?.(physicsUpdateArg)
        }
        else {
          skel.updateWorldTransform?.()
        }
        skel.getBounds(offset, size, [])
        if (Number.isFinite(size.x) && Number.isFinite(size.y) && size.x > 1 && size.y > 1) {
          sceneRenderer.camera.position.x = offset.x + size.x / 2
          sceneRenderer.camera.position.y = offset.y + size.y / 2
          sceneRenderer.camera.setViewport(context.canvas.width, context.canvas.height)
          sceneRenderer.camera.zoom = Math.max(
            (size.x * 1.18) / context.canvas.width,
            (size.y * 1.18) / context.canvas.height,
          )
          sceneRenderer.camera.update()
          cameraFramed = true
          return
        }
      }
      // Without bounds, one skeleton unit covers one logical pixel.
      sceneRenderer.camera.setViewport(context.canvas.width, context.canvas.height)
      sceneRenderer.camera.zoom = 1 / pixelRatio
      sceneRenderer.camera.update()
    }

    return {
      skeleton,
      state,
      physicsUpdateArg,
      invalidateFraming: () => {
        cameraFramed = false
      },
      resize: (width, height, dpr) => {
        customRenderer?.resize?.(width, height, dpr)
        pixelRatio = dpr ?? pixelRatio
        cameraFramed = false
      },
      render: (skel) => {
        if (customRenderer) {
          customRenderer.render(skel)
          return
        }
        if (!sceneRenderer) {
          return
        }
        if (!cameraFramed || lastCanvasWidth !== context.canvas.width || lastCanvasHeight !== context.canvas.height) {
          frameCamera(skel)
        }
        const rawGl = ((managedGl as { gl?: WebGLRenderingContext } | null)?.gl || glOr2d) as WebGLRenderingContext | null
        if (rawGl && context.canvas.width > 0 && context.canvas.height > 0) {
          rawGl.viewport(0, 0, context.canvas.width, context.canvas.height)
          rawGl.clearColor(0, 0, 0, 0)
          rawGl.clear(rawGl.COLOR_BUFFER_BIT)
        }
        sceneRenderer.begin()
        sceneRenderer.drawSkeleton(skel, context.bundle.premultipliedAlpha)
        sceneRenderer.end()
      },
      dispose: () => {
        customRenderer?.dispose?.()
        sceneRenderer?.dispose()
        for (const tex of createdTextures) {
          tex.dispose?.()
        }
        for (const img of decodedPageImages.values()) {
          if ('close' in img && typeof img.close === 'function') {
            img.close()
          }
        }
        decodedPageImages.clear()
      },
    }
  }

  const canvasAdapter = adapter as SpineCanvasRuntimeAdapter
  const renderer = canvasAdapter.createRenderer?.(context.canvas, glOr2d as CanvasRenderingContext2D | null, context.bundle)
  const skeletonRenderer = !renderer && canvasAdapter.SkeletonRenderer && glOr2d
    ? new canvasAdapter.SkeletonRenderer(glOr2d as CanvasRenderingContext2D)
    : undefined
  let pixelRatio = context.devicePixelRatio

  return {
    skeleton,
    state,
    physicsUpdateArg: adapter.physicsUpdateArg,
    resize: (width, height, dpr) => {
      renderer?.resize?.(width, height, dpr)
      pixelRatio = dpr ?? pixelRatio
    },
    render: (skel) => {
      if (renderer) {
        renderer.render(skel)
      }
      else if (skeletonRenderer) {
        const ctx2d = glOr2d as CanvasRenderingContext2D
        ctx2d.setTransform(1, 0, 0, 1, 0, 0)
        ctx2d.clearRect(0, 0, context.canvas.width, context.canvas.height)
        // One skeleton unit covers one logical pixel, whatever the bitmap's density.
        ctx2d.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
        skeletonRenderer.draw(skel)
      }
    },
    dispose: () => renderer?.dispose?.(),
  }
}

export async function loadSpineSkeletonBundle(
  assets: QuaAssets,
  source: Readonly<SpineAssetSource>,
  extraPackages: readonly string[] = [],
): Promise<SpineLoadedSkeletonBundle> {
  const packages = collectDynamicPackageCandidates(source, extraPackages)
  const candidateTypes = collectDynamicAssetTypes(source.assetType)
  const skeletonMatch = await loadFirstDynamicAssetMatch(assets, candidateTypes, source.skeleton, packages, 'Spine')
  const prioritizedTypes = prioritizeDynamicAssetTypes(skeletonMatch.type, candidateTypes)

  const format: 'binary' | 'json' = /\.skel$/i.test(source.skeleton.trim()) ? 'binary' : 'json'
  const decoder = new TextDecoder()
  const skeletonText = format === 'json' ? decoder.decode(skeletonMatch.asset.data) : undefined

  const atlasPath = source.atlas || inferSpineAtlasPath(source.skeleton)
  const atlasMatch = await loadFirstDynamicAssetMatch(assets, prioritizedTypes, atlasPath, packages, 'Spine')
  const atlasText = decoder.decode(atlasMatch.asset.data)
  const pageNames = parseSpineAtlasPages(atlasText)

  const pages = await Promise.all(
    pageNames.map(async (pageName) => {
      const pagePath = resolveSpineRelativeAssetPath(atlasPath, pageName)
      const loaded = await loadFirstDynamicAssetMatch(assets, prioritizedTypes, pagePath, packages, 'Spine')
      return {
        name: pageName,
        path: pagePath,
        bytes: loaded.asset.data,
        ...(loaded.asset.mimeType ? { mimeType: loaded.asset.mimeType } : {}),
      }
    }),
  )

  return {
    skeletonPath: source.skeleton,
    atlasPath,
    format,
    skeletonBytes: skeletonMatch.asset.data,
    ...(skeletonText !== undefined ? { skeletonText } : {}),
    atlasText,
    pages,
    premultipliedAlpha: source.premultipliedAlpha ?? /^\s*pma\s*:\s*true\s*$/im.test(atlasText),
  }
}

export class SpineWebMountManager {
  private readonly mounts = new Map<string, SpineMountRecord>()
  private readonly bundleCache = new DynamicBundleCache<SpineLoadedSkeletonBundle>()
  private pipeline?: Pipeline
  private assets?: QuaAssets
  private assetUnsubscriber?: () => void
  private reportErrorFn?: QuaWebRendererController['reportError']
  private currentView?: Readonly<QuaViewProjection>
  private warnedMissingDriver = false
  private frameHandle?: number
  private frameTimer?: ReturnType<typeof setTimeout>
  private lastTickMs?: number
  private destroyed = false

  constructor(private readonly options: SpineWebRendererPluginOptions = {}) {}

  bindPluginContext(context: QuaWebRendererPluginContext): void {
    this.destroyed = false
    this.pipeline = context.getPipeline()
    this.reportErrorFn = context.reportError
    this.currentView = context.getViewState()
    this.syncAssetsSubscription(context.getAssets())
  }

  syncContext(controller: QuaWebRendererController, view: Readonly<QuaViewProjection>): void {
    this.destroyed = false
    this.pipeline = controller.getPipeline()
    this.reportErrorFn = (error, payload) => controller.reportError(error, payload)
    this.currentView = view
    this.syncAssetsSubscription(controller.getAssets())
  }

  syncExternalContext(options: {
    assets?: QuaAssets
    pipeline?: Pipeline
    onError?: QuaWebRendererController['reportError']
  }): void {
    this.destroyed = false
    if (options.pipeline)
      this.pipeline = options.pipeline
    if (options.onError)
      this.reportErrorFn = options.onError
    this.syncAssetsSubscription(options.assets)
  }

  mountTarget(
    document: Document,
    key: string,
    state: MountedSpineTargetState,
    previousCanvas?: HTMLCanvasElement | null,
  ): HTMLCanvasElement {
    const sourceSignature = createSourceSignature(state.source, state.extraPackages)
    const existing = this.mounts.get(key)
    let canvas: HTMLCanvasElement
    if (
      previousCanvas
      && existing
      && existing.canvas === previousCanvas
      && existing.sourceSignature === sourceSignature
    ) {
      canvas = previousCanvas
      this.configureCanvas(canvas, key, sourceSignature, state, existing.pixelRatio, Boolean(existing.handle))
      existing.state = state
      if (existing.handle) {
        this.syncHandle(existing)
      }
      else if (!existing.loading && !existing.failed && this.assets && this.options.driver) {
        void this.activateMount(existing)
      }
      this.ensureLoop()
      return canvas
    }

    if (existing) {
      this.disposeMount(key)
    }

    canvas = document.createElement('canvas')
    canvas.className = 'qua-spine-canvas'
    const pixelRatio = existing?.pixelRatio ?? readDevicePixelRatio(document.documentElement)
    this.configureCanvas(canvas, key, sourceSignature, state, pixelRatio)

    const record: SpineMountRecord = {
      key,
      canvas,
      sourceSignature,
      mountEpoch: 1,
      state,
      pixelRatio,
      activeTracks: new Map(),
      completedPlaybackIds: new Set(),
      loading: false,
    }
    this.mounts.set(key, record)
    void this.activateMount(record)
    this.ensureLoop()
    return canvas
  }

  disposeRetiredSubtree(root: Node): void {
    for (const canvas of collectDynamicCanvasesInSubtree(root, SPINE_CANVAS_KEY_ATTR)) {
      const key = canvas.getAttribute(SPINE_CANVAS_KEY_ATTR)
      if (key) {
        this.disposeMountIfCanvasMatches(key, canvas)
      }
    }
  }

  disposeMountIfCanvasMatches(key: string, canvas: HTMLCanvasElement): void {
    const existing = this.mounts.get(key)
    if (existing && existing.canvas === canvas) {
      this.disposeMount(key)
    }
  }

  disposeMount(key: string): void {
    const existing = this.mounts.get(key)
    if (!existing) {
      return
    }
    this.mounts.delete(key)
    existing.mountEpoch += 1
    this.disposeHandle(existing)
    if (this.mounts.size === 0) {
      this.stopLoop()
    }
  }

  private disposeHandle(record: SpineMountRecord): void {
    try {
      record.handle?.dispose()
    }
    catch (error) {
      this.reportRuntimeError(error, 'Failed to dispose Spine skeleton handle.', {
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
    }
    record.handle = undefined
  }

  destroy(): void {
    this.destroyed = true
    this.stopLoop()
    for (const key of [...this.mounts.keys()]) {
      this.disposeMount(key)
    }
    this.assetUnsubscriber?.()
    this.assetUnsubscriber = undefined
    this.assets = undefined
    this.bundleCache.clear()
  }

  private configureCanvas(
    canvas: HTMLCanvasElement,
    key: string,
    sourceSignature: string,
    state: MountedSpineTargetState,
    pixelRatio: number,
    hasHandle = false,
  ): void {
    canvas.setAttribute(SPINE_CANVAS_KEY_ATTR, key)
    canvas.setAttribute(SPINE_SKELETON_ATTR, state.source.skeleton)
    canvas.setAttribute(SPINE_PACKAGES_ATTR, sourceSignature)
    sizeDynamicCanvas(canvas, state.width, state.height, pixelRatio)
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    if (!this.options.driver) {
      canvas.setAttribute('data-spine-status', 'missing-driver')
    }
    else if (hasHandle) {
      canvas.setAttribute('data-spine-status', 'ready')
    }
    else {
      canvas.removeAttribute('data-spine-status')
    }
  }

  /** Follow the stage scale and DPR. Draw right after this, because resizing clears the canvas. */
  private syncPixelRatio(record: SpineMountRecord): void {
    const pixelRatio = readStagePixelRatio(record.canvas)
    if (pixelRatio === undefined || pixelRatio === record.pixelRatio) {
      return
    }
    record.pixelRatio = pixelRatio
    const { width, height } = record.state
    sizeDynamicCanvas(record.canvas, width, height, pixelRatio)
    record.handle?.resize?.(width, height, pixelRatio)
  }

  private async activateMount(record: SpineMountRecord): Promise<void> {
    if (!this.options.driver) {
      this.emitMissingDriverWarning(record.state.targetKind, record.state.targetId)
      return
    }
    if (!this.assets) {
      return
    }

    const epoch = record.mountEpoch
    record.loading = true
    record.failed = false
    try {
      const loaded = this.loadBundleCached(this.assets, record.state.source, record.state.extraPackages)
      record.loaded = loaded
      const bundle = record.bundle = await loaded.value
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch) {
        return
      }
      this.syncPixelRatio(record)
      const handle = await this.options.driver.mount({
        canvas: record.canvas,
        bundle,
        width: record.state.width,
        height: record.state.height,
        devicePixelRatio: record.pixelRatio,
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch) {
        handle.dispose()
        return
      }
      record.handle = handle
      record.canvas.setAttribute('data-spine-status', 'ready')
      this.syncHandle(record)
      record.handle.update?.(0, Date.now())
      record.handle.render?.()
      this.ensureLoop()
    }
    catch (error) {
      if (this.mounts.get(record.key) !== record || record.mountEpoch !== epoch)
        return
      record.failed = true
      record.canvas.setAttribute('data-spine-status', 'error')
      this.reportRuntimeError(error, `Failed to load Spine skeleton "${record.state.source.skeleton}".`, {
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
    }
    finally {
      if (record.mountEpoch === epoch)
        record.loading = false
    }
  }

  private handleAssetChange(change: AssetChange): void {
    this.bundleCache.invalidate(change)
    for (const record of this.mounts.values()) {
      if (record.loaded?.isAffectedBy(change))
        void this.refreshMount(record)
    }
  }

  /** Load a mounted model again after its files may have changed, and replace it only when they did. */
  private async refreshMount(record: SpineMountRecord): Promise<void> {
    const epoch = record.mountEpoch
    if (record.handle && this.assets) {
      const previous = record.loaded?.contentIdentity()
      const next = this.loadBundleCached(this.assets, record.state.source, record.state.extraPackages)
      // A model whose files are gone keeps its last state until the view drops it.
      if (!await next.value.then(() => true, () => false))
        return
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch)
        return
      record.loaded = next
      if (previous !== undefined && previous === next.contentIdentity())
        return
      this.disposeHandle(record)
      record.activeTracks.clear()
    }
    record.mountEpoch += 1
    await this.activateMount(record)
  }

  private loadBundleCached(
    assets: QuaAssets,
    source: SpineAssetSource,
    extraPackages: readonly string[],
  ): DynamicBundle<SpineLoadedSkeletonBundle> {
    const key = createSourceSignature(source, extraPackages)
    return this.bundleCache.load(key, assets, reader => loadSpineSkeletonBundle(reader, source, extraPackages))
  }

  private syncHandle(record: SpineMountRecord, nowMs = Date.now()): void {
    const handle = record.handle
    if (!handle) {
      return
    }
    const { state } = record
    handle.resize?.(state.width, state.height, record.pixelRatio)

    const lipSyncValue = this.computeLipSyncValue(record, nowMs)
    handle.sync?.({
      targetKind: state.targetKind,
      targetId: state.targetId,
      visible: state.visible,
      width: state.width,
      height: state.height,
      skin: state.skin,
      skins: state.skins,
      defaultMix: state.defaultMix,
      timeScale: state.timeScale,
      tracks: state.tracks,
      lipSync: state.lipSync,
      lipSyncValue,
    })

    handle.setSkin?.(state.skin, state.skins)
    if (lipSyncValue !== undefined) {
      handle.applyLipSync?.(state.lipSync, lipSyncValue)
    }

    const nextByIndex = new Map<number, SpineTrackEntryProjection>()
    for (const track of state.tracks) {
      nextByIndex.set(track.trackIndex, track)
    }

    for (const existingTrackIndex of [...record.activeTracks.keys()]) {
      if (!nextByIndex.has(existingTrackIndex)) {
        record.activeTracks.delete(existingTrackIndex)
        handle.clearTrack?.(existingTrackIndex)
      }
    }

    for (const track of state.tracks) {
      const signature = JSON.stringify({
        playbackId: track.playbackId,
        animation: track.animation,
        loop: track.loop ?? false,
        mixDuration: track.mixDuration,
        timeScale: track.timeScale,
        alpha: track.alpha,
        queue: track.queue || [],
      })
      const existingTrack = record.activeTracks.get(track.trackIndex)
      if (existingTrack?.signature === signature || record.completedPlaybackIds.has(track.playbackId)) {
        continue
      }
      const trackRecord: TrackRecord = {
        signature,
        playbackId: track.playbackId,
        queuedPlaybackIds: new Set((track.queue || []).map(item => item.playbackId)),
      }
      record.activeTracks.set(track.trackIndex, trackRecord)
      if (handle.setTrack) {
        void Promise.resolve(handle.setTrack(track, {
          onComplete: (playbackId, animation) => {
            this.handleAnimationCompleted(record, {
              playbackId,
              trackIndex: track.trackIndex,
              animation,
            }, track.playbackId === playbackId ? track.loop : findQueuedLoop(track, playbackId))
          },
          onError: (error) => {
            this.reportRuntimeError(error, `Spine animation "${track.animation}" failed.`, {
              targetKind: state.targetKind,
              targetId: state.targetId,
            })
          },
        })).catch((error) => {
          this.reportRuntimeError(error, `Spine animation "${track.animation}" failed.`, {
            targetKind: state.targetKind,
            targetId: state.targetId,
          })
        })
      }
    }
  }

  private computeLipSyncValue(record: SpineMountRecord, nowMs: number): number | undefined {
    const lipSync = record.state.lipSync
    if (lipSync?.enabled === false || lipSync?.mode === 'off') {
      return lipSync.min ?? 0
    }
    if (!this.pipeline || !this.currentView) {
      return undefined
    }
    const targetCharacterId = lipSync?.targetCharacterId ?? record.state.targetCharacterId
    const value = sampleWebDialogueLipSync({
      view: this.currentView,
      pipeline: this.pipeline,
      targetCharacterId,
      targetCharacterName: record.state.targetCharacterName,
      enabled: lipSync?.enabled,
      mode: lipSync?.mode,
      gain: lipSync?.gain,
      min: lipSync?.min,
      max: lipSync?.max,
      smoothing: lipSync?.smoothing,
      previousValue: record.lipSyncValue,
      now: nowMs,
    })
    record.lipSyncValue = value
    return value
  }

  private handleAnimationCompleted(
    record: SpineMountRecord,
    completion: SpineWebAnimationCompletion,
    loop?: boolean,
  ): void {
    if (loop || record.completedPlaybackIds.has(completion.playbackId)) {
      return
    }
    record.completedPlaybackIds.add(completion.playbackId)
    if (!this.pipeline) {
      return
    }
    void emitSpineRenderToLogic(this.pipeline, SpineRenderToLogicEvents.ANIMATION_ENDED, {
      targetKind: record.state.targetKind,
      targetId: record.state.targetId,
      playbackId: completion.playbackId,
      trackIndex: completion.trackIndex,
      animation: completion.animation,
    }).catch(() => {})
  }

  private ensureLoop(): void {
    if (this.destroyed || this.mounts.size === 0 || !this.options.driver) {
      return
    }
    if (this.frameHandle !== undefined || this.frameTimer !== undefined) {
      return
    }
    this.lastTickMs = Date.now()
    const step = () => {
      this.frameHandle = undefined
      this.frameTimer = undefined
      if (this.destroyed || this.mounts.size === 0) {
        return
      }
      const now = Date.now()
      const dtSec = Math.max(0, Math.min(0.1, (now - (this.lastTickMs ?? now)) / 1000))
      this.lastTickMs = now
      for (const record of this.mounts.values()) {
        if (!record.handle) {
          continue
        }
        this.syncPixelRatio(record)
        const lipSyncValue = this.computeLipSyncValue(record, now)
        if (lipSyncValue !== undefined) {
          record.handle.applyLipSync?.(record.state.lipSync, lipSyncValue)
          record.handle.sync?.({
            targetKind: record.state.targetKind,
            targetId: record.state.targetId,
            visible: record.state.visible,
            width: record.state.width,
            height: record.state.height,
            skin: record.state.skin,
            skins: record.state.skins,
            defaultMix: record.state.defaultMix,
            timeScale: record.state.timeScale,
            tracks: record.state.tracks,
            lipSync: record.state.lipSync,
            lipSyncValue,
          })
        }
        const completion = record.handle.update?.(dtSec, now)
        if (completion) {
          const matchingTrack = record.state.tracks.find(track => track.trackIndex === completion.trackIndex)
          const loop = matchingTrack?.playbackId === completion.playbackId
            ? matchingTrack.loop
            : matchingTrack
              ? findQueuedLoop(matchingTrack, completion.playbackId)
              : false
          this.handleAnimationCompleted(record, completion, loop)
        }
        record.handle.render?.()
      }
      this.scheduleNextTick(step)
    }
    this.scheduleNextTick(step)
  }

  private scheduleNextTick(step: () => void): void {
    if (this.destroyed || this.mounts.size === 0) {
      return
    }
    if (typeof requestAnimationFrame === 'function') {
      this.frameHandle = requestAnimationFrame(() => step())
    }
    else {
      this.frameTimer = setTimeout(step, 16)
    }
  }

  private stopLoop(): void {
    if (this.frameHandle !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frameHandle)
    }
    if (this.frameTimer !== undefined) {
      clearTimeout(this.frameTimer)
    }
    this.frameHandle = undefined
    this.frameTimer = undefined
    this.lastTickMs = undefined
  }

  private syncAssetsSubscription(nextAssets: QuaAssets | undefined): void {
    if (this.assets === nextAssets) {
      return
    }
    this.assetUnsubscriber?.()
    this.assetUnsubscriber = undefined
    this.assets = nextAssets
    this.bundleCache.clear()
    for (const record of this.mounts.values())
      record.failed = false
    if (nextAssets) {
      this.assetUnsubscriber = subscribeWebAssetChanges(nextAssets, change => this.handleAssetChange(change))
    }
  }

  private emitMissingDriverWarning(targetKind: 'instance' | 'character', targetId: string): void {
    if (this.warnedMissingDriver) {
      return
    }
    this.warnedMissingDriver = true
    const message = 'SpineWebRendererPlugin rendered a Spine skeleton without an injected SpineWebDriver; pass { driver } from your licensed Spine WebGL/Canvas adapter.'
    console.warn(`[quajs:renderer-web/spine] ${message}`)
    this.reportRuntimeError(new Error(message), message, {
      targetKind,
      targetId,
    })
  }

  private reportRuntimeError(
    error: unknown,
    message: string,
    target?: { targetKind: 'instance' | 'character', targetId: string },
  ): void {
    if (this.pipeline) {
      void emitSpineRenderToLogic(this.pipeline, SpineRenderToLogicEvents.ERROR, {
        message,
        error,
        ...(target ? { targetKind: target.targetKind, targetId: target.targetId } : {}),
      }).catch(() => {})
    }
    void this.reportErrorFn?.(error, {
      message,
      phase: 'spine:render',
      pluginName: '@quajs/renderer-web/spine',
      metadata: target,
    })
  }
}

export function createSpineWebRendererPlugin(options: SpineWebRendererPluginOptions = {}): QuaWebDomRendererPlugin {
  const manager = new SpineWebMountManager(options)
  let unregisterCharacterVisual: (() => void) | undefined

  const renderCharacterVisual = (
    context: {
      controller: QuaWebRendererController
      document: Document
      view: Readonly<QuaViewProjection>
      previousElement?: Element | null
    },
    character: Readonly<ViewCharacterProjection>,
  ): HTMLElement | null | undefined => {
    const resolved = resolveCharacterSpineProjection(character, getSpineViewProjection(context.view))
    if (!resolved) {
      return undefined
    }
    manager.syncContext(context.controller, context.view)

    const key = `character:${character.id}`
    const width = resolved.width ?? options.defaultCharacterSize?.width ?? DEFAULT_CHARACTER_SIZE.width
    const height = resolved.height ?? options.defaultCharacterSize?.height ?? DEFAULT_CHARACTER_SIZE.height
    const previousCanvas = findDynamicCanvasByKey(context.previousElement, SPINE_CANVAS_KEY_ATTR, key)
    const canvas = manager.mountTarget(context.document, key, {
      targetKind: 'character',
      targetId: character.id,
      targetCharacterId: character.id,
      targetCharacterName: character.name,
      source: {
        skeleton: resolved.skeleton,
        atlas: resolved.atlas,
        assetType: resolved.assetType,
        premultipliedAlpha: resolved.premultipliedAlpha,
        contentPackageId: resolved.contentPackageId,
        requiredRuntimePackages: resolved.requiredRuntimePackages,
        metadata: resolved.metadata,
      },
      extraPackages: resolved.requiredRuntimePackages,
      visible: character.visible !== false,
      width,
      height,
      skin: resolved.skin,
      skins: resolved.skins,
      defaultMix: resolved.defaultMix,
      timeScale: resolved.timeScale,
      tracks: resolved.tracks,
      lipSync: resolved.lipSync,
    }, previousCanvas)

    const container = context.document.createElement('div')
    container.className = 'qua-character-spine'
    container.setAttribute('data-character-spine-id', character.id)
    container.setAttribute('data-spine-skeleton', resolved.skeleton)
    assignData(container, 'data-spine-skin', resolved.skins?.join('+') || resolved.skin)
    assignData(container, 'data-spine-status', canvas.getAttribute('data-spine-status'))
    applyDynamicCharacterContainerStyles(container, resolved, width, height)

    container.append(canvas)
    return container
  }

  const makePlaneLayer = (plane: SpineStagePlane, id: string, order: number) => ({
    id,
    order,
    plane,
    render: (context: QuaWebDomLayerContext, previous?: Node) => renderSpineStandaloneLayer(context, plane, manager, options, previous),
    update: (context: QuaWebDomLayerContext, node: Node) => updateSpineStandaloneLayer(context, plane, node, options),
    dispose: (node: Node) => {
      manager.disposeRetiredSubtree(node)
    },
  })

  return defineWebRendererPlugin({
    name: '@quajs/renderer-web/spine',
    setup(pluginContext) {
      const webContext = pluginContext as QuaWebRendererPluginContext
      manager.bindPluginContext(webContext)
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = registerWebCharacterVisualRenderer(pluginContext.getPipeline(), {
        id: 'spine',
        canRender: (character, view) => Boolean(resolveCharacterSpineProjection(character, getSpineViewProjection(view))),
        render: renderCharacterVisual,
        dispose: node => manager.disposeRetiredSubtree(node),
      })
    },
    destroy() {
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = undefined
      manager.destroy()
    },
    layers: [
      makePlaneLayer('scene', 'spine-scene', 19),
      makePlaneLayer('subject', 'spine-subject', 29),
      makePlaneLayer('stage', 'spine-stage', 36),
    ],
  })
}

export const spineWebRendererPlugin = createSpineWebRendererPlugin()

export const SPINE_QUI_TAG = 'spine'

export interface SpineQuiProps {
  skeleton: string
  atlas?: string
  assetType?: AssetType
  premultipliedAlpha?: boolean
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks?: readonly SpineTrackEntryProjection[]
  lipSync?: SpineLipSyncConfig
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Record<string, unknown>
}

/** Typed TSX `<SpineEmbed />` component wrapping `<Embed type="spine" />` with full QSS styling. */
export const SpineEmbed = defineQuiEmbed<SpineQuiProps>(SPINE_QUI_TAG)

export interface SpineQuiEmbedOptions extends SpineWebRendererPluginOptions {
  assets?: QuaAssets
  getAssets?: () => QuaAssets | undefined
  pipeline?: Pipeline
  onError?: QuaWebRendererController['reportError']
}

/** Create a `@quajs/quaui/web` `embeds.spine` handler mounting Spine canvases inside `<Embed />`. */
export function createSpineQuiEmbed(options: SpineQuiEmbedOptions = {}): DomEmbedHandler {
  const manager = new SpineWebMountManager(options)
  let sequence = 0

  const toTargetState = (
    embed: Parameters<DomEmbedHandler>[1],
    context: Parameters<DomEmbedHandler>[2],
  ): MountedSpineTargetState | undefined => {
    const embedProps = embed.props || {}
    const skeleton = typeof embedProps.skeleton === 'string' && embedProps.skeleton.trim()
      ? embedProps.skeleton.trim()
      : (typeof embed.src === 'string' ? embed.src.trim() : '')
    if (!skeleton)
      return undefined
    const width = Math.max(1, context.contentBounds.width || context.node.bounds.width || options.defaultInstanceSize?.width || DEFAULT_INSTANCE_SIZE.width)
    const height = Math.max(1, context.contentBounds.height || context.node.bounds.height || options.defaultInstanceSize?.height || DEFAULT_INSTANCE_SIZE.height)
    const metadata = typeof embedProps.metadata === 'object' && embedProps.metadata !== null && !Array.isArray(embedProps.metadata)
      ? embedProps.metadata as Record<string, unknown>
      : undefined
    const requiredRuntimePackages = Array.isArray(embedProps.requiredRuntimePackages)
      ? embedProps.requiredRuntimePackages.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : context.provenance?.requiredRuntimePackages
    return {
      targetKind: 'instance',
      targetId: context.node.id,
      source: {
        skeleton,
        atlas: typeof embedProps.atlas === 'string' ? embedProps.atlas : undefined,
        assetType: typeof embedProps.assetType === 'string' ? embedProps.assetType as AssetType : undefined,
        premultipliedAlpha: typeof embedProps.premultipliedAlpha === 'boolean' ? embedProps.premultipliedAlpha : undefined,
        contentPackageId: typeof embedProps.contentPackageId === 'string' ? embedProps.contentPackageId : context.provenance?.contentPackageId,
        requiredRuntimePackages,
        metadata,
      },
      extraPackages: requiredRuntimePackages || runtimePackageCandidatesFromMetadata(metadata) || [],
      visible: context.node.visible !== false,
      width,
      height,
      skin: typeof embedProps.skin === 'string' ? embedProps.skin : undefined,
      skins: Array.isArray(embedProps.skins) ? embedProps.skins.filter((s): s is string => typeof s === 'string') : undefined,
      defaultMix: typeof embedProps.defaultMix === 'number' ? embedProps.defaultMix : undefined,
      timeScale: typeof embedProps.timeScale === 'number' ? embedProps.timeScale : undefined,
      tracks: Array.isArray(embedProps.tracks) ? embedProps.tracks as readonly SpineTrackEntryProjection[] : [],
      lipSync: typeof embedProps.lipSync === 'object' && embedProps.lipSync !== null ? embedProps.lipSync as SpineLipSyncConfig : undefined,
    }
  }

  const applyCanvasFit = (canvas: HTMLCanvasElement, context: Parameters<DomEmbedHandler>[2]) => {
    canvas.style.objectFit = context.node.style?.objectFit || 'contain'
    if (context.node.style?.objectPosition) {
      canvas.style.objectPosition = `${context.node.style.objectPosition.x * 100}% ${context.node.style.objectPosition.y * 100}%`
    }
  }

  return (container, embed, initialContext) => {
    const mountKey = `qui:${initialContext.node.id}:${++sequence}`
    let mountedCanvas: HTMLCanvasElement | null = null

    const syncMount = (nextEmbed: Parameters<DomEmbedHandler>[1], context: Parameters<DomEmbedHandler>[2]) => {
      manager.syncExternalContext({
        assets: options.getAssets?.() ?? options.assets,
        pipeline: options.pipeline,
        onError: options.onError,
      })
      const state = toTargetState(nextEmbed, context)
      if (!state) {
        if (mountedCanvas) {
          manager.disposeMountIfCanvasMatches(mountKey, mountedCanvas)
          mountedCanvas.remove()
          mountedCanvas = null
        }
        return
      }
      const nextCanvas = manager.mountTarget(container.ownerDocument, mountKey, state, mountedCanvas)
      applyCanvasFit(nextCanvas, context)
      if (nextCanvas !== mountedCanvas) {
        container.replaceChildren(nextCanvas)
        mountedCanvas = nextCanvas
      }
    }

    syncMount(embed, initialContext)
    return {
      update(nextEmbed, nextContext) {
        syncMount(nextEmbed, nextContext)
      },
      dispose() {
        if (mountedCanvas) {
          manager.disposeMountIfCanvasMatches(mountKey, mountedCanvas)
          mountedCanvas.remove()
          mountedCanvas = null
        }
      },
    }
  }
}

function renderSpineStandaloneLayer(
  context: QuaWebDomLayerContext,
  plane: SpineStagePlane,
  manager: SpineWebMountManager,
  options: SpineWebRendererPluginOptions,
  previous?: Node,
): Node | undefined {
  manager.syncContext(context.controller, context.view)
  const projection = getSpineViewProjection(context.view)
  const now = Date.now()
  const instances = Object.values(projection?.instances || {})
    .filter(instance => instance.plane === plane && instance.visible !== false)
    .map(instance => projectSpineInstance(instance, context.view.animations, now))

  if (instances.length === 0) {
    return undefined
  }

  const stageLayout = resolveStageLayout(context.view.layout)
  const layer = context.document.createElement('div')
  layer.className = `qua-spine-layer qua-spine-layer--${plane}`
  layer.setAttribute('data-spine-plane', plane)
  layer.style.position = 'absolute'
  layer.style.inset = '0'
  layer.style.pointerEvents = 'none'

  for (const instance of instances) {
    const key = `instance:${instance.id}`
    const width = instance.width ?? options.defaultInstanceSize?.width ?? DEFAULT_INSTANCE_SIZE.width
    const height = instance.height ?? options.defaultInstanceSize?.height ?? DEFAULT_INSTANCE_SIZE.height
    const speaker = resolveDynamicSpeakingCharacter(context.view, instance.lipSync?.targetCharacterId, instance.speakingCharacterId)
    const previousCanvas = findDynamicCanvasByKey(previous, SPINE_CANVAS_KEY_ATTR, key)
    const canvas = manager.mountTarget(context.document, key, {
      targetKind: 'instance',
      targetId: instance.id,
      targetCharacterId: speaker?.id ?? instance.lipSync?.targetCharacterId ?? instance.speakingCharacterId,
      targetCharacterName: speaker?.name,
      source: {
        skeleton: instance.skeleton,
        atlas: instance.atlas,
        assetType: instance.assetType,
        premultipliedAlpha: instance.premultipliedAlpha,
        contentPackageId: instance.contentPackageId,
        requiredRuntimePackages: instance.requiredRuntimePackages,
        metadata: instance.metadata,
      },
      extraPackages: runtimePackageCandidatesFromMetadata(instance.metadata) || [],
      visible: instance.visible !== false,
      width,
      height,
      skin: instance.skin,
      skins: instance.skins,
      defaultMix: instance.defaultMix,
      timeScale: instance.timeScale,
      tracks: instance.tracks,
      lipSync: instance.lipSync,
    }, previousCanvas)

    const wrapper = context.document.createElement('div')
    wrapper.className = 'qua-spine-instance'
    wrapper.setAttribute('data-spine-id', instance.id)
    wrapper.setAttribute('data-spine-plane', plane)
    wrapper.setAttribute('data-spine-skeleton', instance.skeleton)
    assignData(wrapper, 'data-spine-skin', instance.skins?.join('+') || instance.skin)
    assignData(wrapper, 'data-spine-status', canvas.getAttribute('data-spine-status'))
    applyDynamicStageInstanceStyles(wrapper, instance, stageLayout.logicalWidth, stageLayout.logicalHeight, width, height)
    wrapper.append(canvas)
    layer.append(wrapper)
  }

  return layer
}

function updateSpineStandaloneLayer(
  context: QuaWebDomLayerContext,
  plane: SpineStagePlane,
  node: Node,
  options: SpineWebRendererPluginOptions,
): void {
  if (!(node instanceof HTMLElement)) {
    return
  }
  const projection = getSpineViewProjection(context.view)
  if (!projection) {
    return
  }
  const stageLayout = resolveStageLayout(context.view.layout)
  const now = Date.now()
  for (const instance of Object.values(projection.instances || {})) {
    if (instance.plane !== plane) {
      continue
    }
    const wrapper = node.querySelector(`[data-spine-id="${escapeDynamicAttrSelector(instance.id)}"]`)
    if (!(wrapper instanceof HTMLElement)) {
      continue
    }
    const projected = projectSpineInstance(instance, context.view.animations, now)
    const width = projected.width ?? options.defaultInstanceSize?.width ?? DEFAULT_INSTANCE_SIZE.width
    const height = projected.height ?? options.defaultInstanceSize?.height ?? DEFAULT_INSTANCE_SIZE.height
    applyDynamicStageInstanceStyles(wrapper, projected, stageLayout.logicalWidth, stageLayout.logicalHeight, width, height)
  }
}

function getSpineViewProjection(view: Readonly<QuaViewProjection>): SpineViewProjection | undefined {
  return view.plugins?.[SPINE_PLUGIN_ID] as SpineViewProjection | undefined
}

function createSourceSignature(source: Readonly<SpineAssetSource>, extraPackages: readonly string[]): string {
  return JSON.stringify({
    skeleton: source.skeleton,
    atlas: source.atlas || inferSpineAtlasPath(source.skeleton),
    assetType: source.assetType || '',
    pma: source.premultipliedAlpha ?? false,
    packages: collectDynamicPackageCandidates(source, extraPackages) || [],
  })
}

function findQueuedLoop(track: Readonly<SpineTrackEntryProjection>, playbackId: string): boolean {
  return Boolean(track.queue?.find(item => item.playbackId === playbackId)?.loop)
}
