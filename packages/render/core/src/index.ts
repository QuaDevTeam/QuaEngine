import type { EventListener, Pipeline, PipelineContext } from '@quajs/pipeline'

export type {
  RendererActionOptions,
  RendererActions,
  RendererAdvanceInterceptor,
} from './actions'
export { createRendererActions } from './actions'
export type {
  ProjectedTrackValue,
} from './animation'
export {
  applyTrackValues,
  cloneBackground,
  cloneBackgroundLayer,
  cloneCharacter,
  cloneUnknownRecord,
  collectTrackValues,
  easeProgress,
} from './animation'
export type {
  RendererAssetSource,
  RendererController,
  RendererControllerSnapshot,
  RendererControllerSnapshotListener,
} from './controller'
export { splitGraphemes } from './graphemes'
export type {
  ResolvedStageLayout,
  StageClientPoint,
  StageClientRectOrigin,
  StageContainerSize,
  StageHitTestPoint,
  StageLogicalPoint,
  StageRenderPlane,
  StageSafeArea,
  StageSafeAreaInsets,
} from './layout'
export {
  clientPointToStageLogical,
  resolveStageLayout,
  stageLogicalToClientPoint,
} from './layout'
export type {
  MotionProjection,
} from './projection'
export {
  projectAudioProjection,
  projectBackground,
  projectCharacter,
  projectCharacters,
  projectChoices,
  projectDialogue,
  projectEffect,
  projectLayerShaders,
  projectMotionTarget,
  projectRichText,
  projectStageMotion,
  projectUiOverlay,
} from './projection'
export type {
  ResolvedSpriteSkinProjection,
  ResolvedSpriteSkinState,
  SpriteInsets,
  SpriteSkinAssetDefinition,
  SpriteSkinDefinition,
  SpriteSkinManifest,
  SpriteSkinReference,
  SpriteSkinStateDefinition,
  SpriteSkinStateName,
  UiSkinControlKind,
} from './skin'
export {
  getSpriteSkinManifestPath,
  getUiSkinDefaults,
  getUiSkinProjection,
  normalizeSpritePath,
  resolveSpriteAssetPath,
  resolveSpriteSkin,
  resolveSpriteSkinReference,
  resolveUiChoiceSkinReference,
  resolveUiControlSkinReference,
  resolveUiOverlaySkinReference,
  resolveUiSkinReference,
  resolveUiSkinState,
  resolveUiThemeId,
  stripCharactersRoot,
} from './skin'

export enum LogicToRenderEvents {
  SCENE_INIT = 'scene/init',
  SCENE_CHANGE = 'scene/change',
  SCENE_DESTROY = 'scene/destroy',
  GAME_OVER = 'game/over',
  VIEW_UPDATE = 'view/update',
  BACKGROUND_SET = 'background/set',
  BACKGROUND_PREPARE = 'background/prepare',
  BACKGROUND_CLEAR = 'background/clear',
  UI_SHOW = 'ui/show',
  UI_HIDE = 'ui/hide',
  UI_UPDATE = 'ui/update',
  CHARACTER_SHOW = 'character/show',
  CHARACTER_HIDE = 'character/hide',
  CHARACTER_MOVE = 'character/move',
  CHARACTER_EXPRESSION = 'character/expression',
  CHARACTER_SPRITE = 'character/sprite',
  DIALOGUE_SHOW = 'dialogue/show',
  DIALOGUE_HIDE = 'dialogue/hide',
  DIALOGUE_UPDATE = 'dialogue/update',
  DIALOGUE_CHOICE = 'dialogue/choice',
  EFFECT_FADE_IN = 'effect/fade_in',
  EFFECT_FADE_OUT = 'effect/fade_out',
  EFFECT_SHAKE = 'effect/shake',
  EFFECT_FLASH = 'effect/flash',
  GAME_SAVE = 'game/save',
  SLOT_UPDATED = 'slot/updated',
  SAVE_PREVIEW_CAPTURE_REQUEST = 'save_preview/capture_request',
  GAME_LOAD = 'game/load',
  GAME_PAUSE = 'game/pause',
  GAME_RESUME = 'game/resume',
  ASSET_CHANGED = 'asset/changed',
  RUNTIME_PACKAGE_PLUGIN = 'runtime_package/plugin',
  RUNTIME_PACKAGE_UNLOAD = 'runtime_package/unload',
  RUNTIME_PACKAGE_FAULT = 'runtime_package/fault',
  RUNTIME_PACKAGE_UPGRADE_REQUIRED = 'runtime_package/upgrade_required',
  SYSTEM_MESSAGE = 'system/message',
  SYSTEM_ERROR = 'system/error',
}

export enum RenderToLogicEvents {
  USER_CLICK = 'user/click',
  USER_KEY_PRESS = 'user/key_press',
  USER_INPUT_COMMAND = 'user/input_command',
  USER_TEXT_INPUT = 'user/text_input',
  USER_ADVANCE = 'user/advance',
  USER_CHOICE_SELECT = 'user/choice_select',
  FLOW_CONTROL_SET_MODE_REQUEST = 'flow_control/set_mode_request',
  FLOW_CONTROL_START_AUTO_REQUEST = 'flow_control/start_auto_request',
  FLOW_CONTROL_STOP_AUTO_REQUEST = 'flow_control/stop_auto_request',
  FLOW_CONTROL_START_SKIP_REQUEST = 'flow_control/start_skip_request',
  FLOW_CONTROL_STOP_SKIP_REQUEST = 'flow_control/stop_skip_request',
  FLOW_CONTROL_START_FAST_FORWARD_REQUEST = 'flow_control/start_fast_forward_request',
  FLOW_CONTROL_STOP_FAST_FORWARD_REQUEST = 'flow_control/stop_fast_forward_request',
  GAME_SAVE_REQUEST = 'game/save_request',
  SAVE_PREVIEW_CAPTURE_RESULT = 'save_preview/capture_result',
  SAVE_PREVIEW_CAPTURE_ERROR = 'save_preview/capture_error',
  GAME_LOAD_REQUEST = 'game/load_request',
  UI_INTENT = 'ui/intent',
  UI_REQUEST_OPEN = 'ui/request_open',
  UI_REQUEST_CLOSE = 'ui/request_close',
  UI_REQUEST_UPDATE = 'ui/request_update',
  WINDOW_FOCUS = 'window/focus',
  WINDOW_BLUR = 'window/blur',
  ASSET_LOADED = 'asset/loaded',
  ASSET_ERROR = 'asset/error',
  RENDER_ERROR = 'render/error',
  RENDER_READY = 'render/ready',
  RENDER_DESTROYED = 'render/destroyed',
  SCENE_READY = 'scene/ready',
  VIDEO_RESULT = 'video/result',
  BACKGROUND_READY = 'background/ready',
  EMBED_EVENT = 'embed/event',
}

export type EngineEvents = LogicToRenderEvents | RenderToLogicEvents

export type ViewLayoutOrientation = 'landscape' | 'portrait'
export type ViewLayoutScaleMode = 'fit'
export type ViewLayoutPreset = ViewLayoutOrientation

export interface ViewLayoutProjection {
  orientation: ViewLayoutOrientation
  width: number
  height: number
  /** Fixed logical scene aspect ratio. Renderers fit and center this ratio inside their container. */
  aspectRatio: number
  minAspectRatio: number
  maxAspectRatio: number
  scaleMode: ViewLayoutScaleMode
}

export type ViewLayoutInput
  = | ViewLayoutPreset
    | (Partial<ViewLayoutProjection> & {
      preset?: ViewLayoutPreset
    })

export const QUA_LANDSCAPE_LAYOUT: ViewLayoutProjection = {
  orientation: 'landscape',
  width: 1920,
  height: 1080,
  aspectRatio: 16 / 9,
  minAspectRatio: 16 / 10,
  maxAspectRatio: 16 / 9,
  scaleMode: 'fit',
}

export const QUA_PORTRAIT_LAYOUT: ViewLayoutProjection = {
  orientation: 'portrait',
  width: 1080,
  height: 2340,
  aspectRatio: 9 / 19.5,
  minAspectRatio: 9 / 21,
  maxAspectRatio: 9 / 16,
  scaleMode: 'fit',
}

export const QUA_LAYOUT_PRESETS: Readonly<Record<ViewLayoutPreset, ViewLayoutProjection>> = {
  landscape: QUA_LANDSCAPE_LAYOUT,
  portrait: QUA_PORTRAIT_LAYOUT,
}

export function createViewLayoutProjection(input: ViewLayoutInput = 'landscape'): ViewLayoutProjection {
  const patch: Partial<ViewLayoutProjection> & { preset?: ViewLayoutPreset } = typeof input === 'string' ? {} : input
  const base = getViewLayoutPreset(typeof input === 'string' ? input : patch.preset || patch.orientation || 'landscape')
  const width = positiveNumber(patch.width, base.width)
  const height = positiveNumber(patch.height, base.height)
  const preferredAspectRatio = positiveNumber(patch.aspectRatio, width / height)
  let minAspectRatio = positiveNumber(patch.minAspectRatio, base.minAspectRatio)
  let maxAspectRatio = positiveNumber(patch.maxAspectRatio, base.maxAspectRatio)

  if (minAspectRatio > maxAspectRatio) {
    const nextMin = maxAspectRatio
    maxAspectRatio = minAspectRatio
    minAspectRatio = nextMin
  }

  return {
    orientation: base.orientation,
    width,
    height,
    aspectRatio: clamp(preferredAspectRatio, minAspectRatio, maxAspectRatio),
    minAspectRatio,
    maxAspectRatio,
    scaleMode: patch.scaleMode || base.scaleMode,
  }
}

export type BackgroundMode = 'image' | 'video' | 'layered'

export type BackgroundLayerAssetType = 'images' | 'video' | 'characters' | string
export type BackgroundFit = 'cover' | 'contain' | 'fill' | 'none' | 'scale-down'
export type BackgroundBlendMode
  = | 'normal'
    | 'multiply'
    | 'screen'
    | 'overlay'
    | 'darken'
    | 'lighten'
    | 'color-dodge'
    | 'color-burn'
    | 'hard-light'
    | 'soft-light'
    | 'difference'
    | 'exclusion'
    | 'hue'
    | 'saturation'
    | 'color'
    | 'luminosity'
    | string

export interface BackgroundFilterProjection {
  blur?: number
  brightness?: number
  contrast?: number
  saturate?: number
  hueRotate?: number
  grayscale?: number
  sepia?: number
  dropShadow?: string
  invert?: number
}

export interface BackgroundMaskProjection {
  assetName?: string
  assetType?: BackgroundLayerAssetType
  mode?: 'alpha' | 'luminance' | 'match-source' | string
  position?: string
  size?: string
  repeat?: string
}

export interface BackgroundCompositionProjection {
  blendMode?: BackgroundBlendMode
  isolation?: boolean
  filter?: Readonly<BackgroundFilterProjection>
  mask?: Readonly<BackgroundMaskProjection>
}

export interface ViewVideoBackgroundProjection {
  /** Correlation token for one playback, including repeated plays of the same asset. */
  playbackId?: string
  assetName: string
  loop?: boolean
  muted?: boolean
  volume?: number
  playbackRate?: number
  seekMs?: number
  offsetMs?: number
  poster?: string
  transition?: TransitionIntent
  metadata?: Readonly<Record<string, unknown>>
}

export interface ViewBackgroundLayerProjection {
  id: string
  assetName: string
  assetType?: BackgroundLayerAssetType
  /** Original playback slot while a transition assigns temporary paint IDs. */
  videoSlot?: string
  video?: Readonly<ViewVideoBackgroundProjection>
  visible?: boolean
  fit?: BackgroundFit
  origin?: string
  width?: number | string
  height?: number | string
  x?: number
  y?: number
  scale?: number
  rotation?: number
  opacity?: number
  composition?: Readonly<BackgroundCompositionProjection>
  zIndex?: number
  transition?: TransitionIntent
  metadata?: Readonly<Record<string, unknown>>
}

/** Include a retained image/video base underneath independently authored layers. */
export function resolveBackgroundLayers(background: Readonly<ViewBackgroundProjection>): readonly ViewBackgroundLayerProjection[] {
  const layers = background.layers || []
  const assetName = background.video?.assetName || background.assetName
  if (!assetName)
    return layers
  let baseId = 'qua-background-base'
  while (layers.some(layer => layer.id === baseId))
    baseId += '-base'
  return [{
    id: baseId,
    assetName,
    assetType: background.video ? 'video' : 'images',
    ...(background.video && { videoSlot: 'base' }),
    video: background.video,
    fit: background.fit,
    origin: background.origin,
    metadata: background.video?.metadata || background.metadata,
    zIndex: Math.min(0, ...layers.map(layer => layer.zIndex ?? 0)) - 1,
  }, ...layers]
}

/** Authored 2D subject grading; no inferred geometry, normals or game state. */
export interface CharacterLightingProjection {
  /** sRGB channel multipliers; 1 is unchanged. Web clamps each to [0, 1.5]. */
  ambient?: readonly [number, number, number]
  /** Broad painted shade across each composed sprite, masked by its original alpha. */
  shade?: {
    color: readonly [number, number, number]
    /** Normalized sprite-box coordinates, independent of stage pixels and DPR. */
    from: readonly [number, number]
    to: readonly [number, number]
  }
}

/** Reusable, serializable transition. Coordinates and filter values use stage units. */
export interface BackgroundTransitionKeyframe {
  /** Normalized time in [0, 1]. */
  offset: number
  value: number
  easing?: AnimationTimingFunction
}
export type BackgroundTransitionProperty = 'opacity' | 'x' | 'y' | 'scale' | 'rotation'
  | 'composition.filter.blur' | 'composition.filter.brightness' | 'composition.filter.contrast'
  | 'composition.filter.saturate' | 'composition.filter.grayscale' | 'composition.filter.sepia'
  | 'composition.filter.hueRotate' | 'composition.filter.invert'
export type BackgroundTransitionTracks = Partial<Record<BackgroundTransitionProperty, readonly BackgroundTransitionKeyframe[]>>
/**
 * Both backends expose sampleFrom(uv), sampleTo(uv), progress and params (vec4).
 * UV origin is top-left. Colors and outputs are premultiplied RGBA.
 * Sources define transition(uv): WGSL vec2<f32> -> vec4<f32>, GLSL vec2 -> vec4.
 */
export interface BackgroundTransitionShader {
  wgsl: string
  glsl: string
  params?: readonly [number, number, number, number]
}
export interface BackgroundTransitionIntent extends TransitionIntent {
  incoming?: BackgroundTransitionTracks
  outgoing?: BackgroundTransitionTracks
  shader?: BackgroundTransitionShader
}
export interface BackgroundTransitionPictures {
  from: Readonly<ViewBackgroundProjection>
  to: Readonly<ViewBackgroundProjection>
}

export interface BackgroundShaderProjection {
  pictures?: BackgroundTransitionPictures
  shader: BackgroundTransitionShader
  progress: number
  incomingLayerIds: readonly string[]
}

export interface ViewBackgroundProjection {
  /** Temporary readiness token; engine owns its lifetime. */
  preparationId?: string
  /** Engine-owned destination used to settle interrupted save/load transitions. */
  transitionTarget?: Readonly<ViewBackgroundProjection>
  /** Complete pictures for premultiplied crossfade on compositing backends. */
  crossfade?: BackgroundTransitionPictures & { progress: number }
  shaderTransition?: BackgroundShaderProjection
  mode: BackgroundMode
  /** Scene-authored character material; absent means the original sprite colors. */
  characterLighting?: Readonly<CharacterLightingProjection>
  assetName?: string
  fit?: BackgroundFit
  origin?: string
  width?: number | string
  height?: number | string
  x?: number
  y?: number
  scale?: number
  rotation?: number
  opacity?: number
  composition?: Readonly<BackgroundCompositionProjection>
  transition?: BackgroundTransitionIntent
  video?: Readonly<ViewVideoBackgroundProjection>
  layers?: readonly Readonly<ViewBackgroundLayerProjection>[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface ViewCharacterProjection {
  id: string
  name: string
  visible: boolean
  sprite?: string
  expression?: string
  position?: CharacterPosition
  opacity?: number
  layer?: number
  metadata?: Readonly<Record<string, unknown>>
}

export interface CharacterPosition {
  x?: number
  y?: number
  xPercent?: number
  yPercent?: number
  scale?: number
  rotation?: number
  anchor?: 'left' | 'center' | 'right' | string
}

export type TextProjectionLength = number | string

export interface RichTextStyleProjection {
  fontFamily?: string
  fontSize?: TextProjectionLength
  fontWeight?: number | string
  fontStyle?: 'normal' | 'italic' | 'oblique' | string
  lineHeight?: number | string
  letterSpacing?: TextProjectionLength
  color?: string
  backgroundColor?: string
  textAlign?: 'left' | 'center' | 'right' | 'justify' | string
  textDecoration?: string
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize' | string
  opacity?: number
  x?: number
  y?: number
  scale?: number
  rotation?: number
}

export interface RichTextSpanProjection extends RichTextStyleProjection {
  id?: string
  text: string
  ruby?: string
  ariaLabel?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface RichTextBlockProjection extends RichTextStyleProjection {
  id?: string
  type?: 'paragraph' | 'line' | string
  spans: readonly Readonly<RichTextSpanProjection>[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface RichTextDocumentProjection extends RichTextStyleProjection {
  kind: 'rich-text'
  blocks: readonly Readonly<RichTextBlockProjection>[]
  metadata?: Readonly<Record<string, unknown>>
}

export type RichTextContent = string | Readonly<RichTextDocumentProjection>

export function isRichTextDocument(value: RichTextContent | unknown): value is Readonly<RichTextDocumentProjection> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && (value as { kind?: unknown }).kind === 'rich-text')
}

export function richTextToPlainText(content: RichTextContent): string {
  if (typeof content === 'string') {
    return content
  }
  return content.blocks
    .map(block => block.spans.map(span => span.text).join(''))
    .join('\n')
}

export interface ViewUiSkinDefaultsProjection {
  button?: string
  panel?: string
  input?: string
  tab?: string
  toggle?: string
  [control: string]: string | undefined
}

export interface ViewUiPluginProjection {
  themeId?: string
  defaults?: Readonly<ViewUiSkinDefaultsProjection>
}

export interface ViewUiSceneHostProjection {
  sceneId: string
  sceneActive: boolean
  sources: readonly string[]
  returnCheckpointId?: string
  reason?: string
}

export type ViewUiScenePresentation = 'overlay' | 'scene'
export type ViewUiOverlayRenderMode = 'ui' | 'render-only'

export type BuiltinOverlayStack = 'hud' | 'overlay' | 'modal' | 'toast'

export interface ViewOverlayStackPlacement {
  overlayStack?: string
  stackPriority?: number
  zIndex?: number
}

export interface ResolvedOverlayStackPlacement {
  overlayStack: string
  stackPriority: number
  zIndex: number
  effectiveZIndex: number
}

export interface ResolveOverlayStackPlacementOptions {
  overlayStack?: string
  stackPriority?: number
  zIndex?: number
}

export type ResolveUiOverlayStackPlacementDefaults
  = | ResolveOverlayStackPlacementOptions
    | ((elementId: string, overlay: Readonly<ViewUiOverlayProjection>) => ResolveOverlayStackPlacementOptions)

export const DEFAULT_OVERLAY_STACK_PRIORITIES: Readonly<Record<BuiltinOverlayStack, number>> = {
  hud: 0,
  overlay: 100,
  modal: 200,
  toast: 300,
}

export const DEFAULT_UI_OVERLAY_Z_INDEXES = {
  ui: 0,
  backlog: 50,
  settings: 60,
  gallery: 70,
  achievementBoard: 80,
  achievementToast: 0,
} as const

export const OVERLAY_STACK_Z_INDEX_STRIDE = 1_000_000

/**
 * Renderer-facing default UI shell/chrome for a UI scene. "Chrome" here means
 * visual-novel UI furniture, not a browser/WebView. This is engine-owned
 * presentation metadata; renderers project it and may not use it as
 * authoritative state.
 */
export interface ViewUiSceneOverlayProjection extends Readonly<Record<string, unknown>>, ViewOverlayStackPlacement {
  variant?: string
  skinId?: string
  background?: Readonly<Record<string, unknown>>
  /**
   * Set to false when a UI scene must render without default visual-novel UI
   * shell/chrome such as dialogue, choices, HUD buttons, or quick menus.
   */
  defaultChrome?: boolean
  hideHud?: boolean
  hideDialogue?: boolean
}

/**
 * UI pages such as menu, save/load, settings, gallery, and backlog are modeled
 * as UI scenes even when they are rendered as overlays. `presentation` decides
 * whether the page behaves as an overlay over the current story or as an
 * independent system scene with its own default UI shell/chrome.
 */
export interface ViewUiSceneProjection extends Readonly<Record<string, unknown>> {
  id: string
  presentation?: ViewUiScenePresentation
  renderMode?: ViewUiOverlayRenderMode
  interactive?: boolean
  surface?: Readonly<ViewUiOverlaySurfaceProjection>
  overlay?: Readonly<ViewUiSceneOverlayProjection>
}

export interface ViewUiOverlaySurfaceProjection extends Readonly<Record<string, unknown>> {
  key: string
  pageTransition?: import('@quajs/quaui/runtime').PageTransitionSpec
  /** Normalized point in the aspect-safe rectangle that follows the device safe area. */
  safeAreaAnchor?: readonly [number, number]
  props?: Readonly<Record<string, unknown>>
}

export interface ViewUiOverlayProjection extends Readonly<Record<string, unknown>>, ViewOverlayStackPlacement {
  skinId?: string
  renderMode?: ViewUiOverlayRenderMode
  interactive?: boolean
  surface?: Readonly<ViewUiOverlaySurfaceProjection>
  scene?: Readonly<ViewUiSceneProjection>
}

export interface ViewChoicePresentationProjection extends Readonly<object> {
  skinId?: string
  title?: string
  subtitle?: string
  description?: string
  thumbnail?: Readonly<object>
  background?: Readonly<object>
  image?: Readonly<object>
  metadata?: Readonly<Record<string, unknown>>
}

export interface ViewDialogueProjection {
  revision?: number
  visible: boolean
  characterId?: string
  characterName?: string
  avatar?: Readonly<DialogueAvatarProjection>
  speaker?: RichTextContent
  speakerStyle?: RichTextStyleProjection
  text: RichTextContent
  mode?: 'say' | 'narration'
  typewriter?: Readonly<DialogueTypewriterProjection>
  metadata?: Readonly<Record<string, unknown>>
}

export interface DialogueAvatarProjection {
  type?: 'images' | 'characters'
  name: string
  runtimePackageId?: string
  alt?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface DialogueTypewriterSoundProjection {
  assetKey: string
  everyCharacters?: number
  intervalMs?: number
  gainDb?: number
  playbackRate?: number
  contentPackageId?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface DialogueTypewriterProjection {
  enabled?: boolean
  charactersPerSecond?: number
  durationMs?: number
  syncWithVoice?: boolean
  revealOnAdvance?: boolean
  sound?: Readonly<DialogueTypewriterSoundProjection>
  metadata?: Readonly<Record<string, unknown>>
}

export interface ViewChoiceProjection {
  id: string
  text: string
  enabled: boolean
  /** Opaque structured engine target. Renderers carry it but must not resolve it. */
  target?: Readonly<object>
  unavailable?: Readonly<object>
  presentation?: Readonly<ViewChoicePresentationProjection>
  metadata?: Readonly<Record<string, unknown>>
}

export interface ViewUiProjection {
  /** False hides all UI planes while retaining scene artwork and UI state. */
  visible: boolean
  host?: Readonly<ViewUiSceneHostProjection>
  overlays?: Readonly<Record<string, ViewUiOverlayProjection>>
}

export function resolveActiveUiSceneProjection(
  overlays: Readonly<Record<string, ViewUiOverlayProjection>> | undefined,
  placementDefaults: ResolveUiOverlayStackPlacementDefaults = {},
): ViewUiSceneProjection | undefined {
  if (!overlays) {
    return undefined
  }
  const scenes = Object.entries(overlays)
    .filter((entry): entry is [string, ViewUiOverlayProjection & { scene: ViewUiSceneProjection }] =>
      uiOverlayIsVisible(entry[1]) && Boolean(entry[1].scene?.id))
    .sort((left, right) => {
      const placement = compareResolvedOverlayStackPlacement(
        resolveUiOverlayStackPlacement(left[1], resolveUiOverlayPlacementDefaults(placementDefaults, left[0], left[1])),
        resolveUiOverlayStackPlacement(right[1], resolveUiOverlayPlacementDefaults(placementDefaults, right[0], right[1])),
        left[0],
        right[0],
      )
      if (placement !== 0) {
        return placement
      }
      const presentation = uiScenePresentationRank(left[1].scene) - uiScenePresentationRank(right[1].scene)
      return presentation === 0 ? left[0].localeCompare(right[0]) : presentation
    })
  return scenes[scenes.length - 1]?.[1].scene
}

export function resolveOverlayStackPlacement(
  placement: Readonly<ViewOverlayStackPlacement> | undefined,
  defaults: ResolveOverlayStackPlacementOptions = {},
): ResolvedOverlayStackPlacement {
  const overlayStack = normalizeOverlayStack(placement?.overlayStack, defaults.overlayStack || 'overlay')
  const stackPriority = resolveOverlayStackPriority(overlayStack, placement?.stackPriority, defaults.stackPriority)
  const zIndex = finiteNumber(placement?.zIndex, finiteNumber(defaults.zIndex, 0))
  return {
    overlayStack,
    stackPriority,
    zIndex,
    effectiveZIndex: stackPriority * OVERLAY_STACK_Z_INDEX_STRIDE + zIndex,
  }
}

export function resolveUiOverlayStackPlacement(
  overlay: Readonly<ViewUiOverlayProjection> | undefined,
  defaults: ResolveOverlayStackPlacementOptions = {},
): ResolvedOverlayStackPlacement {
  const sceneOverlay = overlay?.scene?.overlay
  return resolveOverlayStackPlacement({
    overlayStack: overlay?.overlayStack ?? sceneOverlay?.overlayStack,
    stackPriority: overlay?.stackPriority ?? sceneOverlay?.stackPriority,
    zIndex: overlay?.zIndex ?? sceneOverlay?.zIndex,
  }, defaults)
}

export function compareOverlayStackPlacement(
  left: Readonly<ViewOverlayStackPlacement> | undefined,
  right: Readonly<ViewOverlayStackPlacement> | undefined,
  leftId = '',
  rightId = '',
  defaults: ResolveOverlayStackPlacementOptions = {},
): number {
  return compareResolvedOverlayStackPlacement(
    resolveOverlayStackPlacement(left, defaults),
    resolveOverlayStackPlacement(right, defaults),
    leftId,
    rightId,
  )
}

export function compareUiOverlayStackPlacement(
  left: readonly [string, Readonly<ViewUiOverlayProjection>],
  right: readonly [string, Readonly<ViewUiOverlayProjection>],
  defaults: ResolveOverlayStackPlacementOptions = {},
): number {
  return compareResolvedOverlayStackPlacement(
    resolveUiOverlayStackPlacement(left[1], defaults),
    resolveUiOverlayStackPlacement(right[1], defaults),
    left[0],
    right[0],
  )
}

export function compareResolvedOverlayStackPlacement(
  left: Readonly<ResolvedOverlayStackPlacement>,
  right: Readonly<ResolvedOverlayStackPlacement>,
  leftId = '',
  rightId = '',
): number {
  const stack = left.stackPriority - right.stackPriority
  if (stack !== 0) {
    return stack
  }
  const zIndex = left.zIndex - right.zIndex
  if (zIndex !== 0) {
    return zIndex
  }
  return leftId.localeCompare(rightId)
}

export function uiOverlayRenderMode(overlay: Readonly<ViewUiOverlayProjection> | undefined): ViewUiOverlayRenderMode {
  return overlay?.renderMode === 'render-only' || uiSceneIsRenderOnly(overlay?.scene) ? 'render-only' : 'ui'
}

export function uiOverlayIsRenderOnly(overlay: Readonly<ViewUiOverlayProjection> | undefined): boolean {
  return uiOverlayRenderMode(overlay) === 'render-only'
}

export function uiOverlayIsVisible(overlay: Readonly<ViewUiOverlayProjection> | undefined): boolean {
  return (overlay as Readonly<Record<string, unknown>> | undefined)?.visible !== false
}

export function uiOverlayIsInteractive(overlay: Readonly<ViewUiOverlayProjection> | undefined): boolean {
  if (!uiOverlayIsVisible(overlay)) {
    return false
  }
  if (uiSceneIsRenderOnly(overlay?.scene)) {
    return overlay?.scene?.interactive === true
  }
  if (typeof overlay?.interactive === 'boolean') {
    return overlay.interactive
  }
  if (typeof overlay?.scene?.interactive === 'boolean' && uiOverlayIsRenderOnly(overlay)) {
    return overlay.scene.interactive
  }
  return !uiOverlayIsRenderOnly(overlay)
}

export function getUiOverlaySurfaceProjection(
  overlay: Readonly<ViewUiOverlayProjection> | undefined,
): Readonly<ViewUiOverlaySurfaceProjection> | undefined {
  if (uiSceneIsRenderOnly(overlay?.scene)) {
    return getUiSceneSurfaceProjection(overlay?.scene) || normalizeUiSurfaceProjection(overlay?.surface)
  }
  return normalizeUiSurfaceProjection(overlay?.surface) || getUiSceneSurfaceProjection(overlay?.scene)
}

export function uiSceneRenderMode(scene: Readonly<ViewUiSceneProjection> | undefined): ViewUiOverlayRenderMode {
  return scene?.renderMode === 'render-only' ? 'render-only' : 'ui'
}

export function uiSceneIsRenderOnly(scene: Readonly<ViewUiSceneProjection> | undefined): boolean {
  return uiSceneRenderMode(scene) === 'render-only'
}

export function uiSceneIsInteractive(scene: Readonly<ViewUiSceneProjection> | undefined): boolean {
  if (typeof scene?.interactive === 'boolean') {
    return scene.interactive
  }
  return !uiSceneIsRenderOnly(scene)
}

export function getUiSceneSurfaceProjection(
  scene: Readonly<ViewUiSceneProjection> | undefined,
): Readonly<ViewUiOverlaySurfaceProjection> | undefined {
  return normalizeUiSurfaceProjection(scene?.surface)
}

function normalizeUiSurfaceProjection(
  surface: Readonly<ViewUiOverlaySurfaceProjection> | undefined,
): Readonly<ViewUiOverlaySurfaceProjection> | undefined {
  if (!surface || typeof surface !== 'object' || Array.isArray(surface)) {
    return undefined
  }
  const key = typeof surface.key === 'string' ? surface.key.trim() : ''
  return key ? surface : undefined
}

export function uiSceneAllowsDefaultChrome(scene: Readonly<ViewUiSceneProjection> | undefined): boolean {
  if (uiSceneIsRenderOnly(scene)) {
    return false
  }
  return scene?.overlay?.defaultChrome !== false
}

export function uiSceneAllowsDialogueChrome(scene: Readonly<ViewUiSceneProjection> | undefined): boolean {
  return uiSceneAllowsDefaultChrome(scene) && scene?.overlay?.hideDialogue !== true
}

export function uiSceneAllowsHudChrome(scene: Readonly<ViewUiSceneProjection> | undefined): boolean {
  return uiSceneAllowsDefaultChrome(scene) && scene?.overlay?.hideHud !== true
}

export function viewAllowsDefaultChrome(view: Readonly<{ ui?: Readonly<ViewUiProjection> }>): boolean {
  return view.ui?.visible !== false && uiSceneAllowsDefaultChrome(resolveActiveUiSceneProjection(view.ui?.overlays))
}

export function viewAllowsDialogueChrome(view: Readonly<{ ui?: Readonly<ViewUiProjection> }>): boolean {
  return view.ui?.visible !== false && uiSceneAllowsDialogueChrome(resolveActiveUiSceneProjection(view.ui?.overlays))
}

export function viewAllowsHudChrome(view: Readonly<{ ui?: Readonly<ViewUiProjection> }>): boolean {
  return view.ui?.visible !== false && uiSceneAllowsHudChrome(resolveActiveUiSceneProjection(view.ui?.overlays))
}

export interface ViewEffectProjection {
  id: string
  type: string
  target?: string
  duration?: number
  intensity?: number
  options?: Readonly<Record<string, unknown>>
}

export type FlowControlMode = 'normal' | 'auto' | 'skip' | 'fast-forward'
export type FlowControlSkipMode = 'read' | 'all'

export interface FlowControlPolicy {
  skippable?: boolean
  fastForwardable?: boolean
  autoAdvanceable?: boolean
  tags?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface ResolvedFlowControlPolicy {
  skippable: boolean
  fastForwardable: boolean
  autoAdvanceable: boolean
  tags?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface FlowControlTimingProjection {
  skipAdvanceDelayMs: number
  fastForwardAdvanceDelayMs: number
  autoAdvanceDelayMs: number
}

export interface FlowControlControlsProjection {
  canSkip: boolean
  canFastForward: boolean
  canAutoAdvance: boolean
}

export interface FlowControlAdvanceProjection {
  mode: Exclude<FlowControlMode, 'normal'>
  source: string
  timestamp: number
}

export interface FlowControlProjectionInput {
  revision?: number
  mode?: FlowControlMode
  skipMode?: FlowControlSkipMode
  policy?: FlowControlPolicy
  defaultPolicy?: FlowControlPolicy
  timings?: Partial<FlowControlTimingProjection>
  stopAtChoices?: boolean
  lastAdvance?: FlowControlAdvanceProjection
}

export interface ViewFlowControlProjection {
  revision: number
  mode: FlowControlMode
  skipMode: FlowControlSkipMode
  policy: Readonly<ResolvedFlowControlPolicy>
  defaultPolicy: Readonly<ResolvedFlowControlPolicy>
  controls: Readonly<FlowControlControlsProjection>
  timings: Readonly<FlowControlTimingProjection>
  stopAtChoices: boolean
  lastAdvance?: Readonly<FlowControlAdvanceProjection>
}

export const QUA_DEFAULT_FLOW_CONTROL_POLICY: ResolvedFlowControlPolicy = {
  skippable: true,
  fastForwardable: true,
  autoAdvanceable: true,
}

export const QUA_DEFAULT_FLOW_CONTROL_TIMINGS: FlowControlTimingProjection = {
  skipAdvanceDelayMs: 0,
  fastForwardAdvanceDelayMs: 80,
  autoAdvanceDelayMs: 2000,
}

export function createFlowControlProjection(input: FlowControlProjectionInput = {}): ViewFlowControlProjection {
  const defaultPolicy = normalizeFlowControlPolicy(input.defaultPolicy, QUA_DEFAULT_FLOW_CONTROL_POLICY)
  const policy = normalizeFlowControlPolicy(input.policy, defaultPolicy)
  return {
    revision: input.revision ?? 0,
    mode: input.mode || 'normal',
    skipMode: input.skipMode || 'read',
    policy,
    defaultPolicy,
    controls: createFlowControlControls(policy),
    timings: {
      skipAdvanceDelayMs: nonNegativeNumber(input.timings?.skipAdvanceDelayMs, QUA_DEFAULT_FLOW_CONTROL_TIMINGS.skipAdvanceDelayMs),
      fastForwardAdvanceDelayMs: nonNegativeNumber(input.timings?.fastForwardAdvanceDelayMs, QUA_DEFAULT_FLOW_CONTROL_TIMINGS.fastForwardAdvanceDelayMs),
      autoAdvanceDelayMs: nonNegativeNumber(input.timings?.autoAdvanceDelayMs, QUA_DEFAULT_FLOW_CONTROL_TIMINGS.autoAdvanceDelayMs),
    },
    stopAtChoices: input.stopAtChoices !== false,
    lastAdvance: input.lastAdvance ? { ...input.lastAdvance } : undefined,
  }
}

export type AnimationTime = number | `${number}%`
export type AnimationTimingFunction = string
export type AnimationInterpolation = 'number' | 'step' | 'discrete' | 'color' | 'array' | 'vector'
export type AnimationPlaybackState = 'running' | 'paused' | 'stopped'
export type AnimationFillMode = 'none' | 'forwards' | 'backwards' | 'both'
export type AnimationDirection = 'normal' | 'reverse' | 'alternate' | 'alternate-reverse'
export type AnimationCommitMode = 'none' | 'final' | { properties: readonly string[] }

export interface AnimationKeyframeProjection {
  at: AnimationTime
  value: unknown
  easing?: AnimationTimingFunction
}

export interface ResolvedAnimationTrackProjection {
  target: string
  property: string
  keyframes: readonly Readonly<AnimationKeyframeProjection>[]
  interpolation?: AnimationInterpolation
}

export type RenderShaderTarget
  = | { kind: 'plane', id: 'scene' | 'subject' | 'stage' | 'safe' | 'overlay' | 'screen' }
    | { kind: 'element' | 'group', id: string }
    | { kind: 'node', overlay: string, id: string }

export interface RenderLayerShader {
  target: RenderShaderTarget
  wgsl: string
  params?: readonly [number, number, number, number]
}

export interface ActiveAnimationProjection {
  layerShader?: Readonly<RenderLayerShader>
  id: string
  definitionId?: string
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  bindings?: Readonly<Record<string, string>>
  state: AnimationPlaybackState
  startedAt: number
  duration: number
  playbackRate: number
  delay?: number
  pausedAt?: number
  endedAt?: number
  loop?: boolean | number
  fill?: AnimationFillMode
  direction?: AnimationDirection
  commit?: AnimationCommitMode
  resolvedTracks: readonly Readonly<ResolvedAnimationTrackProjection>[]
}

export interface QuaViewProjection {
  layout: Readonly<ViewLayoutProjection>
  background?: Readonly<ViewBackgroundProjection>
  characters: readonly Readonly<ViewCharacterProjection>[]
  dialogue: Readonly<ViewDialogueProjection>
  choices: readonly Readonly<ViewChoiceProjection>[]
  ui: Readonly<ViewUiProjection>
  flowControl: Readonly<ViewFlowControlProjection>
  effects: readonly Readonly<ViewEffectProjection>[]
  animations: readonly Readonly<ActiveAnimationProjection>[]
  plugins: Readonly<ViewPluginProjectionMap>
  renderer?: Readonly<ViewRendererProjection>
}

/**
 * Platform-level renderer configuration projected from the engine to
 *  renderer implementations. Web renderers ignore fields they do not need;
 *  native renderers use `targetFrameRate` to drive the frame pacer.
 */
export interface ViewRendererProjection {
  /**
   * Optional render cadence cap in frames per second. The native window clamps
   * explicit caps to [30, 240] and respects slower monitor modes. Without a
   * cap it follows the monitor up to 240 FPS, using 60 FPS for unknown modes.
   */
  targetFrameRate?: number
}

export interface ViewPluginProjectionMap {
  ui?: Readonly<ViewUiPluginProjection>
  [pluginId: string]: unknown
}

export interface TransitionIntent {
  type: 'fade' | 'slide' | 'instant' | string
  duration?: number
  easing?: AnimationTimingFunction
}

export type SceneTransitionType
  = | 'instant'
    | 'fade'
    | 'crossfade'
    | 'wipe'
    | 'slide_left'
    | 'slide_right'
    | 'slide_up'
    | 'slide_down'
    | 'zoom_in'
    | 'zoom_out'
    | (string & {})

export interface SceneTransitionIntent extends Omit<TransitionIntent, 'type'> {
  type: SceneTransitionType
  waitForRenderer?: boolean
  rendererReadyTimeout?: number
}

export interface SceneInitPayload {
  sceneId: string
  config?: Record<string, unknown>
  stepId?: string
}

export interface SceneChangePayload {
  fromScene?: string
  toScene: string
  transition?: SceneTransitionIntent
}

export interface GameOverPayload {
  endedAt: number
  ending?: string
  title?: string
  message?: string
  reason?: string
  currentScene?: string
  currentStepId?: string
  storyPoint?: Readonly<Record<string, unknown>>
  requiredRuntimePackages?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface BackgroundSetPayload extends ViewBackgroundProjection {}

export interface CharacterPayload {
  id: string
  name?: string
  sprite?: string
  expression?: string
  position?: CharacterPosition
  opacity?: number
  layer?: number
}

export interface DialogueShowPayload {
  characterId?: string
  characterName?: string
  avatar?: Readonly<DialogueAvatarProjection>
  speaker?: RichTextContent
  speakerStyle?: RichTextStyleProjection
  text: RichTextContent
  mode?: ViewDialogueProjection['mode']
  typewriter?: ViewDialogueProjection['typewriter']
  metadata?: Readonly<Record<string, unknown>>
  choices?: ViewChoiceProjection[]
}

export interface ChoiceShowPayload {
  choices: ViewChoiceProjection[]
}

export interface EffectPayload {
  id?: string
  type?: string
  target?: string
  duration?: number
  intensity?: number
}

export interface UserClickPayload {
  /** Logical stage x coordinate. Raw browser coordinates must use explicitly named fields instead. */
  x?: number
  /** Logical stage y coordinate. Raw browser coordinates must use explicitly named fields instead. */
  y?: number
  target?: string
}

export interface UserChoiceSelectPayload {
  choiceId: string
}

export interface RendererUiIntentPayload {
  action?: string
  elementId?: string
  [key: string]: unknown
}

export type RendererInputCommand
  = | 'advance'
    | 'auto:start'
    | 'auto:stop'
    | 'auto:toggle'
    | 'skip:start'
    | 'skip:stop'
    | 'skip:toggle'
    | 'fastForward:start'
    | 'fastForward:stop'
    | 'fastForward:toggle'
    | 'choice:previous'
    | 'choice:next'
    | 'choice:confirm'
    | 'ui:cancel'
    | 'ui:screenshot'
    | 'ui:menu'
    | 'ui:save'
    | 'ui:load'

export type RendererInputDevice = 'keyboard' | 'pointer' | 'wheel' | 'gamepad'

export interface RendererInputCommandPayload {
  command: RendererInputCommand
  device: RendererInputDevice
  source: string
  repeat?: boolean
  pressed?: boolean
  timestamp: number
  metadata?: Readonly<Record<string, unknown>>
}

export type RendererTextInputPhase = 'enabled' | 'disabled' | 'preedit' | 'commit'

export interface RendererTextInputPayload {
  phase: RendererTextInputPhase
  source: string
  timestamp: number
  text?: string
  cursorStart?: number
  cursorEnd?: number
  metadata?: Readonly<Record<string, unknown>>
}

export interface FlowControlSetModePayload {
  mode: FlowControlMode
  source?: string
}

export interface RendererLifecyclePayload {
  rendererId?: string
  timestamp?: number
}

export type SavePreviewCaptureReason = 'save' | 'quickSave' | 'autoSave'
export type SavePreviewCaptureTransaction = 'sync' | 'async-clone'
export type SavePreviewCaptureUiMode = 'full' | 'hide-overlays' | 'scene-only' | 'custom'
export type SavePreviewCaptureFormat = 'image/webp' | 'image/png' | 'image/jpeg'

export interface SavePreviewCapturePolicy {
  uiMode?: SavePreviewCaptureUiMode
  format?: SavePreviewCaptureFormat
  quality?: number
  maxWidth?: number
  maxHeight?: number
  pixelRatio?: number
  background?: string | null
  timeoutMs?: number
  rendererHints?: Readonly<Record<string, unknown>>
}

export interface SavePreviewCaptureRequestPayload extends RendererLifecyclePayload {
  requestId: string
  saveOpId: string
  slotId: string
  reason: SavePreviewCaptureReason
  transaction: SavePreviewCaptureTransaction
  policy: SavePreviewCapturePolicy
}

export interface SavePreviewCaptureResultPayload extends RendererLifecyclePayload {
  requestId: string
  saveOpId: string
  slotId: string
  mimeType: string
  image:
    | {
      kind: 'bytes'
      bytes: Uint8Array
    }
    | {
      kind: 'data-url'
      dataUrl: string
    }
  width?: number
  height?: number
  capturedAt: number
}

export interface SavePreviewCaptureErrorPayload extends RendererLifecyclePayload {
  requestId: string
  saveOpId: string
  slotId: string
  message: string
  recoverable?: boolean
}

export interface SlotUpdatedPayload {
  slotId: string
  revision: number
  previewStatus?: 'none' | 'pending' | 'ready' | 'error'
  source?: SavePreviewCaptureReason | 'save-patch' | 'delete'
}

export interface SaveRequestPayload {
  slotId?: string
  preview?: {
    mode?: 'disabled' | 'provided' | 'renderer-capture'
    transaction?: SavePreviewCaptureTransaction
    policy?: SavePreviewCapturePolicy
    image?:
      | {
        kind: 'bytes'
        bytes: Uint8Array
        mimeType: string
        width?: number
        height?: number
        capturedAt?: number
      }
      | {
        kind: 'data-url'
        dataUrl: string
        mimeType?: string
        width?: number
        height?: number
        capturedAt?: number
      }
  }
}

export interface AssetLoadedPayload {
  assetId: string
  type?: string
  name?: string
}

export interface AssetErrorPayload {
  assetId?: string
  type?: string
  name?: string
  error: string
}

export type QuaErrorSeverity = 'info' | 'warning' | 'error' | 'fatal'
export type QuaErrorSource = 'engine' | 'renderer' | 'runtime' | 'plugin' | 'asset' | 'scene' | 'script' | 'unknown'

export interface QuaErrorDetails {
  name?: string
  message: string
  stack?: string
  cause?: unknown
}

export interface QuaErrorPayload {
  id?: string
  message: string
  error?: QuaErrorDetails | unknown
  source?: QuaErrorSource | string
  severity?: QuaErrorSeverity
  recoverable?: boolean
  phase?: string
  timestamp?: number
  metadata?: Readonly<Record<string, unknown>>
}

export interface RenderErrorPayload extends QuaErrorPayload {
  rendererId?: string
  pluginName?: string
}

export interface RendererEmbedEventPayload {
  mountId: string
  nodeId?: string
  targetKind: 'qui' | 'stage' | 'character'
  overlayId?: string
  plane?: string
  type?: string
  src?: string
  event: string
  payload?: Record<string, unknown>
}

export interface RuntimePackagePluginPayload {
  packageId: string
  plugins: readonly unknown[]
}

export interface RuntimePackageUnloadPayload {
  packageId: string
  bundleName?: string
}

export interface RuntimePackageFaultPayload {
  packageId: string
  phase: 'activate' | 'ui-render' | 'ui-intent' | 'plugin-hook' | 'scene' | 'script' | 'timer' | 'api' | (string & {})
  message: string
  quarantined: boolean
  surfaceId?: string
  timestamp: number
  metadata?: Readonly<Record<string, unknown>>
}

export interface RuntimePackageUpgradeRequiredPayload {
  packageId: string
  currentVersion: string
  appVersion?: string
  reasons: readonly string[]
  hasSourceSnapshot: boolean
  suspended: boolean
  timestamp: number
}

export interface QuiSurfaceKeyMatchOptions {
  surfaceKeys?: readonly string[]
  surfaceKeyPrefixes?: readonly string[]
  allowRuntimeSurfaces?: boolean
  contentPackageId?: string
}

/**
 * Shared dynamic QuaUI surface matching rule across Web, Scene, and Native renderers.
 * Static surfaceKeys and surfaceKeyPrefixes always match. Runtime surfaces using the
 * canonical `runtime/<packageId>/<surfaceId>` slash format match when
 * `allowRuntimeSurfaces` is not explicitly `false` (default true).
 */
export function matchesQuiSurfaceKey(
  surfaceKey: string,
  options: QuiSurfaceKeyMatchOptions = {},
): boolean {
  if (!surfaceKey) {
    return false
  }
  if (options.surfaceKeys && options.surfaceKeys.includes(surfaceKey)) {
    return true
  }
  if (options.surfaceKeyPrefixes?.some(prefix => prefix.length > 0 && surfaceKey.startsWith(prefix))) {
    return true
  }
  const allowRuntime = options.allowRuntimeSurfaces !== false
  if (surfaceKey.startsWith('runtime/')) {
    return allowRuntime
  }
  return options.surfaceKeys === undefined && options.surfaceKeyPrefixes === undefined
}

export interface LogicToRenderEventPayloadMap {
  [LogicToRenderEvents.SCENE_INIT]: SceneInitPayload
  [LogicToRenderEvents.SCENE_CHANGE]: SceneChangePayload
  [LogicToRenderEvents.SCENE_DESTROY]: { sceneId: string }
  [LogicToRenderEvents.GAME_OVER]: GameOverPayload
  [LogicToRenderEvents.VIEW_UPDATE]: { view: QuaViewProjection }
  [LogicToRenderEvents.BACKGROUND_PREPARE]: { id: string, background: Readonly<ViewBackgroundProjection> }
  [LogicToRenderEvents.BACKGROUND_SET]: BackgroundSetPayload
  [LogicToRenderEvents.BACKGROUND_CLEAR]: Record<string, never>
  [LogicToRenderEvents.UI_SHOW]: { elementId: string, config?: Record<string, unknown> }
  [LogicToRenderEvents.UI_HIDE]: { elementId: string }
  [LogicToRenderEvents.UI_UPDATE]: { elementId: string, config?: Record<string, unknown> }
  [LogicToRenderEvents.CHARACTER_SHOW]: CharacterPayload
  [LogicToRenderEvents.CHARACTER_HIDE]: { id: string }
  [LogicToRenderEvents.CHARACTER_MOVE]: Pick<CharacterPayload, 'id' | 'position'>
  [LogicToRenderEvents.CHARACTER_EXPRESSION]: Pick<CharacterPayload, 'id' | 'expression'>
  [LogicToRenderEvents.CHARACTER_SPRITE]: Pick<CharacterPayload, 'id' | 'sprite'>
  [LogicToRenderEvents.DIALOGUE_SHOW]: DialogueShowPayload
  [LogicToRenderEvents.DIALOGUE_HIDE]: Record<string, never>
  [LogicToRenderEvents.DIALOGUE_UPDATE]: DialogueShowPayload
  [LogicToRenderEvents.DIALOGUE_CHOICE]: ChoiceShowPayload
  [LogicToRenderEvents.EFFECT_FADE_IN]: EffectPayload
  [LogicToRenderEvents.EFFECT_FADE_OUT]: EffectPayload
  [LogicToRenderEvents.EFFECT_SHAKE]: EffectPayload
  [LogicToRenderEvents.EFFECT_FLASH]: EffectPayload
  [LogicToRenderEvents.GAME_SAVE]: { slotId?: string }
  [LogicToRenderEvents.SLOT_UPDATED]: SlotUpdatedPayload
  [LogicToRenderEvents.SAVE_PREVIEW_CAPTURE_REQUEST]: SavePreviewCaptureRequestPayload
  [LogicToRenderEvents.GAME_LOAD]: { slotId?: string }
  [LogicToRenderEvents.GAME_PAUSE]: Record<string, never>
  [LogicToRenderEvents.GAME_RESUME]: Record<string, never>
  [LogicToRenderEvents.ASSET_CHANGED]: unknown
  [LogicToRenderEvents.RUNTIME_PACKAGE_PLUGIN]: RuntimePackagePluginPayload
  [LogicToRenderEvents.RUNTIME_PACKAGE_UNLOAD]: RuntimePackageUnloadPayload
  [LogicToRenderEvents.RUNTIME_PACKAGE_FAULT]: RuntimePackageFaultPayload
  [LogicToRenderEvents.RUNTIME_PACKAGE_UPGRADE_REQUIRED]: RuntimePackageUpgradeRequiredPayload
  [LogicToRenderEvents.SYSTEM_MESSAGE]: { type?: string, message: string }
  [LogicToRenderEvents.SYSTEM_ERROR]: QuaErrorPayload
}

export interface RenderToLogicEventPayloadMap {
  [RenderToLogicEvents.USER_CLICK]: UserClickPayload
  [RenderToLogicEvents.USER_KEY_PRESS]: { key: string, code?: string }
  [RenderToLogicEvents.USER_INPUT_COMMAND]: RendererInputCommandPayload
  [RenderToLogicEvents.USER_TEXT_INPUT]: RendererTextInputPayload
  [RenderToLogicEvents.USER_ADVANCE]: { source?: string }
  [RenderToLogicEvents.USER_CHOICE_SELECT]: UserChoiceSelectPayload
  [RenderToLogicEvents.FLOW_CONTROL_SET_MODE_REQUEST]: FlowControlSetModePayload
  [RenderToLogicEvents.FLOW_CONTROL_START_AUTO_REQUEST]: { source?: string }
  [RenderToLogicEvents.FLOW_CONTROL_STOP_AUTO_REQUEST]: { source?: string }
  [RenderToLogicEvents.FLOW_CONTROL_START_SKIP_REQUEST]: { source?: string }
  [RenderToLogicEvents.FLOW_CONTROL_STOP_SKIP_REQUEST]: { source?: string }
  [RenderToLogicEvents.FLOW_CONTROL_START_FAST_FORWARD_REQUEST]: { source?: string }
  [RenderToLogicEvents.FLOW_CONTROL_STOP_FAST_FORWARD_REQUEST]: { source?: string }
  [RenderToLogicEvents.GAME_SAVE_REQUEST]: SaveRequestPayload
  [RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_RESULT]: SavePreviewCaptureResultPayload
  [RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_ERROR]: SavePreviewCaptureErrorPayload
  [RenderToLogicEvents.GAME_LOAD_REQUEST]: { slotId?: string }
  [RenderToLogicEvents.UI_INTENT]: RendererUiIntentPayload
  [RenderToLogicEvents.UI_REQUEST_OPEN]: { elementId: string, config?: Record<string, unknown> }
  [RenderToLogicEvents.UI_REQUEST_CLOSE]: { elementId: string }
  [RenderToLogicEvents.UI_REQUEST_UPDATE]: { elementId: string, config: Record<string, unknown> }
  [RenderToLogicEvents.WINDOW_FOCUS]: Record<string, never>
  [RenderToLogicEvents.WINDOW_BLUR]: Record<string, never>
  [RenderToLogicEvents.ASSET_LOADED]: AssetLoadedPayload
  [RenderToLogicEvents.ASSET_ERROR]: AssetErrorPayload
  [RenderToLogicEvents.RENDER_ERROR]: RenderErrorPayload
  [RenderToLogicEvents.RENDER_READY]: RendererLifecyclePayload
  [RenderToLogicEvents.RENDER_DESTROYED]: RendererLifecyclePayload
  [RenderToLogicEvents.VIDEO_RESULT]: { id: string, outcome: 'ended' | 'error' }
  [RenderToLogicEvents.BACKGROUND_READY]: { id: string, error?: string }
  [RenderToLogicEvents.EMBED_EVENT]: RendererEmbedEventPayload
  [RenderToLogicEvents.SCENE_READY]: RendererLifecyclePayload & { sceneId?: string }
}

export interface RendererPluginContext {
  getPipeline: () => Pipeline
  getViewState: () => Readonly<QuaViewProjection>
  refresh: () => void
  addDisposer: (disposer: () => void) => void
  emitRenderToLogic: <T extends RenderToLogicEvents>(
    type: T,
    payload: RenderToLogicEventPayloadMap[T],
  ) => Promise<void>
  onLogicToRender: <T extends LogicToRenderEvents>(
    type: T,
    handler: (payload: LogicToRenderEventPayloadMap[T], context: PipelineContext<LogicToRenderEventPayloadMap[T]>) => void | Promise<void>,
  ) => () => void
  onRenderToLogic: <T extends RenderToLogicEvents>(
    type: T,
    handler: (payload: RenderToLogicEventPayloadMap[T], context: PipelineContext<RenderToLogicEventPayloadMap[T]>) => void | Promise<void>,
  ) => () => void
  reportError: (error: unknown, payload?: Partial<RenderErrorPayload>) => Promise<void>
}

export interface RendererPlugin {
  readonly name: string
  setup: (context: RendererPluginContext) => void | Promise<void>
  destroy?: () => void | Promise<void>
}

export interface NoopSavePreviewCaptureResponderOptions {
  name?: string
  message?: string
  recoverable?: boolean
  rendererId?: string
}

export interface TestSavePreviewCaptureResponderOptions {
  name?: string
  rendererId?: string
  delayMs?: number
  error?: string | {
    message: string
    recoverable?: boolean
  }
  result?: {
    mimeType?: string
    image?:
      | {
        kind: 'bytes'
        bytes: Uint8Array
      }
      | {
        kind: 'data-url'
        dataUrl: string
      }
    width?: number
    height?: number
    capturedAt?: number
  }
}

export function createNoopSavePreviewCaptureResponder(
  options: NoopSavePreviewCaptureResponderOptions = {},
): RendererPlugin {
  const message = options.message || 'No save preview capture responder is available for this renderer.'
  return {
    name: options.name || '@quajs/render-core/save-preview-noop',
    setup(context) {
      context.addDisposer(context.onLogicToRender(LogicToRenderEvents.SAVE_PREVIEW_CAPTURE_REQUEST, async (payload) => {
        await context.emitRenderToLogic(RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_ERROR, {
          requestId: payload.requestId,
          saveOpId: payload.saveOpId,
          slotId: payload.slotId,
          rendererId: options.rendererId,
          timestamp: Date.now(),
          message,
          recoverable: options.recoverable ?? true,
        })
      }))
    },
  }
}

export function createTestSavePreviewCaptureResponder(
  options: TestSavePreviewCaptureResponderOptions = {},
): RendererPlugin {
  return {
    name: options.name || '@quajs/render-core/save-preview-test',
    setup(context) {
      context.addDisposer(context.onLogicToRender(LogicToRenderEvents.SAVE_PREVIEW_CAPTURE_REQUEST, async (payload) => {
        if (options.delayMs && options.delayMs > 0) {
          await new Promise((resolve) => {
            const scheduleTimeout = (globalThis as typeof globalThis & {
              setTimeout?: (handler: () => void, timeout?: number) => unknown
            }).setTimeout
            if (scheduleTimeout) {
              scheduleTimeout(() => resolve(undefined), options.delayMs)
              return
            }
            resolve(undefined)
          })
        }

        const error = options.error
        if (error) {
          await context.emitRenderToLogic(RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_ERROR, {
            requestId: payload.requestId,
            saveOpId: payload.saveOpId,
            slotId: payload.slotId,
            rendererId: options.rendererId,
            timestamp: Date.now(),
            message: typeof error === 'string' ? error : error.message,
            recoverable: typeof error === 'string' ? true : error.recoverable ?? true,
          })
          return
        }

        const result = options.result || {}
        await context.emitRenderToLogic(RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_RESULT, {
          requestId: payload.requestId,
          saveOpId: payload.saveOpId,
          slotId: payload.slotId,
          rendererId: options.rendererId,
          timestamp: Date.now(),
          mimeType: result.mimeType || 'image/webp',
          image: result.image || {
            kind: 'data-url',
            dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=',
          },
          width: result.width,
          height: result.height,
          capturedAt: result.capturedAt || Date.now(),
        })
      }))
    },
  }
}

/** One setup of a plugin, with everything that setup registered. */
interface RendererPluginRun {
  plugin: RendererPlugin
  disposers: Array<() => void>
  ready: boolean
}

export class RendererPluginHost {
  private readonly plugins: RendererPlugin[]
  private runs: RendererPluginRun[] = []
  private reportError?: RendererPluginContext['reportError']
  private initialized = false
  /** Changes when the host is destroyed, so a setup still in progress can tell. */
  private lifetime = 0

  constructor(plugins: readonly RendererPlugin[] = []) {
    this.plugins = [...plugins]
  }

  async init(context: Omit<RendererPluginContext, 'addDisposer'>): Promise<void> {
    if (this.initialized)
      return

    this.reportError = context.reportError
    const lifetime = this.lifetime

    for (const plugin of this.plugins) {
      const run: RendererPluginRun = { plugin, disposers: [], ready: false }
      this.runs.push(run)
      try {
        await plugin.setup(this.createPluginContext(run, context))
        run.ready = true
        if (lifetime !== this.lifetime) {
          await this.releaseRuns([run])
          return
        }
      }
      catch (error) {
        await this.reportPluginError(context.reportError, error, {
          message: `Renderer plugin "${plugin.name}" failed during setup.`,
          phase: 'renderer-plugin:setup',
          pluginName: plugin.name,
          severity: 'error',
        })
        this.runs = this.runs.filter(active => active !== run)
        await this.disposeRun(run, 'renderer-plugin:setup-disposer', plugin.name)
        if (lifetime !== this.lifetime)
          return
      }
    }

    this.initialized = true
  }

  private createPluginContext(
    run: RendererPluginRun,
    context: Omit<RendererPluginContext, 'addDisposer'>,
  ): RendererPluginContext {
    const pluginName = run.plugin.name
    return {
      ...context,
      addDisposer: disposer => run.disposers.push(disposer),
      onLogicToRender: (type, handler) => context.onLogicToRender(type, async (payload, pipelineContext) => {
        try {
          await handler(payload, pipelineContext)
        }
        catch (error) {
          if (type === LogicToRenderEvents.SYSTEM_ERROR) {
            return
          }
          await this.reportPluginError(context.reportError, error, {
            message: `Renderer plugin "${pluginName}" failed while handling logic event "${type}".`,
            phase: 'renderer-plugin:on-logic-to-render',
            pluginName,
            severity: 'error',
            metadata: { event: type },
          })
        }
      }) as ReturnType<RendererPluginContext['onLogicToRender']>,
      onRenderToLogic: (type, handler) => context.onRenderToLogic(type, async (payload, pipelineContext) => {
        try {
          await handler(payload, pipelineContext)
        }
        catch (error) {
          if (type === RenderToLogicEvents.RENDER_ERROR) {
            return
          }
          await this.reportPluginError(context.reportError, error, {
            message: `Renderer plugin "${pluginName}" failed while handling renderer event "${type}".`,
            phase: 'renderer-plugin:on-render-to-logic',
            pluginName,
            severity: 'error',
            metadata: { event: type },
          })
        }
      }) as ReturnType<RendererPluginContext['onRenderToLogic']>,
    }
  }

  async destroy(): Promise<void> {
    this.lifetime += 1
    this.initialized = false
    await this.releaseRuns(this.runs.splice(0))
  }

  private async releaseRuns(runs: readonly RendererPluginRun[]): Promise<void> {
    for (const run of [...runs].reverse())
      await this.disposeRun(run, 'renderer-plugin:disposer')

    await Promise.all(runs.filter(run => run.ready).map(async ({ plugin }) => {
      try {
        await plugin.destroy?.()
      }
      catch (error) {
        await this.reportPluginDestroyError(error, 'renderer-plugin:destroy', plugin.name)
      }
    }))
  }

  private async disposeRun(run: RendererPluginRun, phase: string, pluginName?: string): Promise<void> {
    while (run.disposers.length > 0) {
      const disposer = run.disposers.pop()
      try {
        disposer?.()
      }
      catch (error) {
        await this.reportPluginDestroyError(error, phase, pluginName)
      }
    }
  }

  private async reportPluginError(
    reportError: RendererPluginContext['reportError'],
    error: unknown,
    payload: Partial<RenderErrorPayload>,
  ): Promise<void> {
    try {
      await reportError(error, payload)
    }
    catch {
      // Error reporting must never become the crash path for renderer fallback handling.
    }
  }

  private async reportPluginDestroyError(error: unknown, phase: string, pluginName?: string): Promise<void> {
    if (this.reportError) {
      await this.reportPluginError(this.reportError, error, {
        message: `Renderer plugin${pluginName ? ` "${pluginName}"` : ''} failed during cleanup.`,
        phase,
        pluginName,
        severity: 'error',
      })
    }
  }
}

export function normalizeQuaError(error: unknown): QuaErrorDetails {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message || error.name,
      stack: error.stack,
      cause: (error as { cause?: unknown }).cause,
    }
  }
  return {
    message: typeof error === 'string' ? error : safeStringify(error),
  }
}

export function createQuaErrorPayload(
  error: unknown,
  payload: Partial<QuaErrorPayload> = {},
): QuaErrorPayload {
  const normalized = normalizeQuaError(error)
  return {
    ...payload,
    message: payload.message || normalized.message,
    error: payload.error || normalized,
    source: payload.source || 'unknown',
    severity: payload.severity || 'error',
    recoverable: payload.recoverable ?? true,
    phase: payload.phase,
    timestamp: payload.timestamp || Date.now(),
    metadata: payload.metadata,
    id: payload.id,
  }
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) || String(value)
  }
  catch {
    return String(value)
  }
}

export type LogicToRenderPayload<T extends LogicToRenderEvents> = LogicToRenderEventPayloadMap[T]
export type RenderToLogicPayload<T extends RenderToLogicEvents> = RenderToLogicEventPayloadMap[T]

export function emitLogicToRender<T extends LogicToRenderEvents>(
  pipeline: Pipeline,
  type: T,
  payload: LogicToRenderEventPayloadMap[T],
): Promise<void> {
  return pipeline.emit(type, payload)
}

export function onLogicToRender<T extends LogicToRenderEvents>(
  pipeline: Pipeline,
  type: T,
  handler: (payload: LogicToRenderEventPayloadMap[T], context: PipelineContext<LogicToRenderEventPayloadMap[T]>) => void | Promise<void>,
): () => void {
  const listener: EventListener<LogicToRenderEventPayloadMap[T]> = async (context: PipelineContext<LogicToRenderEventPayloadMap[T]>) => {
    await handler(context.event.payload, context)
  }
  pipeline.on(type, listener)
  return () => pipeline.off(type, listener)
}

export function emitRenderToLogic<T extends RenderToLogicEvents>(
  pipeline: Pipeline,
  type: T,
  payload: RenderToLogicEventPayloadMap[T],
): Promise<void> {
  return pipeline.emit(type, payload)
}

export function onRenderToLogic<T extends RenderToLogicEvents>(
  pipeline: Pipeline,
  type: T,
  handler: (payload: RenderToLogicEventPayloadMap[T], context: PipelineContext<RenderToLogicEventPayloadMap[T]>) => void | Promise<void>,
): () => void {
  const listener: EventListener<RenderToLogicEventPayloadMap[T]> = async (context: PipelineContext<RenderToLogicEventPayloadMap[T]>) => {
    await handler(context.event.payload, context)
  }
  pipeline.on(type, listener)
  return () => pipeline.off(type, listener)
}

export function waitForPipelineEvent<
  T extends LogicToRenderEvents | RenderToLogicEvents,
>(
  pipeline: Pipeline,
  type: T,
  matcher?: (payload: EventPayload<T>) => boolean,
  options: { timeout?: number, signal?: AbortSignalLike } = {},
): Promise<EventPayload<T>> {
  return new Promise((resolve, reject) => {
    let settled = false
    let timeout: unknown
    const timers = getTimers()
    let abort: () => void
    let listener: EventListener<EventPayload<T>>

    const cleanup = () => {
      pipeline.off(type, listener as EventListener)
      if (timeout)
        timers.clearTimeout(timeout)
      options.signal?.removeEventListener?.('abort', abort)
    }

    const finish = (fn: () => void) => {
      if (settled)
        return
      settled = true
      cleanup()
      fn()
    }

    abort = () => finish(() => reject(new Error(`Waiting for ${type} was cancelled`)))
    listener = (context: PipelineContext<EventPayload<T>>) => {
      const payload = context.event.payload
      if (!matcher || matcher(payload)) {
        finish(() => resolve(payload))
      }
    }

    pipeline.on(type, listener)
    options.signal?.addEventListener?.('abort', abort)

    if (options.timeout !== undefined) {
      timeout = timers.setTimeout(() => {
        finish(() => reject(new Error(`Timed out waiting for pipeline event: ${type}`)))
      }, options.timeout)
    }
  })
}

export type EventPayload<T extends LogicToRenderEvents | RenderToLogicEvents>
  = T extends LogicToRenderEvents
    ? LogicToRenderEventPayloadMap[T]
    : T extends RenderToLogicEvents
      ? RenderToLogicEventPayloadMap[T]
      : never

export interface AbortSignalLike {
  aborted?: boolean
  addEventListener?: (type: 'abort', listener: () => void) => void
  removeEventListener?: (type: 'abort', listener: () => void) => void
}

function getTimers(): {
  setTimeout: (handler: () => void, timeout?: number) => unknown
  clearTimeout: (id: unknown) => void
} {
  const runtime = globalThis as unknown as {
    setTimeout?: (handler: () => void, timeout?: number) => unknown
    clearTimeout?: (id: unknown) => void
  }
  return {
    setTimeout: runtime.setTimeout ? runtime.setTimeout.bind(globalThis) : () => undefined,
    clearTimeout: runtime.clearTimeout ? runtime.clearTimeout.bind(globalThis) : () => {},
  }
}

function getViewLayoutPreset(preset: ViewLayoutPreset): ViewLayoutProjection {
  return preset === 'portrait' ? QUA_PORTRAIT_LAYOUT : QUA_LANDSCAPE_LAYOUT
}

function normalizeOverlayStack(value: string | undefined, fallback: string): string {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (normalized) {
    return normalized
  }
  const normalizedFallback = fallback.trim()
  return normalizedFallback || 'overlay'
}

function resolveOverlayStackPriority(stack: string, explicit: number | undefined, fallback: number | undefined): number {
  if (isBuiltinOverlayStack(stack)) {
    return DEFAULT_OVERLAY_STACK_PRIORITIES[stack]
  }
  return finiteNumber(explicit, finiteNumber(fallback, DEFAULT_OVERLAY_STACK_PRIORITIES.overlay))
}

function resolveUiOverlayPlacementDefaults(
  defaults: ResolveUiOverlayStackPlacementDefaults,
  elementId: string,
  overlay: Readonly<ViewUiOverlayProjection>,
): ResolveOverlayStackPlacementOptions {
  return typeof defaults === 'function' ? defaults(elementId, overlay) : defaults
}

function isBuiltinOverlayStack(value: string): value is BuiltinOverlayStack {
  return value === 'hud' || value === 'overlay' || value === 'modal' || value === 'toast'
}

function uiScenePresentationRank(scene: Readonly<ViewUiSceneProjection> | undefined): number {
  return scene?.presentation === 'scene' ? 1 : 0
}

function finiteNumber(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && value !== undefined ? value : fallback
}

function positiveNumber(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && value !== undefined && value > 0 ? value : fallback
}

function nonNegativeNumber(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && value !== undefined && value >= 0 ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeFlowControlPolicy(
  policy: FlowControlPolicy | undefined,
  base: ResolvedFlowControlPolicy,
): ResolvedFlowControlPolicy {
  return {
    skippable: policy?.skippable ?? base.skippable,
    fastForwardable: policy?.fastForwardable ?? base.fastForwardable,
    autoAdvanceable: policy?.autoAdvanceable ?? base.autoAdvanceable,
    tags: policy?.tags ? [...policy.tags] : base.tags ? [...base.tags] : undefined,
    metadata: policy?.metadata ? { ...policy.metadata } : base.metadata ? { ...base.metadata } : undefined,
  }
}

function createFlowControlControls(policy: ResolvedFlowControlPolicy): FlowControlControlsProjection {
  return {
    canSkip: policy.skippable,
    canFastForward: policy.fastForwardable,
    canAutoAdvance: policy.autoAdvanceable,
  }
}

export * from './ui-feature-surfaces'
export { choice, save, settings } from './ui-intents'

export { createMenuActionPresentation, createSaveSlotGrid, isFilledSaveSlot, previewStatusLabel, saveSlotDisplayName, saveSlotMeta } from './ui-presentation'

export type { MenuActionId, SaveSlotGridOptions, SaveSlotProjection } from './ui-presentation'
