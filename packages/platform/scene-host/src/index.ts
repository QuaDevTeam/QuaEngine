import type { AudioLiveEffectState } from '@quajs/audio-effects'

export type SceneHostResourceKind = 'texture' | 'spriteFrame' | 'audio' | 'video' | 'font' | 'renderTexture' | 'custom'
export type SceneHostPlane = 'root' | 'frame' | 'viewport' | 'stage' | 'scene' | 'subject' | 'safe' | 'screen'
export type SceneHostInputKind = 'pointer' | 'keyboard' | 'gamepad' | 'focus'

export interface SceneHostVec2 {
  x: number
  y: number
}

export interface SceneHostSize {
  width: number
  height: number
}

export interface SceneHostTextMetrics extends SceneHostSize {
  /** From the top of a single line to its baseline, where `setNodeText` draws it with `wrap: false` in a box of its line height. */
  baseline?: number
}

export interface SceneHostRect extends SceneHostVec2, SceneHostSize {}

export interface SceneHostInsets {
  top: number
  right: number
  bottom: number
  left: number
}

/**
 * Parent-local logical units, top-left origin, +Y down. x/y position the
 * untransformed top-left; anchors (0..1, top-left = 0,0) set the rotation/scale pivot.
 * The stage node alone maps logical units into container units.
 */
export interface SceneHostTransform {
  x?: number
  y?: number
  width?: number
  height?: number
  scaleX?: number
  scaleY?: number
  /** Clockwise degrees. */
  rotation?: number
  opacity?: number
  /**
   * Standard deviation, in the node's units, of a Gaussian blur of the node
   * drawn together with its children.
   */
  blur?: number
  zIndex?: number
  anchorX?: number
  anchorY?: number
  clip?: Partial<SceneHostRect>
}

export interface SceneHostTextStyle {
  fontFamily?: string
  fontSize?: number
  fontWeight?: string | number
  fontStyle?: string
  lineHeight?: number
  color?: string
  align?: string
  letterSpacing?: number
  verticalAlign?: 'top' | 'center' | 'bottom'
  /** False for a piece of a line that is already broken. Draw it on one line, even when it is a little wider than its node. */
  wrap?: boolean
  padding?: { top: number, right: number, bottom: number, left: number }
}

/** Native drawing options, in logical units; hosts may support a subset. */
export interface SceneHostBoxStyle {
  /** Optional semantic decoration; unsupported hosts may draw a plain box. */
  shape?: 'chevron-down' | 'chevron-up'
  boxShadow?: { color: string, offsetX: number, offsetY: number, blurRadius: number, spreadRadius: number, inset: boolean }
  backgroundColor?: string
  backgroundGradient?: { kind: 'linear' | 'radial', angleDegrees?: number, centerX?: number, centerY?: number, radius?: number, stops: { color: string, position: number }[] }
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  borderTopWidth?: number
  borderRightWidth?: number
  borderBottomWidth?: number
  borderLeftWidth?: number
  borderTopColor?: string
  borderRightColor?: string
  borderBottomColor?: string
  borderLeftColor?: string
}

export type SceneHostSpriteMode = 'sprite' | 'video' | 'sliced' | 'tiled'
export type SceneHostBlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'add' | string

export interface SceneHostSpriteFrame extends SceneHostRect {
  offsetX?: number
  offsetY?: number
}

export interface SceneHostSpriteFilter {
  /** Gaussian standard deviation in the sprite's logical layout pixels. */
  blur?: number
  brightness?: number
  contrast?: number
  saturate?: number
  hueRotate?: number
  grayscale?: number
  sepia?: number
  /**
   * At most eight color matrices, applied in order after the amounts above. Each
   * has red, green and blue rows of `[r, g, b, offset]` for straight-alpha sRGB,
   * and its result is clamped to 0..1.
   */
  color?: readonly (readonly (readonly [number, number, number, number])[])[]
  dropShadow?: string
}

export interface SceneHostSpriteMask {
  assetName?: string
  assetType?: string
  resource?: SceneHostResource
  resourceId?: string
  mode?: string
  position?: string
  size?: string
  repeat?: string
}

export interface SceneHostSpriteComposition {
  blendMode?: SceneHostBlendMode
  isolation?: boolean
  filter?: Readonly<SceneHostSpriteFilter>
  mask?: Readonly<SceneHostSpriteMask>
}

export interface SceneHostSpriteStateOptions {
  resource?: SceneHostResource
  resourceId?: string
  tint?: string
  opacity?: number
  metadata?: Record<string, unknown>
}

export interface SceneHostSpriteOptions {
  /** Video transport intent; native hosts may implement a subset. */
  video?: { paused?: boolean, playbackId?: string, onResult?: (outcome: 'ended' | 'error') => void, loop?: boolean, muted?: boolean, volume?: number, playbackRate?: number, seekMs?: number, offsetMs?: number }
  lighting?: { ambient?: readonly number[], shade?: { color: readonly number[], from: readonly number[], to: readonly number[] } }
  mode?: SceneHostSpriteMode
  /** The drawn size of one repeat of a `tiled` sprite, from the node's top-left corner. Defaults to the image's own size. */
  tile?: Readonly<{ width: number, height: number }>
  slice?: Partial<SceneHostInsets>
  fill?: boolean
  contentInsets?: Partial<SceneHostInsets>
  tint?: string
  opacity?: number
  frame?: Readonly<SceneHostSpriteFrame>
  mask?: Readonly<SceneHostSpriteMask>
  blendMode?: SceneHostBlendMode
  filter?: Readonly<SceneHostSpriteFilter>
  composition?: Readonly<SceneHostSpriteComposition>
  states?: Partial<Record<string, SceneHostSpriteStateOptions>>
  metadata?: Record<string, unknown>
}

export type SceneHostControlKind
  = | 'button'
    | 'input'
    | 'textarea'
    | 'select'
    | 'toggle'
    | 'slider'
    | 'panel'
    | 'tab'
    | 'label'

export interface SceneHostControlOption {
  label: string
  value: string
  selected?: boolean
  disabled?: boolean
  metadata?: Record<string, unknown>
}

export interface SceneHostControlOptions {
  kind: SceneHostControlKind
  value?: string
  checked?: boolean
  options?: readonly SceneHostControlOption[]
  min?: number
  max?: number
  step?: number
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
  selected?: boolean
  label?: string
  description?: string
  metadata?: Record<string, unknown>
}

export interface SceneHostNode {
  readonly id: string
  readonly kind: string
  name?: string
}

export interface SceneHostHitTestResult {
  node: SceneHostNode
  metadata?: Record<string, unknown>
}

export interface SceneHostResource {
  readonly id: string
  readonly kind: SceneHostResourceKind
  readonly source?: string
  readonly mimeType?: string
  readonly width?: number
  readonly height?: number
  readonly duration?: number
  /** Native projection details; never used as asset identity or game state. */
  readonly metadata?: Readonly<{ renderTexture?: boolean }>
  native?: unknown
}

export interface SceneHostAudioSpatial {
  enabled: boolean
  panningModel: 'hrtf' | 'equalpower'
  distanceModel: 'linear' | 'inverse' | 'exponential'
  x: number
  y: number
  z: number
  azimuthDeg: number
  elevationDeg: number
  distance: number
  refDistance: number
  maxDistance: number
  rolloffFactor: number
  orientationX: number
  orientationY: number
  orientationZ: number
  coneInnerAngle: number
  coneOuterAngle: number
  coneOuterGain: number
  bakedBinaural: boolean
  /** Acoustics of the scene's place at this track's level; absent when the track stays dry. */
  room?: {
    sizeMeters: number
    decayMs: number
    damping: number
    level: number
  }
}

export interface SceneHostAudioListener {
  positionX: number
  positionY: number
  positionZ: number
  forwardX: number
  forwardY: number
  forwardZ: number
  upX: number
  upY: number
  upZ: number
}

export interface SceneHostAudioHandle {
  readonly id: string
  play: () => Promise<void> | void
  pause: () => Promise<void> | void
  stop: () => Promise<void> | void
  setVolume: (volume: number) => void
  setLoop: (loop: boolean) => void
  setPlaybackRate?: (rate: number) => void
  setEq?: (bands: readonly unknown[]) => void
  setSpatial?: (spatial: SceneHostAudioSpatial | undefined) => void
  /** All live effects of the track, in their order. `trackId` starts their noise and gaps. */
  setEffects?: (effects: readonly AudioLiveEffectState[], trackId: string) => void
  seek?: (positionMs: number) => Promise<void> | void
  getPosition?: () => number | undefined
  onEnded?: (listener: () => void) => SceneHostDisposer
  dispose: () => Promise<void> | void
}

export interface SceneHostFileInfo {
  path: string
  size: number
  mtime?: number
}

export interface SceneHostInputEvent {
  kind: SceneHostInputKind
  phase?: 'down' | 'up' | 'move' | 'wheel' | 'focus' | 'blur'
  /** Container-local coordinates with top-left origin, before stage unscaling. */
  x?: number
  y?: number
  key?: string
  code?: string
  repeat?: boolean
  targetNode?: SceneHostNode
  /**
   * Pointer input has the DOM's `button` (0 primary, 1 middle, 2 right),
   * `pointerType` and a `pointerId` that tells fingers apart. The wheel has
   * `deltaX` and `deltaY`. Pointer and keyboard input have the modifier keys
   * `shift`, `ctrl`, `alt` and `meta`. What a host leaves out is the primary
   * button of a mouse without modifiers.
   */
  metadata?: Record<string, unknown>
}

export type SceneHostDisposer = () => void
export type SceneHostInputListener = (event: SceneHostInputEvent) => Promise<void> | void

export interface SceneRuntimeHost {
  now: () => number
  /** Apply the engine-owned renderer frame limit; 0 restores the host default. */
  setTargetFrameRate?: (framesPerSecond: number) => void
  warn?: (message: string, metadata?: Record<string, unknown>) => void
  error?: (message: string, metadata?: Record<string, unknown>) => void
}

export interface SceneNodeHost {
  getRootNode: () => SceneHostNode
  /** Optional scene inspection for host tooling; contains only transient nodes. */
  getNodeChildren?: (node: SceneHostNode) => readonly SceneHostNode[]
  createNode: (kind: string, options?: { name?: string, parent?: SceneHostNode }) => SceneHostNode
  destroyNode: (node: SceneHostNode) => void
  appendChild: (parent: SceneHostNode, child: SceneHostNode) => void
  removeChild: (parent: SceneHostNode, child: SceneHostNode) => void
  clearChildren: (node: SceneHostNode) => void
  setNodeVisible: (node: SceneHostNode, visible: boolean) => void
  setNodeTransform: (node: SceneHostNode, transform: SceneHostTransform) => void
  /**
   * Measure text with the fonts `setNodeText` draws, wrapped to `maxWidth`. With
   * `wrap: false` it is one line, whose spaces at the end count, and `maxWidth` is left out.
   */
  measureText?: (text: string, style: SceneHostTextStyle, maxWidth?: number) => SceneHostTextMetrics | undefined
  setNodeText: (node: SceneHostNode, text: string, style?: SceneHostTextStyle) => void
  setNodeRichText: (node: SceneHostNode, markup: string, style?: SceneHostTextStyle) => void
  setNodeSprite: (node: SceneHostNode, resource?: SceneHostResource, options?: SceneHostSpriteOptions) => void
  setNodeControl?: (node: SceneHostNode, control: SceneHostControlOptions) => void
  setNodeColor?: (node: SceneHostNode, color?: string) => void
  setNodeBoxStyle?: (node: SceneHostNode, style: SceneHostBoxStyle) => void
  setNodeMetadata?: (node: SceneHostNode, metadata: Record<string, unknown>) => void
  getNodeMetadata?: (node: SceneHostNode) => Record<string, unknown> | undefined
  /** Input point is already in logical stage coordinates; exclude hidden subtrees. */
  hitTest?: (root: SceneHostNode, point: SceneHostVec2, options?: {
    metadataKey?: string
    metadataKeys?: readonly string[]
    includeInvisible?: boolean
    /** Ids of nodes to leave out, with everything inside of them. */
    exclude?: readonly string[]
  }) => SceneHostHitTestResult | undefined
  getContainerSize: () => SceneHostSize
  getDevicePixelRatio?: () => number
  getSafeAreaInsets?: () => Partial<{ top: number, right: number, bottom: number, left: number }>
  onLayoutChange?: (listener: () => void) => SceneHostDisposer
}

export interface SceneAssetHost {
  loadBytes: (source: string) => Promise<Uint8Array>
  writeBytes: (path: string, bytes: Uint8Array) => Promise<void>
  readBytes: (path: string) => Promise<Uint8Array | undefined>
  deleteFile: (path: string) => Promise<void>
  listFiles: (root: string) => Promise<SceneHostFileInfo[]>
  /** Acquire one resource lease. Shared IDs must preserve identity and requested kind. */
  createResource: (kind: SceneHostResourceKind, data: Uint8Array, options?: {
    id?: string
    source?: string
    mimeType?: string
    metadata?: Record<string, unknown>
  }) => Promise<SceneHostResource>
  /** Acquire one lease for a native resource; release it when no longer used. */
  loadResource?: (kind: SceneHostResourceKind, source: string, options?: {
    id?: string
    mimeType?: string
    metadata?: Record<string, unknown>
  }) => Promise<SceneHostResource | undefined>
  /** Acquire an additional lease for an already live resource. */
  retainResource?: (resource: SceneHostResource) => void
  /** Release one lease; the last release destroys the host-owned native resource. */
  releaseResource: (resource: SceneHostResource) => void
}

export interface SceneAudioHost {
  createAudioHandle: (resource: SceneHostResource, options?: {
    id?: string
    loop?: boolean
    volume?: number
    playbackRate?: number
    bus?: string
    spatial?: SceneHostAudioSpatial
  }) => Promise<SceneHostAudioHandle>
  setBusVolume?: (bus: string, volume: number) => void
  setBusEq?: (bus: string, bands: readonly unknown[]) => void
  setListener?: (listener: SceneHostAudioListener | undefined) => void
}

export interface SceneHostFontFaceOptions {
  id: string
  family: string
  assetName: string
  bundleName?: string
  locale?: string
  style?: string
  weight?: string | number
  stretch?: string
  display?: string
  unicodeRange?: string
  featureSettings?: string
  variationSettings?: string
  ascentOverride?: string
  descentOverride?: string
  lineGapOverride?: string
  contentPackageId?: string
  metadata?: Record<string, unknown>
}

export interface SceneFontHost {
  registerFontFace: (resource: SceneHostResource, options: SceneHostFontFaceOptions) => Promise<void> | void
  unregisterFontFace: (id: string) => Promise<void> | void
}

export interface SceneStorageHost {
  writeText: (path: string, value: string) => Promise<void>
  readText: (path: string) => Promise<string | undefined>
  writeBytes: (path: string, value: Uint8Array) => Promise<void>
  readBytes: (path: string) => Promise<Uint8Array | undefined>
  delete: (path: string) => Promise<void>
  list: (root: string) => Promise<SceneHostFileInfo[]>
  ensureDir: (path: string) => Promise<void>
  move?: (from: string, to: string) => Promise<void>
}

export interface SceneInputHost {
  onInput: (listener: SceneHostInputListener) => SceneHostDisposer
}

export interface SceneCaptureHost {
  captureBackdrop?: (viewport: SceneHostRect, options?: { downsample?: number }) => Promise<{ resource: SceneHostResource, dispose: () => void }>

  captureNode: (node: SceneHostNode, options?: {
    mimeType?: string
    quality?: number
    maxWidth?: number
    maxHeight?: number
  }) => Promise<SceneHostCaptureResult>
}

export interface SceneHostCaptureResult {
  bytes: Uint8Array
  mimeType: string
  width?: number
  height?: number
  capturedAt: number
}

export interface SceneSchedulerHost {
  requestFrame: (callback: (timestamp: number) => void) => number
  cancelFrame: (handle: number) => void
  setTimeout: (callback: () => void, ms: number) => number
  clearTimeout: (handle: number) => void
}

export interface SceneHostLive2DModelOptions {
  id: string
  modelPath: string
  mocBytes: Uint8Array
  manifestJson: unknown
  textures: ReadonlyArray<{ path: string, bytes: Uint8Array, mimeType?: string }>
  physicsJson?: unknown
  poseJson?: unknown
  expressions?: Readonly<Record<string, unknown>>
  motions?: Readonly<Record<string, readonly unknown[]>>
  width?: number
  height?: number
  expression?: string
  motion?: {
    playbackId: string
    group: string
    index?: number
    name?: string
    priority?: number
    loop?: boolean
    fadeInMs?: number
    fadeOutMs?: number
    speed?: number
  }
  params?: ReadonlyArray<{ id: string, value: number, weight?: number }>
  lipSync?: Record<string, unknown>
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: { enabled?: boolean, x?: number, y?: number }
  contentPackageId?: string
  metadata?: Record<string, unknown>
}

export interface SceneHostLive2DHandle {
  update?: (options: Readonly<SceneHostLive2DModelOptions>) => Promise<void> | void
  playMotion?: (
    motion: NonNullable<SceneHostLive2DModelOptions['motion']>,
    callbacks?: { onComplete?: () => void },
  ) => Promise<void> | void
  onMotionEnded?: (listener: (payload: { playbackId: string, group: string, index?: number, name?: string }) => void) => SceneHostDisposer
  dispose: () => Promise<void> | void
}

export interface SceneLive2DHost {
  mountModel: (node: SceneHostNode, options: SceneHostLive2DModelOptions) => Promise<SceneHostLive2DHandle> | SceneHostLive2DHandle
}

export interface SceneHostSpineTrackOptions {
  trackIndex: number
  playbackId: string
  animation: string
  loop?: boolean
  mixDuration?: number
  timeScale?: number
  alpha?: number
  queue?: ReadonlyArray<{
    playbackId: string
    animation: string
    loop?: boolean
    delay?: number
    mixDuration?: number
    timeScale?: number
    alpha?: number
  }>
}

export interface SceneHostSpineSkeletonOptions {
  id: string
  skeletonPath: string
  atlasPath: string
  format: 'binary' | 'json'
  skeletonBytes: Uint8Array
  skeletonText?: string
  atlasText: string
  pages: ReadonlyArray<{ name: string, path: string, bytes: Uint8Array, mimeType?: string }>
  premultipliedAlpha?: boolean
  width?: number
  height?: number
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SceneHostSpineTrackOptions[]
  lipSync?: Record<string, unknown>
  contentPackageId?: string
  metadata?: Record<string, unknown>
}

export interface SceneHostSpineHandle {
  update?: (options: Readonly<SceneHostSpineSkeletonOptions>) => Promise<void> | void
  onAnimationEnded?: (listener: (payload: { playbackId: string, trackIndex: number, animation: string }) => void) => SceneHostDisposer
  dispose: () => Promise<void> | void
}

export interface SceneSpineHost {
  mountSkeleton: (node: SceneHostNode, options: SceneHostSpineSkeletonOptions) => Promise<SceneHostSpineHandle> | SceneHostSpineHandle
}

export interface SceneHostEmbedMountOptions {
  id: string
  nodeId?: string
  type?: string
  src?: string
  width?: number
  height?: number
  props?: Record<string, unknown>
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Record<string, unknown>
}

export interface SceneHostEmbedHandle {
  update?: (options: Readonly<SceneHostEmbedMountOptions>) => Promise<void> | void
  onEvent?: (listener: (event: string, payload?: Record<string, unknown>) => void) => SceneHostDisposer
  dispose: () => Promise<void> | void
}

export interface SceneEmbedHost {
  mountEmbed: (
    node: SceneHostNode,
    options: SceneHostEmbedMountOptions,
  ) => Promise<SceneHostEmbedHandle | undefined> | SceneHostEmbedHandle | undefined
}

export interface SceneHostCapabilities {
  localFiles?: boolean
  remoteFiles?: boolean
  writableStorage?: boolean
  input?: boolean
  audioEq?: boolean
  audioSpatial?: boolean
  audioHrtf?: boolean
  audioRoom?: boolean
  audioEffects?: boolean
  audioGainAboveUnity?: boolean
  audioPlaybackRate?: boolean
  video?: boolean
  capture?: boolean
  fonts?: boolean
  nativeAssets?: boolean
  live2d?: boolean
  spine?: boolean
  embed?: boolean
}

export interface SceneRuntimeHostBundle {
  runtime: SceneRuntimeHost
  nodes: SceneNodeHost
  assets: SceneAssetHost
  audio: SceneAudioHost
  fonts?: SceneFontHost
  live2d?: SceneLive2DHost
  spine?: SceneSpineHost
  embed?: SceneEmbedHost
  storage: SceneStorageHost
  input: SceneInputHost
  capture?: SceneCaptureHost
  scheduler: SceneSchedulerHost
  capabilities?: SceneHostCapabilities
}

export type SceneHost = SceneRuntimeHostBundle
