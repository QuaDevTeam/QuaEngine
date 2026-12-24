import type { AssetType } from '@quajs/assets'
import type { AudioSpatialListenerProjection, AudioSpatialOutputProfile, AudioSpatialProjection } from '@quajs/plugin-audio/contracts'
import type { SpriteManifest, SpriteResolvedLayer } from '@quajs/plugin-sprite/contracts'
import type {
  ActiveAnimationProjection,
  BackgroundMaskProjection,
  QuaViewProjection,
  RichTextBlockProjection,
  RichTextContent,
  RichTextSpanProjection,
  ViewBackgroundLayerProjection,
  ViewBackgroundProjection,
  ViewCharacterProjection,
  ViewDialogueProjection,
  ViewEffectProjection,
  ViewUiOverlayProjection,
  ViewUiOverlaySurfaceProjection,
  ViewUiSceneProjection,
  ViewVideoBackgroundProjection,
} from '@quajs/render-core'
import type { SceneHost, SceneHostAudioSpatial, SceneHostNode, SceneHostResource, SceneHostSpriteMask, SceneHostSpriteOptions, SceneHostTransform, SceneRuntimeHost } from '@quajs/scene-host'
import type { SceneDialogueTypewriterProjectResult } from './dialogue-typewriter'
import type { LayerPlacement, RetainedNode } from './retained-nodes'
import type { SceneRendererHostContext } from './types'
import { resolveAudioListener, resolveAudioSpatial } from '@quajs/plugin-audio/contracts'
import { resolveSpriteProjection, resolveSpriteReference } from '@quajs/plugin-sprite/contracts'
import {
  applyTrackValues,
  collectTrackValues,
  getUiOverlaySurfaceProjection,
  isRichTextDocument,
  projectAudioProjection,
  projectBackground,
  projectCharacters,
  projectChoices,
  projectDialogue,
  projectEffect,
  projectUiOverlay,
  RenderToLogicEvents,
  resolveActiveUiSceneProjection,
  resolveBackgroundLayers,
  resolveUiChoiceSkinReference,
  resolveUiOverlaySkinReference,
  uiOverlayIsInteractive,
  uiOverlayIsRenderOnly,
  uiOverlayIsVisible,
  uiSceneAllowsDefaultChrome,
  uiSceneAllowsDialogueChrome,
  uiSceneAllowsHudChrome,
  viewAllowsDialogueChrome,
} from '@quajs/render-core'
import {
  compareSceneUiOverlayEntries,
  defaultSceneUiOverlayPlacement,
  resolveSceneUiOverlayPlacement,
  resolveSceneUiOverlayZIndex,
} from './overlay-placement'
import { CancelledProjection, renderEach, throwProjectionFailures } from './projection-failures'
import { addNode, arrangeNodes, moveLayer, omitMotion, placeLayer, updateNodeTransform } from './retained-nodes'
import { applySceneUiControlSkin } from './ui-skin'
import {
  choiceText,
  getJSONWithTargetPackages,
  normalizeBackgroundAssetType,
  positionTransform,
  resolveAssetWithTargetPackages,
  richTextToPlainText,
  runtimePackageCandidatesFromMetadata,
} from './utils'

export interface RenderSceneDialogueOptions {
  typewriter?: SceneDialogueTypewriterProjectResult
}

const unsupportedVideoWarnings = new WeakMap<object, Set<string>>()

export interface RenderSceneAudioOptions {
  busAutomationStarts?: Map<string, { signature?: string, startedAt: number }>
}

export interface RenderSceneCharactersOptions {
  characters?: readonly ViewCharacterProjection[]
  presencePhases?: ReadonlyMap<string, string>
  boxSize?: { width: number, height: number }
}

export interface RenderSceneUiOptions {
  handledElementIds?: readonly string[]
  renderOnlySurfaces?: Readonly<Record<string, SceneRenderOnlyOverlaySurfaceFactory>>
}

export interface SceneRenderOnlyOverlaySurfaceContext {
  elementId: string
  overlay: Readonly<ViewUiOverlayProjection>
  scene?: Readonly<ViewUiSceneProjection>
  surface: Readonly<ViewUiOverlaySurfaceProjection>
  projected: Readonly<Record<string, unknown>>
  context: SceneRendererHostContext
  parentNode: SceneHostNode
}

export type SceneRenderOnlyOverlaySurfaceFactory = (
  context: SceneRenderOnlyOverlaySurfaceContext,
) => void | Promise<void>

interface BackgroundItem {
  /** Identifies the picture within the background, also as its resource key. */
  key: string
  kind: string
  name?: string
  /** What is shown, without its placement. */
  source: string
  type: AssetType
  assetName?: string
  packages?: readonly string[]
  isVideo: boolean
  video?: Readonly<ViewVideoBackgroundProjection>
  /** Name of the video the host cannot play. Its poster stands in. */
  unsupportedVideo?: string
  projection: ViewBackgroundProjection | ViewBackgroundLayerProjection
}

interface BackgroundVisual extends RetainedNode {
  isVideo: boolean
  playbackId?: string
  source?: string
  drawn?: string
}

const backgroundVisuals = new WeakMap<SceneHostNode, Map<string, BackgroundVisual>>()

/** A picture stays on screen until its replacement is loaded. */
export async function renderSceneBackground(context: SceneRendererHostContext): Promise<void> {
  const layer = context.getLayerNode('background', 'background-layer', 10)
  const visuals = backgroundVisuals.get(layer) || new Map<string, BackgroundVisual>()
  backgroundVisuals.set(layer, visuals)
  const items = resolveBackgroundItems(context)
  const failures = await renderEach(items, item => renderBackgroundItem(context, layer, visuals, item))
  const nodes = items.map(item => visuals.get(item.key)?.node).filter(node => node !== undefined)
  for (const [key, visual] of [...visuals]) {
    if (!nodes.includes(visual.node))
      removeBackgroundVisual(context, visuals, key, visual)
  }
  arrangeNodes(context, layer, nodes)
  throwProjectionFailures(failures)
}

function resolveBackgroundItems(context: SceneRendererHostContext): BackgroundItem[] {
  const view = context.getViewState()
  const background = projectBackground(view.background, view.animations, context.host.runtime.now())
  if (!background)
    return []
  const playsVideo = context.host.capabilities?.video !== false
  const describe = (item: Omit<BackgroundItem, 'source'>): BackgroundItem => ({
    ...item,
    source: JSON.stringify([item.kind, item.type, item.assetName, item.packages]),
  })
  if (background.mode === 'layered') {
    return resolveBackgroundLayers(background).filter(item => item.visible !== false).map((item) => {
      const isVideo = item.assetType === 'video' && playsVideo
      const unsupported = item.assetType === 'video' && !playsVideo
      return describe({
        key: `layer:${item.id}`,
        kind: 'background-layer-item',
        name: item.id,
        type: unsupported ? 'images' : normalizeBackgroundAssetType(item.assetType),
        assetName: unsupported ? item.video?.poster : item.assetName,
        packages: runtimePackageCandidatesFromMetadata(item.video?.metadata || item.metadata),
        isVideo,
        video: item.video,
        unsupportedVideo: unsupported ? item.assetName : undefined,
        projection: item,
      })
    })
  }
  if (background.mode === 'video' && background.video) {
    const video = background.video
    return [describe({
      key: playsVideo ? 'video:main' : 'video:poster',
      kind: playsVideo ? 'video-background' : 'video-poster',
      type: playsVideo ? 'video' : 'images',
      assetName: playsVideo ? video.assetName : video.poster,
      packages: runtimePackageCandidatesFromMetadata(video.metadata || background.metadata),
      isVideo: playsVideo,
      video,
      unsupportedVideo: playsVideo ? undefined : video.assetName,
      projection: background,
    })]
  }
  if (!background.assetName)
    return []
  return [describe({
    key: 'image:main',
    kind: 'background',
    type: 'images',
    assetName: background.assetName,
    packages: runtimePackageCandidatesFromMetadata(background.metadata),
    isVideo: false,
    projection: background,
  })]
}

async function renderBackgroundItem(
  context: SceneRendererHostContext,
  layer: SceneHostNode,
  visuals: Map<string, BackgroundVisual>,
  item: BackgroundItem,
): Promise<void> {
  const transport = item.isVideo || item.unsupportedVideo ? videoTransport(context, item.video) : undefined
  // The game waits for a full-screen video, not for one that decorates a layer.
  const reportUnplayable = () => {
    if (item.name === undefined)
      transport?.onResult?.('error')
  }
  if (item.unsupportedVideo) {
    reportUnplayable()
    warnUnsupportedVideo(context, item.unsupportedVideo, item.video?.poster)
  }
  let visual = visuals.get(item.key)
  const playbackId = item.isVideo ? item.video?.playbackId : undefined
  // Another playback starts on a new node, also when it is the same video.
  if (visual && (!item.assetName || visual.isVideo !== item.isVideo || visual.playbackId !== playbackId)) {
    removeBackgroundVisual(context, visuals, item.key, visual)
    visual = undefined
  }
  if (!item.assetName)
    return
  if (!visual) {
    visual = { node: addNode(context, layer, item.kind, item.name), isVideo: item.isVideo, playbackId }
    visuals.set(item.key, visual)
  }

  let resource: SceneHostResource | undefined
  let mask: SceneHostSpriteMask | undefined
  try {
    resource = await resolveAssetWithTargetPackages(context, item.type, item.assetName, item.packages)
    mask = await resolveBackgroundSpriteMask(context, item.projection)
  }
  catch (error) {
    if (error instanceof CancelledProjection)
      throw error
    if (item.isVideo)
      reportUnplayable()
    if (resource)
      context.releaseAsset(resource)
    context.host.nodes.setNodeSprite(visual.node, undefined)
    visual.drawn = undefined
    releaseBackgroundResources(context, item.key)
    throw error
  }
  if (!resource && item.isVideo)
    reportUnplayable()
  const composition = item.projection.composition
  const drawn = JSON.stringify([resource?.id, mask?.resourceId, composition, item.isVideo && transport])
  if (visual.drawn !== drawn) {
    context.host.nodes.setNodeSprite(visual.node, resource, {
      ...(item.isVideo ? { mode: 'video', video: transport } : {}),
      ...(composition ? backgroundCompositionOptions(composition, mask) : {}),
    })
    visual.drawn = drawn
  }
  visual.source = item.source
  context.setLayerResource('background', item.key, resource)
  context.setLayerResource('background', `mask:${item.key}`, mask?.resource)
  placeBackgroundItem(context, visual, item)
}

function removeBackgroundVisual(context: SceneRendererHostContext, visuals: Map<string, BackgroundVisual>, key: string, visual: BackgroundVisual): void {
  context.host.nodes.destroyNode(visual.node)
  visuals.delete(key)
  releaseBackgroundResources(context, key)
}

function releaseBackgroundResources(context: SceneRendererHostContext, key: string): void {
  context.setLayerResource('background', key, undefined)
  context.setLayerResource('background', `mask:${key}`, undefined)
}

function videoTransport(context: SceneRendererHostContext, video?: Readonly<ViewVideoBackgroundProjection>): SceneHostSpriteOptions['video'] {
  const playbackId = video?.playbackId
  return video && { ...(playbackId && { playbackId, onResult: (outcome: 'ended' | 'error') => {
    void context.emitRenderToLogic(RenderToLogicEvents.VIDEO_RESULT, { id: playbackId, outcome })
  } }), loop: video.loop, muted: video.muted, volume: video.volume, playbackRate: video.playbackRate, seekMs: video.seekMs, offsetMs: video.offsetMs }
}

/** Move what is on screen without loading anything. A picture about to be replaced keeps its place. */
export function syncSceneBackgroundMotion(context: SceneRendererHostContext): void {
  const visuals = backgroundVisuals.get(context.getLayerNode('background', 'background-layer', 10))
  if (!visuals?.size)
    return
  for (const item of resolveBackgroundItems(context)) {
    const visual = visuals.get(item.key)
    if (visual?.source === item.source)
      placeBackgroundItem(context, visual, item)
  }
}

function warnUnsupportedVideo(context: SceneRendererHostContext, assetName: string, poster?: string): void {
  const warned = unsupportedVideoWarnings.get(context.host) || new Set<string>()
  unsupportedVideoWarnings.set(context.host, warned)
  const key = JSON.stringify([assetName, poster])
  if (warned.has(key))
    return
  warned.add(key)
  context.reportWarning('Scene host cannot play video; displaying the authored poster when available.', { assetName, poster })
}

export interface SceneCharacterVisualRenderer {
  id: string
  canRender: (context: SceneRendererHostContext, character: Readonly<ViewCharacterProjection>) => boolean
  /**
   * Draw the character below `node`. The same node is passed again while the character stays, so
   * update what is there instead of adding it again. Not called when the character only moves or fades.
   */
  render: (
    context: SceneRendererHostContext,
    node: SceneHostNode,
    character: Readonly<ViewCharacterProjection>,
    boxSize?: { width: number, height: number },
  ) => Promise<void> | void
  /** Release what belongs to characters this renderer no longer draws. */
  reconcile?: (context: SceneRendererHostContext, activeCharacterIds: ReadonlySet<string>) => Promise<void> | void
}

const sceneCharacterVisualRenderers = new WeakMap<SceneRuntimeHost, SceneCharacterVisualRenderer[]>()
const sceneCharacterVisualListeners = new WeakMap<
  SceneRuntimeHost,
  Set<(renderer?: SceneCharacterVisualRenderer, action?: 'register' | 'unregister') => void>
>()

function notifySceneCharacterVisualListeners(
  host: SceneHost,
  renderer?: SceneCharacterVisualRenderer,
  action?: 'register' | 'unregister',
): void {
  const listeners = sceneCharacterVisualListeners.get(host.runtime)
  if (!listeners) {
    return
  }
  for (const listener of [...listeners]) {
    listener(renderer, action)
  }
}

export function subscribeSceneCharacterVisualRenderers(
  host: SceneHost,
  listener: (renderer?: SceneCharacterVisualRenderer, action?: 'register' | 'unregister') => void,
): () => void {
  const listeners = sceneCharacterVisualListeners.get(host.runtime) || new Set<(renderer?: SceneCharacterVisualRenderer, action?: 'register' | 'unregister') => void>()
  listeners.add(listener)
  sceneCharacterVisualListeners.set(host.runtime, listeners)
  return () => {
    const current = sceneCharacterVisualListeners.get(host.runtime)
    if (!current) {
      return
    }
    current.delete(listener)
    if (current.size === 0) {
      sceneCharacterVisualListeners.delete(host.runtime)
    }
  }
}

export function registerSceneCharacterVisualRenderer(
  host: SceneHost,
  renderer: SceneCharacterVisualRenderer,
): () => void {
  const existing = sceneCharacterVisualRenderers.get(host.runtime) || []
  const next = existing.filter(entry => entry.id !== renderer.id)
  next.push(renderer)
  sceneCharacterVisualRenderers.set(host.runtime, next)
  notifySceneCharacterVisualListeners(host, renderer, 'register')
  return () => {
    const current = sceneCharacterVisualRenderers.get(host.runtime)
    if (!current) {
      return
    }
    const remaining = current.filter(entry => entry !== renderer)
    if (remaining.length > 0) {
      sceneCharacterVisualRenderers.set(host.runtime, remaining)
    }
    else {
      sceneCharacterVisualRenderers.delete(host.runtime)
    }
    notifySceneCharacterVisualListeners(host, renderer, 'unregister')
  }
}

export function resolveSceneCharacterVisualRenderer(
  context: SceneRendererHostContext,
  character: Readonly<ViewCharacterProjection>,
): SceneCharacterVisualRenderer | undefined {
  const renderers = sceneCharacterVisualRenderers.get(context.host.runtime)
  if (!renderers || renderers.length === 0) {
    return undefined
  }
  return renderers.find(renderer => renderer.canRender(context, character))
}

interface CharacterVisual extends RetainedNode {
  /** The custom renderer that draws it, or none for sprites. */
  renderer?: string
  /** Everything but placement. A difference needs a full render. */
  content?: string
  metadata: Record<string, unknown>
  /** A single picture on the character node itself. */
  picture?: string
  /** Sprite layers by their index in the manifest. */
  parts: Map<number, CharacterPart>
  /** Sprite layers that are switched off, which an animation can switch on. */
  hidden: Map<number, SpriteResolvedLayer>
  /** What this character looked like under another renderer, kept until this one has drawn it. */
  previous?: CharacterVisual
}

interface CharacterPart extends RetainedNode {
  index: number
  layer: SpriteResolvedLayer
  asset: string
  maskAsset?: string
  resource?: SceneHostResource
  mask?: SceneHostResource
  drawn?: string
}

const characterVisuals = new WeakMap<SceneHostNode, Map<string, CharacterVisual>>()

/** Characters keep their nodes between renders, and their looks until the new ones are loaded. */
export async function renderSceneCharacters(context: SceneRendererHostContext, options: RenderSceneCharactersOptions = {}): Promise<void> {
  const layer = context.getLayerNode('characters', 'character-layer', 30)
  const visuals = characterVisuals.get(layer) || new Map<string, CharacterVisual>()
  characterVisuals.set(layer, visuals)
  const characters = options.characters || projectCharacters(context.getViewState().characters, context.getViewState().animations, context.host.runtime.now())
  const failures = await renderEach(characters, character => renderCharacter(context, layer, visuals, character, options))
  const ids = new Set(characters.map(character => character.id))
  failures.push(...await renderEach([...(sceneCharacterVisualRenderers.get(context.host.runtime) || [])], renderer =>
    renderer.reconcile?.(context, new Set([...ids].filter(id => visuals.get(id)?.renderer === renderer.id)))))
  for (const [id, visual] of [...visuals]) {
    if (ids.has(id))
      continue
    removeCharacterVisual(context, visual)
    visuals.delete(id)
  }
  arrangeNodes(context, layer, [...ids].map(id => visuals.get(id)!.node))
  throwProjectionFailures(failures)
}

/**
 * Move and fade the characters on screen without loading anything or calling custom renderers.
 * Returns false when they also need `renderSceneCharacters`, because somebody entered, left or looks different.
 */
export function syncSceneCharacterMotion(context: SceneRendererHostContext, options: RenderSceneCharactersOptions = {}): boolean {
  const visuals = characterVisuals.get(context.getLayerNode('characters', 'character-layer', 30))
  const characters = options.characters || projectCharacters(context.getViewState().characters, context.getViewState().animations, context.host.runtime.now())
  let complete = (visuals?.size ?? 0) === new Set(characters.map(character => character.id)).size
  for (const character of characters) {
    const visual = visuals?.get(character.id)
    if (!visual) {
      complete = false
      continue
    }
    if (visual.content !== characterContent(character) || visual.renderer !== resolveSceneCharacterVisualRenderer(context, character)?.id)
      complete = false
    placeCharacter(context, visual, character, options.boxSize)
    const presencePhase = options.presencePhases?.get(character.id)
    if (visual.metadata.presencePhase !== presencePhase)
      setCharacterMetadata(context, visual, { ...visual.metadata, presencePhase })
    for (const [index, part] of visual.parts) {
      const layer = projectCharacterPart(context, character, part.layer, index)
      if (layer.visible === false || layer.asset !== part.asset || layer.mask !== part.maskAsset)
        complete = false
      else
        drawCharacterPart(context, part, layer, options.boxSize)
    }
    for (const [index, layer] of visual.hidden) {
      if (projectCharacterPart(context, character, layer, index).visible !== false)
        complete = false
    }
  }
  return complete
}

interface DialogueVisual extends RetainedNode {
  rich: boolean
  avatar?: DialogueAvatarVisual
}

interface DialogueAvatarVisual {
  node: SceneHostNode
  source: string
  /** Asset revision of the last finished attempt, also when it failed. */
  revision?: number
}

const dialogueVisuals = new WeakMap<SceneHostNode, DialogueVisual>()

export async function renderSceneDialogue(context: SceneRendererHostContext, options: RenderSceneDialogueOptions = {}): Promise<void> {
  const layer = context.getLayerNode('dialogue', 'dialogue-layer', 50)
  const view = context.getViewState()
  const dialogue = viewAllowsDialogueChrome(view)
    ? options.typewriter?.dialogue || projectDialogue(view.dialogue, view.animations, context.host.runtime.now(), view.plugins.dialogue as Record<string, unknown> | undefined)
    : undefined
  const visual = dialogueVisuals.get(layer)
  if (!dialogue?.visible) {
    if (visual) {
      removeDialogueAvatar(context, visual)
      context.host.nodes.destroyNode(visual.node)
      dialogueVisuals.delete(layer)
    }
    return
  }
  const rich = isRichTextDocument(dialogue.text) || isRichTextDocument(dialogue.speaker)
  const box = visual?.rich === rich ? visual : createDialogueBox(context, layer, rich, visual)
  setDialogueNodeText(context, box.node, dialogue)
  context.host.nodes.setNodeMetadata?.(box.node, {
    characterId: dialogue.characterId,
    avatar: dialogue.avatar,
    mode: dialogue.mode,
    typewriter: options.typewriter
      ? {
          revealing: options.typewriter.revealing,
          visibleCharacters: options.typewriter.visibleCharacters,
        }
      : undefined,
  })
  const safe = context.getStageLayout().safeArea
  updateNodeTransform(context, box, {
    x: safe.x + 32,
    y: safe.y + Math.max(0, safe.height - 200),
    width: Math.max(0, safe.width - 64),
    height: Math.min(168, safe.height),
    ...motionTransform(dialogue as unknown as Record<string, unknown>),
  })
  await syncDialogueAvatar(context, box, dialogue)
}

/** Hosts show plain and rich text with different components, so the other kind needs another node. */
function createDialogueBox(context: SceneRendererHostContext, layer: SceneHostNode, rich: boolean, replaced: DialogueVisual | undefined): DialogueVisual {
  const box: DialogueVisual = { node: context.host.nodes.createNode('dialogue-box', { parent: layer }), rich, avatar: replaced?.avatar }
  if (box.avatar)
    context.host.nodes.appendChild(box.node, box.avatar.node)
  if (replaced)
    context.host.nodes.destroyNode(replaced.node)
  dialogueVisuals.set(layer, box)
  return box
}

function placeChoices(context: SceneRendererHostContext) {
  const view = context.getViewState()
  const projection = projectChoices(
    viewAllowsDialogueChrome(view) ? view.choices : [],
    view.animations,
    context.host.runtime.now(),
    view.plugins.choices as Record<string, unknown> | undefined,
  )
  const safeArea = context.getStageLayout().safeArea
  return {
    ...projection,
    content: JSON.stringify([viewAllowsDialogueChrome(view), omitMotion(projection.panel), projection.choices.map(omitMotion)]),
    transforms: [
      { zIndex: 60, ...motionTransform(projection.panel) },
      ...projection.choices.map((choice, index) => {
        const motion = motionTransform(choice as unknown as Record<string, unknown>)
        return {
          x: safeArea.x + (motion.x ?? 0),
          y: safeArea.y + index * 72 + (motion.y ?? 0),
          width: motion.width ?? safeArea.width,
          height: motion.height ?? 64,
          opacity: motion.opacity ?? (choice.enabled ? 1 : 0.45),
          zIndex: motion.zIndex ?? index,
          scaleX: motion.scaleX,
          scaleY: motion.scaleY,
          rotation: motion.rotation,
        }
      }),
    ],
  } satisfies LayerPlacement & typeof projection
}

/** Move and fade the choices on screen. Returns false when they need `renderSceneChoices`. */
export function syncSceneChoicesMotion(context: SceneRendererHostContext): boolean {
  return moveLayer(context, context.getLayerNode('choices', 'choice-layer', 60), placeChoices(context))
}

export async function renderSceneChoices(context: SceneRendererHostContext): Promise<void> {
  const layer = context.getLayerNode('choices', 'choice-layer', 60)
  context.host.nodes.clearChildren(layer)
  context.releaseLayerResources('choices')
  const projection = placeChoices(context)
  const place = placeLayer(context, layer, projection)
  if (!viewAllowsDialogueChrome(context.getViewState()))
    return
  context.host.nodes.setNodeMetadata?.(layer, {
    panel: projection.panel,
  })
  await applySceneUiControlSkin(context, layer, {
    layerId: 'choices',
    resourceKey: 'panel',
    kind: 'panel',
  })
  for (const [index, choice] of projection.choices.entries()) {
    const node = context.host.nodes.createNode('choice', { parent: layer, name: `choice:${choice.id}` })
    context.host.nodes.setNodeText(node, choiceText(choice), { fontSize: 28 })
    context.host.nodes.setNodeControl?.(node, {
      kind: 'button',
      value: choice.id,
      disabled: choice.enabled === false,
      label: choiceText(choice),
    })
    place(index + 1, node)
    context.host.nodes.setNodeMetadata?.(node, {
      choiceId: choice.id,
      enabled: choice.enabled,
      target: choice.target,
    })
    await applySceneUiControlSkin(context, node, {
      layerId: 'choices',
      resourceKey: `choice:${choice.id}`,
      kind: 'button',
      skinId: resolveUiChoiceSkinReference(context.getViewState(), choice),
      disabled: choice.enabled === false,
    })
  }
}

export function renderSceneEffects(context: SceneRendererHostContext): void {
  const layer = context.getLayerNode('effects', 'effect-layer', 40)
  context.host.nodes.clearChildren(layer)
  for (const effect of context.getViewState().effects) {
    renderEffect(context, layer, projectEffect(effect, context.getViewState().animations, context.host.runtime.now()))
  }
}

export async function renderSceneAudio(context: SceneRendererHostContext, options: RenderSceneAudioOptions = {}): Promise<void> {
  const now = context.host.runtime.now()
  const projection = projectAudioProjection<Record<string, unknown>>(context.getViewState(), now)
  const tracks = collectAudioTracks(projection)
  syncAudioBuses(context, projection, options.busAutomationStarts, now)
  const listenerProjection = projection && isRecord(projection.listener)
    ? projection.listener as AudioSpatialListenerProjection
    : undefined
  context.host.audio.setListener?.(resolveAudioListener(listenerProjection))
  const outputProfile = projection && (projection.spatialOutputProfile === 'speakers' || projection.spatialOutputProfile === 'off')
    ? projection.spatialOutputProfile as AudioSpatialOutputProfile
    : 'headphones'
  const activeKeys: string[] = []
  const failures = await renderEach(tracks, async (track) => {
    const assetName = stringValue(track.assetName || track.assetKey)
    if (!assetName)
      return
    const kind = stringValue(track.kind, 'audio')
    const id = stringValue(track.id, assetName)
    const key = `${kind}:${id}`
    // A track that fails to load is still wanted, so what already plays under its key is kept.
    activeKeys.push(key)
    const resource = await resolveAssetWithTargetPackages(context, 'audio', assetName, audioTrackPackageIds(track))
    if (!resource) {
      activeKeys.pop()
      return
    }
    const state = stringValue(track.state, 'playing')
    const rawSpatial = isRecord(track.spatial) ? track.spatial as AudioSpatialProjection : undefined
    const resolvedSpatial: SceneHostAudioSpatial | undefined = rawSpatial
      ? resolveAudioSpatial(rawSpatial, {
          fallbackCharacterId: typeof track.characterId === 'string' ? track.characterId : undefined,
          outputProfile,
        })
      : undefined
    await context.syncAudioHandle('audio', key, resource, {
      loop: booleanValue(track.loop, kind === 'bgm' || kind === 'ambient'),
      volume: audioVolume(track),
      playbackRate: numberValue(track.playbackRate, 1),
      bus: stringValue(track.bus, kind),
      playing: state !== 'paused' && state !== 'stopped',
      playAt: numberValue(track.playAt, undefined),
      state,
      fadeInMs: numberValue(track.fadeInMs, undefined),
      fadeOutMs: numberValue(track.fadeOutMs, undefined),
      crossfadeMs: numberValue(track.crossfadeMs, undefined),
      seekMs: numberValue(track.seekMs, undefined),
      offsetMs: numberValue(track.offsetMs, undefined),
      eq: arrayRecords(track.eq),
      spatial: resolvedSpatial,
      automation: arrayRecords(track.automation),
      interruptible: booleanValue(track.interruptible, kind === 'voice' || kind === 'sfx'),
      endedPayload: audioTrackEndedPayload(track, kind, id, assetName),
    })
    context.setLayerResource('audio', key, resource)
  })
  context.releaseAudioHandles('audio', activeKeys)
  throwProjectionFailures(failures)
}

function placeUi(context: SceneRendererHostContext, options: RenderSceneUiOptions) {
  const view = context.getViewState()
  const now = context.host.runtime.now()
  const handled = new Set(options.handledElementIds || [])
  const overlayEntries = Object.entries(view.ui.overlays || {})
    .filter(([elementId, overlay]) => !handled.has(elementId) && uiOverlayIsVisible(overlay))
    .sort(compareSceneUiOverlayEntries)
  const topEntry = overlayEntries[overlayEntries.length - 1]
  const layerZIndex = resolveSceneUiOverlayZIndex(topEntry?.[1], defaultSceneUiOverlayPlacement(topEntry?.[0]))
  const overlays = overlayEntries.map(([elementId, overlay]) => {
    const projected = projectUiOverlay(overlay as unknown as Record<string, unknown>, elementId, view.animations, now)
    const transform: SceneHostTransform = {
      ...(uiOverlayIsRenderOnly(overlay) ? renderOnlyOverlayTransform : overlayTransform)(context, projected),
      zIndex: resolveSceneUiOverlayZIndex(overlay, defaultSceneUiOverlayPlacement(elementId)),
    }
    // A surface can animate parts of its own, which only drawing it again shows.
    const parts = new Set((view.animations || [])
      .flatMap(animation => animation.resolvedTracks.map(track => track.target))
      .filter(target => target.startsWith(`ui:${elementId}`) && target !== `ui:${elementId}`))
    const content = [elementId, omitMotion(projected), [...parts].map(target => collectTrackValues(view.animations, target, now))]
    return { elementId, overlay, projected, transform, content }
  })
  return {
    overlayEntries,
    overlays,
    layer: context.getLayerNode('ui', 'ui-layer', layerZIndex),
    content: JSON.stringify(overlays.map(item => item.content)),
    transforms: [{ zIndex: layerZIndex }, ...overlays.map(item => item.transform)],
  }
}

/** Move and fade the panels on screen. Returns false when they need `renderSceneUi`. */
export function syncSceneUiMotion(context: SceneRendererHostContext, options: RenderSceneUiOptions = {}): boolean {
  const placement = placeUi(context, options)
  return moveLayer(context, placement.layer, placement)
}

export async function renderSceneUi(context: SceneRendererHostContext, options: RenderSceneUiOptions = {}): Promise<void> {
  const placement = placeUi(context, options)
  const { layer, overlayEntries } = placement
  const topEntry = overlayEntries[overlayEntries.length - 1]
  context.host.nodes.clearChildren(layer)
  context.releaseLayerResources('ui')
  const place = placeLayer(context, layer, placement)
  const activeScene = resolveActiveUiSceneProjection(Object.fromEntries(overlayEntries), defaultSceneUiOverlayPlacement)
  const layerPlacement = resolveSceneUiOverlayPlacement(topEntry?.[1], defaultSceneUiOverlayPlacement(topEntry?.[0]))
  context.host.nodes.setNodeMetadata?.(layer, {
    overlayPlacement: layerPlacement,
    uiScene: activeScene,
    defaultChrome: activeScene && !uiSceneAllowsDefaultChrome(activeScene) ? false : activeScene?.overlay?.defaultChrome,
    hideHud: activeScene && !uiSceneAllowsHudChrome(activeScene) ? true : activeScene?.overlay?.hideHud,
    hideDialogue: activeScene && !uiSceneAllowsDialogueChrome(activeScene) ? true : activeScene?.overlay?.hideDialogue,
  })
  throwProjectionFailures(await renderEach(placement.overlays.entries(), async ([index, { elementId, overlay, projected }]) => {
    if (uiOverlayIsRenderOnly(overlay)) {
      await renderSceneRenderOnlyOverlay(context, options, layer, elementId, overlay, projected, node => place(index + 1, node))
      return
    }
    const node = context.host.nodes.createNode('ui-overlay', { parent: layer, name: elementId })
    context.host.nodes.setNodeVisible(node, projected.visible !== false)
    place(index + 1, node)
    context.host.nodes.setNodeControl?.(node, {
      kind: 'panel',
      label: stringValue(projected.title, titleFromField(elementId)),
    })
    context.host.nodes.setNodeMetadata?.(node, {
      elementId,
      overlay: projected,
      overlayPlacement: resolveSceneUiOverlayPlacement(overlay, defaultSceneUiOverlayPlacement(elementId)),
      uiAction: 'panel',
    })
    await applySceneUiControlSkin(context, node, {
      layerId: 'ui',
      resourceKey: `overlay:${elementId}`,
      kind: 'panel',
      skinId: resolveUiOverlaySkinReference(context.getViewState(), overlay),
    })
    await renderUiOverlayContent(context, node, elementId, projected, overlay)
  }))
}

async function renderSceneRenderOnlyOverlay(
  context: SceneRendererHostContext,
  options: RenderSceneUiOptions,
  parent: SceneHostNode,
  elementId: string,
  overlay: ViewUiOverlayProjection,
  projected: Record<string, unknown>,
  place: (node: SceneHostNode) => void,
): Promise<void> {
  const scene = overlay.scene
  const nodeKind = scene?.presentation === 'scene' ? 'ui-render-only-scene' : 'ui-render-only-overlay'
  const node = context.host.nodes.createNode(nodeKind, { parent, name: elementId })
  context.host.nodes.setNodeVisible(node, projected.visible !== false)
  place(node)
  const surface = getUiOverlaySurfaceProjection(overlay)
  const surfaceKey = surface?.key.trim()
  context.host.nodes.setNodeMetadata?.(node, {
    elementId,
    overlay: projected,
    uiScene: scene,
    overlayPlacement: resolveSceneUiOverlayPlacement(overlay, defaultSceneUiOverlayPlacement(elementId)),
    renderMode: 'render-only',
    interactive: uiOverlayIsInteractive(overlay),
    surface,
  })

  const renderSurface = surfaceKey ? options.renderOnlySurfaces?.[surfaceKey] : undefined
  if (!surface || !surfaceKey || !renderSurface) {
    const surfaceOwner = scene?.renderMode === 'render-only' ? 'UI scene' : 'overlay'
    context.reportWarning(surfaceKey
      ? `Render-only ${surfaceOwner} surface "${surfaceKey}" is not registered for Scene.`
      : `Render-only ${surfaceOwner} "${elementId}" is missing surface.key.`, {
      elementId,
      sceneId: scene?.id,
      surfaceKey,
    })
    return
  }

  await renderSurface({
    elementId,
    overlay,
    scene,
    surface,
    projected,
    context,
    parentNode: node,
  })
}

function renderOnlyOverlayTransform(context: SceneRendererHostContext, projected: Record<string, unknown>): SceneHostTransform {
  const layout = context.getStageLayout()
  return {
    x: numberValue(projected.x, 0),
    y: numberValue(projected.y, 0),
    width: numericDimension(projected.width as number | string | undefined) ?? layout.logicalWidth,
    height: numericDimension(projected.height as number | string | undefined) ?? layout.logicalHeight,
    scaleX: numberValue(projected.scaleX, numberValue(projected.scale, undefined)),
    scaleY: numberValue(projected.scaleY, numberValue(projected.scale, undefined)),
    rotation: numberValue(projected.rotation, undefined),
    opacity: numberValue(projected.opacity, 1),
    zIndex: numberValue(projected.zIndex, 0),
  }
}

export async function captureSceneSavePreview(context: SceneRendererHostContext, view: Readonly<QuaViewProjection>, payload: {
  requestId: string
  saveOpId: string
  slotId: string
  policy: {
    uiMode?: string
    format?: string
    quality?: number
    maxWidth?: number
    maxHeight?: number
  }
}): Promise<void> {
  const capture = await context.captureStage({
    mimeType: payload.policy.format,
    quality: payload.policy.quality,
    maxWidth: payload.policy.maxWidth,
    maxHeight: payload.policy.maxHeight,
  }, payload.policy)
  await context.getActions().requestPluginEvent('save-preview:scene-captured', {
    requestId: payload.requestId,
    slotId: payload.slotId,
    viewRevision: view.flowControl.revision,
  })
  await context.emitRenderToLogic(RenderToLogicEvents.SAVE_PREVIEW_CAPTURE_RESULT, {
    requestId: payload.requestId,
    saveOpId: payload.saveOpId,
    slotId: payload.slotId,
    timestamp: context.host.runtime.now(),
    mimeType: capture.mimeType,
    image: {
      kind: 'bytes',
      bytes: capture.bytes,
    },
    width: capture.width,
    height: capture.height,
    capturedAt: capture.capturedAt,
  })
}

function setDialogueNodeText(
  context: SceneRendererHostContext,
  node: SceneHostNode,
  dialogue: ViewDialogueProjection,
): void {
  const style = {
    fontSize: numberValue((dialogue as unknown as Record<string, unknown>).fontSize, 32),
    color: stringValue((dialogue as unknown as Record<string, unknown>).color, '#ffffff'),
  }
  if (isRichTextDocument(dialogue.text) || isRichTextDocument(dialogue.speaker)) {
    context.host.nodes.setNodeRichText(node, dialogueMarkup(dialogue), style)
    return
  }
  const speaker = dialogue.speaker !== undefined
    ? richTextToPlainText(dialogue.speaker)
    : dialogue.characterName
  const text = [speaker, richTextToPlainText(dialogue.text)].filter(Boolean).join('\n')
  context.host.nodes.setNodeText(node, text, style)
}

function dialogueMarkup(dialogue: ViewDialogueProjection): string {
  const parts: string[] = []
  if (dialogue.speaker !== undefined) {
    parts.push(wrapRichTextStyle(
      richTextContentToSceneMarkup(dialogue.speaker),
      (dialogue.speakerStyle as Readonly<Record<string, unknown>> | undefined) || {},
    ))
  }
  else if (dialogue.characterName) {
    parts.push(`<b>${escapeRichTextMarkup(dialogue.characterName)}</b>`)
  }
  parts.push(richTextContentToSceneMarkup(dialogue.text))
  return parts.filter(Boolean).join('\n')
}

/** The typewriter renders every frame, so the avatar loads only when it or its art changed. */
async function syncDialogueAvatar(context: SceneRendererHostContext, box: DialogueVisual, dialogue: ViewDialogueProjection): Promise<void> {
  const projection = dialogue.avatar
  if (!projection) {
    removeDialogueAvatar(context, box)
    return
  }
  const type = projection.type || 'images'
  const packages = runtimePackageCandidatesFromMetadata({
    ...(projection.metadata || {}),
    ...(projection.runtimePackageId ? { contentPackageId: projection.runtimePackageId } : {}),
  })
  const source = JSON.stringify([type, projection.name, packages])
  // Never show the previous speaker's face beside the new speaker's words.
  if (box.avatar && box.avatar.source !== source)
    removeDialogueAvatar(context, box)
  const avatar = box.avatar ||= { node: context.host.nodes.createNode('dialogue-avatar', { parent: box.node }), source }
  context.host.nodes.setNodeMetadata?.(avatar.node, {
    avatar: projection,
    characterId: dialogue.characterId,
  })
  const revision = context.trackAsset(type, projection.name)
  if (avatar.revision === revision)
    return
  let resource: SceneHostResource | undefined
  try {
    resource = await resolveAssetWithTargetPackages(context, type, projection.name, packages)
  }
  catch (error) {
    if (!(error instanceof CancelledProjection) && box.avatar === avatar) {
      avatar.revision = revision
      context.host.nodes.setNodeSprite(avatar.node, undefined)
      context.setLayerResource('dialogue', 'avatar', undefined)
    }
    throw error
  }
  if (box.avatar !== avatar) {
    if (resource)
      context.releaseAsset(resource)
    return
  }
  avatar.revision = revision
  context.host.nodes.setNodeSprite(avatar.node, resource)
  context.setLayerResource('dialogue', 'avatar', resource)
}

function removeDialogueAvatar(context: SceneRendererHostContext, box: DialogueVisual): void {
  if (!box.avatar)
    return
  context.host.nodes.destroyNode(box.avatar.node)
  context.setLayerResource('dialogue', 'avatar', undefined)
  box.avatar = undefined
}

function richTextContentToSceneMarkup(content: RichTextContent): string {
  if (!isRichTextDocument(content))
    return escapeRichTextMarkup(content)
  return content.blocks.map(block => richTextBlockToSceneMarkup(block)).join('\n')
}

function richTextBlockToSceneMarkup(block: Readonly<RichTextBlockProjection>): string {
  return wrapRichTextStyle(
    block.spans.map(span => richTextSpanToSceneMarkup(span)).join(''),
    block,
  )
}

function richTextSpanToSceneMarkup(span: Readonly<RichTextSpanProjection>): string {
  const text = span.ruby
    ? `${span.text}(${span.ruby})`
    : span.text
  return wrapRichTextStyle(escapeRichTextMarkup(text), span)
}

function wrapRichTextStyle(markup: string, style: Readonly<Record<string, unknown>>): string {
  let next = markup
  const color = stringValue(style.color)
  const fontSize = numericDimension(style.fontSize as number | string | undefined)
  if (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600)
    next = `<b>${next}</b>`
  if (style.fontStyle === 'italic' || style.fontStyle === 'oblique')
    next = `<i>${next}</i>`
  if (fontSize !== undefined)
    next = `<size=${Math.round(fontSize)}>${next}</size>`
  if (color)
    next = `<color=${color}>${next}</color>`
  return next
}

function escapeRichTextMarkup(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function renderCharacter(
  context: SceneRendererHostContext,
  layer: SceneHostNode,
  visuals: Map<string, CharacterVisual>,
  character: ViewCharacterProjection,
  options: RenderSceneCharactersOptions,
): Promise<void> {
  const customRenderer = resolveSceneCharacterVisualRenderer(context, character)
  const current = visuals.get(character.id)
  const visual: CharacterVisual = current && current.renderer === customRenderer?.id
    ? current
    : {
        node: addNode(context, layer, 'character', character.id),
        renderer: customRenderer?.id,
        metadata: {},
        parts: new Map(),
        hidden: new Map(),
        previous: current,
      }
  visuals.set(character.id, visual)
  visual.content = characterContent(character)
  context.host.nodes.setNodeVisible(visual.node, character.visible !== false)
  placeCharacter(context, visual, character, options.boxSize)
  setCharacterMetadata(context, visual, {
    characterId: character.id,
    expression: character.expression,
    presencePhase: options.presencePhases?.get(character.id),
    ...(customRenderer ? { characterVisual: customRenderer.id } : {}),
  })
  let failure: unknown
  try {
    if (customRenderer) {
      await customRenderer.render(context, visual.node, character, options.boxSize)
    }
    else {
      await renderCharacterSprite(context, visual, character, options.boxSize)
    }
  }
  catch (error) {
    if (error instanceof CancelledProjection)
      throw error
    failure = error
  }
  if (visual.previous) {
    removeCharacterVisual(context, visual.previous)
    visual.previous = undefined
  }
  if (failure)
    throw failure
}

/** What a character looks like, without where it stands. */
function characterContent(character: ViewCharacterProjection): string {
  return JSON.stringify({ ...character, position: undefined, opacity: undefined, layer: undefined })
}

function placeCharacter(context: SceneRendererHostContext, visual: CharacterVisual, character: ViewCharacterProjection, boxSize?: { width: number, height: number }): void {
  const { position } = character
  const layout = context.getStageLayout()
  updateNodeTransform(context, visual, {
    ...positionTransform(position),
    ...(boxSize
      ? {
          x: (position?.x ?? layout.logicalWidth / 2) - boxSize.width * (position?.anchor === 'left' ? 0 : position?.anchor === 'right' ? 1 : 0.5),
          y: (position?.y ?? layout.logicalHeight / 2) - boxSize.height / 2,
          width: boxSize.width,
          height: boxSize.height,
          anchorX: 0.5,
          anchorY: 1,
        }
      : {}),
    opacity: character.opacity,
    zIndex: character.layer,
  })
}

function setCharacterMetadata(context: SceneRendererHostContext, visual: CharacterVisual, metadata: Record<string, unknown>): void {
  visual.metadata = metadata
  context.host.nodes.setNodeMetadata?.(visual.node, metadata)
}

function removeCharacterVisual(context: SceneRendererHostContext, visual: CharacterVisual): void {
  if (visual.previous)
    removeCharacterVisual(context, visual.previous)
  removeCharacterParts(context, visual)
  context.host.nodes.destroyNode(visual.node)
  context.setLayerResource('characters', characterResourceKey(visual), undefined)
}

function removeCharacterParts(context: SceneRendererHostContext, visual: CharacterVisual): void {
  for (const index of [...visual.parts.keys()])
    removeCharacterPart(context, visual, index)
  visual.hidden = new Map()
}

function removeCharacterPart(context: SceneRendererHostContext, visual: CharacterVisual, index: number): void {
  context.host.nodes.destroyNode(visual.parts.get(index)!.node)
  visual.parts.delete(index)
  context.setLayerResource('characters', characterResourceKey(visual, index), undefined)
  context.setLayerResource('characters', `${characterResourceKey(visual, index)}:mask`, undefined)
}

/** Named after the node: while one look replaces another, both hold their resources. */
function characterResourceKey(visual: CharacterVisual, index?: number): string {
  return index === undefined ? `character:${visual.node.id}` : `character:${visual.node.id}:sprite:${index}`
}

async function renderCharacterSprite(
  context: SceneRendererHostContext,
  visual: CharacterVisual,
  character: ViewCharacterProjection,
  boxSize?: { width: number, height: number },
): Promise<void> {
  const targetPackageIds = runtimePackageCandidatesFromMetadata(character.metadata)
  const manifest = await loadSpriteManifest(context, character.sprite, targetPackageIds)
  const projection = manifest && resolveSpriteProjection(manifest, character.sprite, character.expression)
  if (!projection) {
    await renderCharacterPicture(context, visual, character.sprite, targetPackageIds)
    return
  }

  setCharacterMetadata(context, visual, {
    ...visual.metadata,
    spriteFamily: projection.family,
    sprite: projection.sprite,
    spriteExpression: projection.expression,
    spriteFallbackUsed: projection.fallbackUsed,
  })

  // Load every layer first, so an expression change never shows the old face on the new body.
  const loaded = new Map<number, { projected: SpriteResolvedLayer, resource?: SceneHostResource, mask?: SceneHostResource }>()
  const hidden = new Map<number, SpriteResolvedLayer>()
  const failures = await renderEach(projection.layers.entries(), async ([index, layer]) => {
    const projected = projectCharacterPart(context, character, layer, index)
    if (projected.visible === false) {
      hidden.set(index, layer)
      return
    }
    const resource = await resolveSpriteLayerResource(context, projected, targetPackageIds)
    try {
      const mask = await resolveAssetWithTargetPackages(context, 'characters', projected.mask, targetPackageIds)
      loaded.set(index, { projected, resource, mask })
    }
    catch (error) {
      if (resource && !(error instanceof CancelledProjection))
        context.releaseAsset(resource)
      throw error
    }
  })

  for (const index of [...visual.parts.keys()]) {
    const part = visual.parts.get(index)!
    const next = loaded.get(index)?.projected
    // A host cannot be told to forget a size, and a node keeps its name.
    if (!next || next.kind !== part.layer.kind || (part.transform?.width !== undefined && characterPartSize(next, boxSize).width === undefined))
      removeCharacterPart(context, visual, index)
  }
  for (const [index, { projected, resource, mask }] of loaded) {
    const retained = visual.parts.get(index)
    const part: CharacterPart = {
      node: retained?.node || addNode(context, visual.node, 'character-sprite-layer', `${character.id}:sprite:${projected.kind}:${index}`),
      transform: retained?.transform,
      drawn: retained?.drawn,
      index,
      layer: projection.layers[index]!,
      asset: projected.asset,
      maskAsset: projected.mask,
      resource,
      mask,
    }
    visual.parts.set(index, part)
    drawCharacterPart(context, part, projected, boxSize)
    context.setLayerResource('characters', characterResourceKey(visual, index), resource)
    context.setLayerResource('characters', `${characterResourceKey(visual, index)}:mask`, mask)
    context.host.nodes.setNodeMetadata?.(part.node, {
      characterId: character.id,
      spriteLayerKind: projected.kind,
      spriteLayerIndex: index,
      asset: projected.asset,
      frame: projected.frame ? { ...projected.frame } : undefined,
      mask: projected.mask,
      blendMode: projected.blendMode,
    })
  }
  visual.hidden = hidden
  clearCharacterPicture(context, visual)
  arrangeNodes(context, visual.node, [...visual.parts].sort(([left], [right]) => left - right).map(([, part]) => part.node))
  throwProjectionFailures(failures)
}

async function renderCharacterPicture(
  context: SceneRendererHostContext,
  visual: CharacterVisual,
  sprite: string | undefined,
  targetPackageIds?: readonly string[],
): Promise<void> {
  let resource: SceneHostResource | undefined
  try {
    resource = await resolveAssetWithTargetPackages(context, 'characters', sprite, targetPackageIds)
  }
  catch (error) {
    if (!(error instanceof CancelledProjection)) {
      clearCharacterPicture(context, visual)
      removeCharacterParts(context, visual)
    }
    throw error
  }
  if (!resource) {
    clearCharacterPicture(context, visual)
  }
  else if (visual.picture !== resource.id) {
    context.host.nodes.setNodeSprite(visual.node, resource)
    visual.picture = resource.id
  }
  context.setLayerResource('characters', characterResourceKey(visual), resource)
  removeCharacterParts(context, visual)
}

function clearCharacterPicture(context: SceneRendererHostContext, visual: CharacterVisual): void {
  if (visual.picture === undefined)
    return
  context.host.nodes.setNodeSprite(visual.node, undefined)
  context.setLayerResource('characters', characterResourceKey(visual), undefined)
  visual.picture = undefined
}

function projectCharacterPart(context: SceneRendererHostContext, character: ViewCharacterProjection, layer: SpriteResolvedLayer, index: number): SpriteResolvedLayer {
  return projectSpriteLayerForAnimation(layer, character.id, layer.kind, index, context.getViewState().animations, context.host.runtime.now())
}

function characterPartSize(layer: SpriteResolvedLayer, boxSize?: { width: number, height: number }): { width?: number, height?: number } {
  return { width: boxSize?.width ?? layer.frame?.width, height: boxSize?.height ?? layer.frame?.height }
}

function drawCharacterPart(
  context: SceneRendererHostContext,
  part: CharacterPart,
  layer: SpriteResolvedLayer,
  boxSize?: { width: number, height: number },
): void {
  const lighting = context.getViewState().background?.characterLighting
  const drawn = JSON.stringify([part.resource?.id, part.mask?.id, lighting, layer.frame, layer.mask, layer.blendMode])
  if (part.drawn !== drawn) {
    context.host.nodes.setNodeSprite(part.node, part.resource, {
      mode: 'sprite',
      lighting,
      frame: layer.frame ? { ...layer.frame } : undefined,
      mask: layer.mask
        ? {
            assetName: layer.mask,
            assetType: 'characters',
            resource: part.mask,
            resourceId: part.mask?.id,
          }
        : undefined,
      blendMode: layer.blendMode,
      metadata: {
        spriteLayerKind: layer.kind,
        frame: layer.frame ? { ...layer.frame } : undefined,
        mask: layer.mask,
        maskResourceId: part.mask?.id,
        blendMode: layer.blendMode,
      },
    })
    part.drawn = drawn
  }
  // Opacity belongs to the node alone. Godot and Unity multiply it with the sprite's own.
  updateNodeTransform(context, part, {
    x: layer.offsetX,
    y: layer.offsetY,
    ...characterPartSize(layer, boxSize),
    scaleX: layer.scale,
    scaleY: layer.scale,
    rotation: layer.rotation,
    opacity: layer.opacity,
    zIndex: layer.zIndex ?? part.index,
    anchorX: boxSize ? 0 : layer.anchor === 'left' ? 0 : layer.anchor === 'right' ? 1 : 0.5,
    anchorY: 0,
  })
}

async function resolveSpriteLayerResource(
  context: SceneRendererHostContext,
  layer: SpriteResolvedLayer,
  targetPackageIds?: readonly string[],
) {
  try {
    const resource = await resolveAssetWithTargetPackages(context, 'characters', layer.asset, targetPackageIds)
    if (resource || !layer.fallback)
      return resource
  }
  catch (error) {
    if (!layer.fallback)
      throw error
  }
  return await resolveAssetWithTargetPackages(context, 'characters', layer.fallback, targetPackageIds)
}

async function loadSpriteManifest(
  context: SceneRendererHostContext,
  sprite: string | undefined,
  targetPackageIds?: readonly string[],
): Promise<SpriteManifest | undefined> {
  const reference = resolveSpriteReference(sprite)
  if (!reference)
    return undefined
  try {
    return await getJSONWithTargetPackages<SpriteManifest>(context, 'characters', reference.manifestPath, targetPackageIds)
  }
  catch {
    return undefined
  }
}

function renderEffect(context: SceneRendererHostContext, layer: SceneHostNode, effect: ViewEffectProjection): void {
  const node = context.host.nodes.createNode('effect', { parent: layer, name: effect.id })
  context.host.nodes.setNodeTransform(node, {
    opacity: numberValue(effect.options?.opacity, undefined),
    scaleX: numberValue(effect.options?.scale, undefined),
    scaleY: numberValue(effect.options?.scale, undefined),
    ...motionTransform(effect as unknown as Record<string, unknown>),
  })
  context.host.nodes.setNodeMetadata?.(node, {
    effectId: effect.id,
    type: effect.type,
    target: effect.target,
    duration: effect.duration,
    intensity: effect.intensity,
    options: effect.options,
  })
}

function placeBackgroundItem(context: SceneRendererHostContext, visual: BackgroundVisual, { projection }: BackgroundItem): void {
  const { logicalWidth, logicalHeight } = context.getStageLayout()
  updateNodeTransform(context, visual, {
    x: projection.x,
    y: projection.y,
    width: numericDimension(projection.width) ?? logicalWidth,
    height: numericDimension(projection.height) ?? logicalHeight,
    scaleX: projection.scale,
    scaleY: projection.scale,
    rotation: projection.rotation,
    opacity: projection.opacity,
    zIndex: 'zIndex' in projection ? projection.zIndex : undefined,
    anchorX: 0.5,
    anchorY: 0.5,
  })
}

function backgroundCompositionOptions(
  composition: NonNullable<ViewBackgroundProjection['composition']>,
  mask: SceneHostSpriteMask | undefined,
): SceneHostSpriteOptions {
  const { blendMode, isolation } = composition
  const filter = composition.filter ? { ...composition.filter } : undefined
  return { blendMode, filter, mask, composition: { blendMode, isolation, filter, mask } }
}

async function resolveBackgroundSpriteMask(
  context: SceneRendererHostContext,
  projection: Pick<ViewBackgroundProjection | ViewBackgroundLayerProjection, 'composition' | 'metadata'>,
): Promise<SceneHostSpriteMask | undefined> {
  const mask: Readonly<BackgroundMaskProjection> | undefined = projection.composition?.mask
  if (!mask?.assetName)
    return mask && { ...mask }
  const assetType = normalizeBackgroundAssetType(mask.assetType)
  const resource = await resolveAssetWithTargetPackages(context, assetType, mask.assetName, runtimePackageCandidatesFromMetadata(projection.metadata))
  return { ...mask, assetType, resource, resourceId: resource?.id }
}

function projectSpriteLayerForAnimation(
  layer: SpriteResolvedLayer,
  animationTargetPrefix: string,
  layerKind: string,
  layerIndex: number,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): SpriteResolvedLayer {
  const tracks = [
    ...collectTrackValues(animations, `spriteLayer:${animationTargetPrefix}:${layerKind}:${layerIndex}`, now),
    ...collectTrackValues(animations, `spriteLayer:${animationTargetPrefix}:${layerKind}`, now),
    ...collectTrackValues(animations, `spriteLayer:${animationTargetPrefix}:${layerIndex}`, now),
  ]
  if (tracks.length === 0)
    return layer
  const projected: SpriteResolvedLayer = {
    ...layer,
    frame: layer.frame ? { ...layer.frame } : undefined,
  }
  applyTrackValues(projected as unknown as Record<string, unknown>, tracks)
  return projected
}

async function renderUiOverlayContent(
  context: SceneRendererHostContext,
  parent: SceneHostNode,
  elementId: string,
  projected: Record<string, unknown>,
  overlay: Readonly<Record<string, unknown>>,
): Promise<void> {
  const transform = overlayTransform(context, projected)
  const width = transform.width ?? context.getStageLayout().safeArea.width
  const height = transform.height ?? 480
  const padding = 32

  const title = stringValue(projected.title, titleFromField(elementId))
  const titleNode = context.host.nodes.createNode('ui-title', { parent, name: `${elementId}:title` })
  context.host.nodes.setNodeText(titleNode, title, { fontSize: 32, color: '#ffffff' })
  context.host.nodes.setNodeTransform(titleNode, {
    x: padding,
    y: 24,
    width: Math.max(0, width - padding * 2 - 160),
    height: 48,
    zIndex: 1,
  })

  const subtitle = stringValue(projected.subtitle)
  if (subtitle) {
    const subtitleNode = context.host.nodes.createNode('ui-subtitle', { parent, name: `${elementId}:subtitle` })
    context.host.nodes.setNodeText(subtitleNode, subtitle, { fontSize: 22, color: '#d8d8d8' })
    context.host.nodes.setNodeTransform(subtitleNode, {
      x: padding,
      y: 74,
      width: Math.max(0, width - padding * 2),
      height: 36,
      zIndex: 1,
    })
  }

  const description = stringValue(projected.description)
  if (description) {
    const descriptionNode = context.host.nodes.createNode('ui-description', { parent, name: `${elementId}:description` })
    context.host.nodes.setNodeText(descriptionNode, description, { fontSize: 24, color: '#ffffff' })
    context.host.nodes.setNodeTransform(descriptionNode, {
      x: padding,
      y: subtitle ? 118 : 84,
      width: Math.max(0, width - padding * 2),
      height: 96,
      zIndex: 1,
    })
  }

  await renderUiButton(context, parent, {
    elementId,
    index: -1,
    label: 'Close',
    x: Math.max(0, width - 144),
    y: 24,
    width: 112,
    height: 48,
    skinId: resolveUiOverlaySkinReference(context.getViewState(), overlay, 'button'),
    metadata: {
      uiAction: 'close',
      elementId,
    },
  })

  const actions = readUiActions(projected)
  let index = 0
  for (const action of actions) {
    const metadata = uiActionMetadata(elementId, action)
    if (!metadata)
      continue
    await renderUiButton(context, parent, {
      elementId,
      index,
      label: uiActionLabel(action, index),
      x: padding,
      y: height - padding - (actions.length - index) * 58,
      width: Math.min(360, Math.max(160, width - padding * 2)),
      height: 48,
      skinId: stringValue(recordValue(action, 'skinId')) || resolveUiOverlaySkinReference(context.getViewState(), overlay, 'button'),
      metadata,
    })
    index += 1
  }
}

async function renderUiButton(
  context: SceneRendererHostContext,
  parent: SceneHostNode,
  options: {
    elementId: string
    index: number
    label: string
    x: number
    y: number
    width: number
    height: number
    skinId?: string
    metadata: Record<string, unknown>
  },
): Promise<void> {
  const node = context.host.nodes.createNode('ui-button', {
    parent,
    name: options.index < 0 ? `${options.elementId}:close` : `${options.elementId}:action:${options.index}`,
  })
  context.host.nodes.setNodeText(node, options.label, { fontSize: 24, color: '#ffffff' })
  context.host.nodes.setNodeControl?.(node, {
    kind: 'button',
    label: options.label,
    value: options.index < 0 ? 'close' : String(options.index),
  })
  context.host.nodes.setNodeTransform(node, {
    x: options.x,
    y: options.y,
    width: options.width,
    height: options.height,
    zIndex: 2 + Math.max(0, options.index),
  })
  context.host.nodes.setNodeMetadata?.(node, options.metadata)
  await applySceneUiControlSkin(context, node, {
    layerId: 'ui',
    resourceKey: `overlay:${options.elementId}:button:${options.index}`,
    kind: 'button',
    skinId: options.skinId,
  })
}

function overlayTransform(context: SceneRendererHostContext, projected: Record<string, unknown>): SceneHostTransform {
  const safeArea = context.getStageLayout().safeArea
  const width = numericDimension(projected.width as number | string | undefined) ?? Math.min(960, safeArea.width)
  const height = numericDimension(projected.height as number | string | undefined) ?? 480
  return {
    x: numberValue(projected.x, safeArea.x + Math.max(0, (safeArea.width - width) / 2)),
    y: numberValue(projected.y, safeArea.y + 80),
    width,
    height,
    scaleX: numberValue(projected.scaleX, numberValue(projected.scale, undefined)),
    scaleY: numberValue(projected.scaleY, numberValue(projected.scale, undefined)),
    rotation: numberValue(projected.rotation, undefined),
    opacity: numberValue(projected.opacity, 1),
    zIndex: numberValue(projected.zIndex, 0),
  }
}

function readUiActions(projected: Record<string, unknown>): readonly unknown[] {
  if (Array.isArray(projected.actions))
    return projected.actions
  if (Array.isArray(projected.buttons))
    return projected.buttons
  return []
}

function uiActionLabel(action: unknown, index: number): string {
  if (typeof action === 'string')
    return action
  const label = stringValue(recordValue(action, 'label'))
    || stringValue(recordValue(action, 'text'))
    || stringValue(recordValue(action, 'title'))
  return label || `Action ${index + 1}`
}

function uiActionMetadata(elementId: string, action: unknown): Record<string, unknown> | undefined {
  if (typeof action === 'string') {
    return {
      uiAction: 'pluginEvent',
      eventType: action,
      eventPayload: { source: elementId },
      elementId,
    }
  }
  if (!isRecord(action))
    return undefined

  const actionName = stringValue(action.action)
    || stringValue(action.type)
    || stringValue(action.kind)
  const normalized = actionName.replace(/[_-]/g, '').toLowerCase()
  const targetElementId = stringValue(action.targetElementId)
    || stringValue(action.elementId)
    || stringValue(action.target)
    || elementId

  if (normalized === 'close' || normalized === 'uiclose') {
    return {
      uiAction: 'close',
      elementId: targetElementId,
    }
  }
  if (normalized === 'open' || normalized === 'uiopen') {
    return {
      uiAction: 'open',
      elementId: targetElementId,
      config: isRecord(action.config) ? action.config : undefined,
      closeCurrent: action.closeCurrent,
      currentElementId: elementId,
    }
  }
  if (normalized === 'update' || normalized === 'uiupdate') {
    return {
      uiAction: 'update',
      elementId: targetElementId,
      config: isRecord(action.config) ? action.config : {},
    }
  }
  if (normalized === 'save') {
    return {
      uiAction: 'save',
      slotId: stringValue(action.slotId) || undefined,
    }
  }
  if (normalized === 'load') {
    return {
      uiAction: 'load',
      slotId: stringValue(action.slotId) || undefined,
    }
  }
  if (normalized === 'flow' || normalized === 'flowcontrol') {
    return {
      uiAction: 'flow',
      flowAction: stringValue(action.flowAction) || stringValue(action.mode),
      source: stringValue(action.source, elementId),
    }
  }

  const eventType = stringValue(action.eventType)
    || stringValue(action.event)
    || (normalized === 'pluginevent' || normalized === 'event' ? stringValue(action.name) : '')
  if (eventType) {
    return {
      uiAction: 'pluginEvent',
      eventType,
      eventPayload: action.payload ?? { source: elementId },
      elementId,
    }
  }
  return undefined
}

function numericDimension(value: number | string | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function recordValue(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function arrayRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => isRecord(item))
    : []
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function titleFromField(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
}

function numberValue(value: unknown, fallback: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function motionTransform(motion: Readonly<Record<string, unknown>>) {
  const scale = numberValue(motion.scale, undefined)
  const transform: SceneHostTransform = {}
  assignNumber(transform, 'x', numberValue(motion.x, undefined))
  assignNumber(transform, 'y', numberValue(motion.y, undefined))
  assignNumber(transform, 'width', numericDimension(motion.width as number | string | undefined))
  assignNumber(transform, 'height', numericDimension(motion.height as number | string | undefined))
  assignNumber(transform, 'scaleX', numberValue(motion.scaleX, scale))
  assignNumber(transform, 'scaleY', numberValue(motion.scaleY, scale))
  assignNumber(transform, 'rotation', numberValue(motion.rotation, undefined))
  assignNumber(transform, 'opacity', numberValue(motion.opacity, undefined))
  assignNumber(transform, 'zIndex', numberValue(motion.zIndex, undefined))
  return transform
}

function assignNumber(
  transform: SceneHostTransform,
  key: keyof SceneHostTransform,
  value: number | undefined,
): void {
  if (value !== undefined) {
    transform[key] = value
  }
}

function syncAudioBuses(
  context: SceneRendererHostContext,
  audio: Record<string, unknown> | undefined,
  automationStarts: Map<string, { signature?: string, startedAt: number }> | undefined,
  now: number,
): void {
  const buses = audio?.buses
  if (!buses || typeof buses !== 'object' || Array.isArray(buses))
    return
  for (const [bus, value] of Object.entries(buses as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      continue
    const projection = value as Record<string, unknown>
    const automation = arrayRecords(projection.automation)
    const automationStartedAt = syncAudioAutomationStart(projection, `audioBus:${bus}`, automationStarts, now)
    const volume = audioBusVolume(projection, automation, automationStartedAt, now)
    context.host.audio.setBusVolume?.(bus, volume)
    if (Array.isArray(projection.eq)) {
      if (context.host.audio.setBusEq) {
        context.host.audio.setBusEq?.(bus, projectEqBands(arrayRecords(projection.eq), automation, now, automationStartedAt))
      }
    }
  }
}

function audioBusVolume(
  projection: Record<string, unknown>,
  automation: readonly Record<string, unknown>[],
  automationStartedAt: number,
  now: number,
): number {
  const automatedGainDb = projectGainAutomation(automation, now, automationStartedAt)
  return automatedGainDb === undefined ? audioVolume(projection) : 10 ** (automatedGainDb / 20)
}

function syncAudioAutomationStart(
  projection: Record<string, unknown>,
  key: string,
  automationStarts: Map<string, { signature?: string, startedAt: number }> | undefined,
  now: number,
): number {
  const automation = arrayRecords(projection.automation)
  const signature = automation.length > 0 ? JSON.stringify(automation) : undefined
  const current = automationStarts?.get(key)
  if (automationStarts && current?.signature !== signature) {
    automationStarts.set(key, { signature, startedAt: now })
  }
  return automationStarts?.get(key)?.startedAt ?? now
}

function collectAudioTracks(audio: Record<string, unknown> | undefined): Array<Record<string, unknown>> {
  if (!audio)
    return []
  const tracks: Array<Record<string, unknown>> = []
  if (Array.isArray(audio.bgmOutgoing)) {
    for (const item of audio.bgmOutgoing) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        tracks.push({ kind: 'bgm', ...item as Record<string, unknown> })
      }
    }
  }
  if (audio.bgm && typeof audio.bgm === 'object' && !Array.isArray(audio.bgm)) {
    tracks.push({ kind: 'bgm', ...audio.bgm as Record<string, unknown> })
  }
  for (const [kind, value] of [
    ['voice', audio.voices],
    ['sfx', audio.sfx],
    ['ambient', audio.ambients],
  ] as const) {
    if (!Array.isArray(value))
      continue
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        tracks.push({ kind, ...item as Record<string, unknown> })
      }
    }
  }
  return tracks
}

function audioTrackPackageIds(track: Record<string, unknown>): readonly string[] | undefined {
  const contentPackageId = stringValue(track.contentPackageId)
  return runtimePackageCandidatesFromMetadata({
    ...(isRecord(track.metadata) ? track.metadata : {}),
    ...(contentPackageId ? { contentPackageId } : {}),
  })
}

function audioVolume(track: Record<string, unknown>): number {
  const direct = numberValue(track.volume, undefined)
  if (direct !== undefined)
    return direct
  const gain = numberValue(track.gain, undefined)
  if (gain !== undefined)
    return gain
  const gainDb = numberValue(track.gainDb, undefined)
  if (gainDb !== undefined)
    return 10 ** (gainDb / 20)
  return 1
}

function projectGainAutomation(
  automation: readonly Record<string, unknown>[],
  now: number,
  startedAt: number,
): number | undefined {
  return projectAutomationProperty(automation, 'gainDb', now, startedAt)
}

function projectEqBands(
  eq: readonly Record<string, unknown>[],
  automation: readonly Record<string, unknown>[],
  now: number,
  startedAt: number,
): readonly Record<string, unknown>[] {
  return eq.map((band, index) => {
    const next = { ...band }
    for (const property of ['gainDb', 'frequency', 'q', 'detune']) {
      const value = projectAutomationProperty(automation, `eq[${index}].${property}`, now, startedAt)
      if (value !== undefined)
        next[property] = value
    }
    return next
  })
}

function projectAutomationProperty(
  automation: readonly Record<string, unknown>[],
  propertyPath: string,
  now: number,
  startedAt: number,
): number | undefined {
  const item = automation.find(entry => entry.propertyPath === propertyPath)
  if (!item || !isRecord(item.curve))
    return undefined
  const pointsValue = item.curve.points
  if (!Array.isArray(pointsValue))
    return undefined
  const points = pointsValue
    .map(point => readAutomationPoint(point))
    .filter((point): point is { at: number, value: number } => Boolean(point))
    .sort((left, right) => left.at - right.at)
  if (points.length === 0)
    return undefined
  const duration = numberValue(item.curve.duration, undefined) ?? points[points.length - 1]!.at
  const loop = item.curve.loop === true
  let elapsed = Math.max(0, now - startedAt)
  if (loop && duration > 0) {
    elapsed %= duration
  }
  if (elapsed <= points[0]!.at)
    return points[0]!.value
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!
    const next = points[index]!
    if (elapsed <= next.at) {
      const progress = next.at === previous.at ? 1 : (elapsed - previous.at) / (next.at - previous.at)
      return previous.value + (next.value - previous.value) * Math.min(1, Math.max(0, progress))
    }
  }
  return points[points.length - 1]!.value
}

function readAutomationPoint(value: unknown): { at: number, value: number } | undefined {
  if (!isRecord(value))
    return undefined
  const at = numberValue(value.at, undefined)
  const pointValue = numberValue(value.value, undefined)
  return at === undefined || pointValue === undefined ? undefined : { at, value: pointValue }
}

function audioTrackEndedPayload(
  track: Record<string, unknown>,
  kind: string,
  id: string,
  assetKey: string,
) {
  const payload: {
    channel: 'bgm' | 'voice' | 'sfx' | 'ambient'
    id: string
    assetKey: string
    chapterId?: string
    lineId?: string
    metadata?: Readonly<Record<string, unknown>>
  } = {
    channel: isAudioChannel(kind) ? kind : 'sfx',
    id,
    assetKey,
  }
  const chapterId = stringValue(track.chapterId)
  const lineId = stringValue(track.lineId)
  if (chapterId)
    payload.chapterId = chapterId
  if (lineId)
    payload.lineId = lineId
  if (isRecord(track.metadata))
    payload.metadata = track.metadata
  return payload
}

function isAudioChannel(kind: string): kind is 'bgm' | 'voice' | 'sfx' | 'ambient' {
  return kind === 'bgm' || kind === 'voice' || kind === 'sfx' || kind === 'ambient'
}
