import type { Pipeline } from '@quajs/pipeline'
import type { AnimationTimingFunction, QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import type { QuaWebRendererController } from '../controller'
import type { QuaWebDomLayerContext, QuaWebDomRendererPlugin } from './core'
import { runtimePackageCandidatesFromMetadata } from '../assets'
import { characterProjectionVars, projectCharacters, resolveCharacterPositionAnchor } from '../projection'
import { characterLightingSvg, createCharacterLightingId, createCharacterLightingSvgElement } from './character-lighting'
import { defineWebRendererPlugin } from './core'
import { applyStyleVars, assignData } from './shared'
import { updateSpriteLayerAnimations } from './sprite'

export { characterLightingSvg, createCharacterLightingId, createCharacterLightingSvgElement } from './character-lighting'
export type { CharacterLightingSvgNode } from './character-lighting'

export interface WebCharacterVisualRenderContext {
  controller: QuaWebRendererController
  document: Document
  view: Readonly<QuaViewProjection>
  previousElement?: Element | null
}

export interface WebCharacterVisualRenderer {
  id: string
  canRender: (character: Readonly<ViewCharacterProjection>, view: Readonly<QuaViewProjection>) => boolean
  render: (context: WebCharacterVisualRenderContext, character: Readonly<ViewCharacterProjection>) => HTMLElement | null | undefined
  dispose?: (element: Node) => void
}

const visualRenderersByPipeline = new WeakMap<Pipeline, WebCharacterVisualRenderer[]>()
const visualRendererByNode = new WeakMap<Node, WebCharacterVisualRenderer>()
const visualRendererListenersByPipeline = new WeakMap<Pipeline, Set<() => void>>()

function notifyWebCharacterVisualRendererListeners(pipeline: Pipeline): void {
  const listeners = visualRendererListenersByPipeline.get(pipeline)
  if (!listeners) {
    return
  }
  for (const listener of [...listeners]) {
    listener()
  }
}

export function subscribeWebCharacterVisualRenderers(
  pipeline: Pipeline,
  listener: () => void,
): () => void {
  const listeners = visualRendererListenersByPipeline.get(pipeline) || new Set<() => void>()
  listeners.add(listener)
  visualRendererListenersByPipeline.set(pipeline, listeners)
  return () => {
    const current = visualRendererListenersByPipeline.get(pipeline)
    if (!current) {
      return
    }
    current.delete(listener)
    if (current.size === 0) {
      visualRendererListenersByPipeline.delete(pipeline)
    }
  }
}

export function registerWebCharacterVisualRenderer(
  pipeline: Pipeline,
  renderer: WebCharacterVisualRenderer,
): () => void {
  const existing = visualRenderersByPipeline.get(pipeline) || []
  const filtered = existing.filter(entry => entry.id !== renderer.id)
  filtered.push(renderer)
  visualRenderersByPipeline.set(pipeline, filtered)
  notifyWebCharacterVisualRendererListeners(pipeline)
  return () => {
    const current = visualRenderersByPipeline.get(pipeline)
    if (!current) {
      return
    }
    const remaining = current.filter(entry => entry !== renderer)
    if (remaining.length > 0) {
      visualRenderersByPipeline.set(pipeline, remaining)
    }
    else {
      visualRenderersByPipeline.delete(pipeline)
    }
    notifyWebCharacterVisualRendererListeners(pipeline)
  }
}

export function resolveWebCharacterVisualRenderer(
  pipeline: Pipeline,
  character: Readonly<ViewCharacterProjection>,
  view: Readonly<QuaViewProjection>,
): WebCharacterVisualRenderer | undefined {
  const renderers = visualRenderersByPipeline.get(pipeline)
  if (!renderers || renderers.length === 0) {
    return undefined
  }
  return renderers.find(renderer => renderer.canRender(character, view))
}

export function hasWebCharacterVisualRenderer(
  pipeline: Pipeline,
  character: Readonly<ViewCharacterProjection>,
  view: Readonly<QuaViewProjection>,
): boolean {
  return Boolean(resolveWebCharacterVisualRenderer(pipeline, character, view))
}

export function renderWebCharacterVisual(
  context: WebCharacterVisualRenderContext,
  character: Readonly<ViewCharacterProjection>,
): HTMLElement | null | undefined {
  const renderer = resolveWebCharacterVisualRenderer(context.controller.getPipeline(), character, context.view)
  if (!renderer) {
    return undefined
  }
  const element = renderer.render(context, character)
  if (!element) {
    return undefined
  }
  element.setAttribute('data-qua-character-visual', renderer.id)
  visualRendererByNode.set(element, renderer)
  return element
}

export function disposeWebCharacterVisualsInSubtree(pipeline: Pipeline, root: Node): void {
  const visited = new Set<Node>()
  const visit = (node: Node) => {
    if (visited.has(node)) {
      return
    }
    visited.add(node)
    const renderer = visualRendererByNode.get(node)
    if (renderer) {
      visualRendererByNode.delete(node)
      renderer.dispose?.(node)
    }
    else if (node instanceof Element) {
      const id = node.getAttribute('data-qua-character-visual')
      if (id) {
        const match = visualRenderersByPipeline.get(pipeline)?.find(item => item.id === id)
        match?.dispose?.(node)
      }
    }
    for (const child of Array.from(node.childNodes)) {
      visit(child)
    }
  }
  visit(root)
}

export interface CharacterTransitionOptions {
  enabled?: boolean
  enterDurationMs?: number
  exitDurationMs?: number
  moveDurationMs?: number
  enterEasing?: AnimationTimingFunction
  exitEasing?: AnimationTimingFunction
  moveEasing?: AnimationTimingFunction
}

export type CharacterTransitionConfig = boolean | CharacterTransitionOptions

export interface ResolvedCharacterTransitionOptions {
  enabled: boolean
  enterDurationMs: number
  exitDurationMs: number
  moveDurationMs: number
  enterEasing: AnimationTimingFunction
  exitEasing: AnimationTimingFunction
  moveEasing: AnimationTimingFunction
}

export type CharacterPresencePhase = 'enter' | 'idle' | 'exit'

export interface CharacterWebRendererPluginOptions {
  renderSprite?: (context: QuaWebDomLayerContext, character: Readonly<ViewCharacterProjection>) => Node | null | undefined
  transitions?: CharacterTransitionConfig
}

interface RenderedCharacterPresence {
  character: ViewCharacterProjection
  phase: CharacterPresencePhase
  removeTimer?: ReturnType<typeof setTimeout>
}

interface CharacterRendererState {
  rendered: Map<string, RenderedCharacterPresence>
  pipeline?: Pipeline
}

export function createCharacterWebRendererPlugin(options: CharacterWebRendererPluginOptions = {}): QuaWebDomRendererPlugin {
  const state: CharacterRendererState = {
    rendered: new Map(),
  }
  return defineWebRendererPlugin({
    name: '@quajs/renderer-web/character',
    setup(context) {
      context.addDisposer(() => clearRenderedCharacterTimers(state))
    },
    layers: [{
      id: 'characters',
      order: 30,
      plane: 'subject',
      render: (context, previous) => renderCharacterLayer(context, options, state, previous),
      dispose: (node) => {
        if (state.pipeline) {
          disposeWebCharacterVisualsInSubtree(state.pipeline, node)
        }
      },
      update: updateCharacterLayer,
    }],
  })
}

export const characterWebRendererPlugin = createCharacterWebRendererPlugin()

function renderCharacterLayer(
  context: QuaWebDomLayerContext,
  options: CharacterWebRendererPluginOptions,
  state: CharacterRendererState,
  previous?: Node,
): Node {
  state.pipeline = context.controller.getPipeline()
  const previousCharacters = indexPreviousCharacterElements(previous)
  const transition = resolveCharacterTransitionOptions(options.transitions)
  const layer = context.document.createElement('div')
  layer.className = 'qua-character-layer'
  layer.setAttribute('data-character-transitions', transition.enabled ? 'enabled' : 'disabled')
  layer.style.setProperty('--qua-character-enter-duration', `${transition.enterDurationMs}ms`)
  layer.style.setProperty('--qua-character-exit-duration', `${transition.exitDurationMs}ms`)
  layer.style.setProperty('--qua-character-move-duration', `${transition.moveDurationMs}ms`)
  layer.style.setProperty('--qua-character-enter-easing', transition.enterEasing)
  layer.style.setProperty('--qua-character-exit-easing', transition.exitEasing)
  layer.style.setProperty('--qua-character-move-easing', transition.moveEasing)
  const characters = projectCharacters(context.view.characters, context.view.animations, Date.now())
  if (!transition.enabled) {
    clearRenderedCharacterTimers(state)
  }
  const rendered = transition.enabled
    ? resolveRenderedCharacters(context, state, characters, transition.exitDurationMs)
    : characters.map(character => ({ character, phase: 'idle' as const }))

  for (const item of rendered) {
    layer.append(renderCharacterRoot(context, options, item.character, item.phase, previousCharacters.get(item.character.id)))
  }
  return layer
}

function updateCharacterLayer(context: QuaWebDomLayerContext, node: Node): void {
  if (!(node instanceof HTMLElement)) {
    return
  }
  const characters = projectCharacters(context.view.characters, context.view.animations, Date.now())
  for (const character of characters) {
    const element = findCharacterElement(node, character.id)
    if (!element) {
      continue
    }
    element.className = ['qua-character', character.visible ? 'is-visible' : 'is-hidden'].join(' ')
    assignData(element, 'data-character-anchor', resolveCharacterPositionAnchor(character.position))
    assignData(element, 'data-character-x', character.position?.x)
    assignData(element, 'data-character-y', character.position?.y)
    assignData(element, 'data-character-scale', character.position?.scale)
    assignData(element, 'data-character-rotation', character.position?.rotation)
    assignData(element, 'data-character-layer', character.layer)
    applyStyleVars(element, characterProjectionVars(character))
    updateSpriteLayerAnimations(element, context.view.animations, Date.now())
  }
}

function renderCharacterRoot(
  context: QuaWebDomLayerContext,
  options: CharacterWebRendererPluginOptions,
  character: ViewCharacterProjection,
  phase: RenderedCharacterPresence['phase'],
  previousElement?: HTMLElement,
): HTMLElement {
  const root = context.document.createElement('div')
  root.className = ['qua-character', character.visible ? 'is-visible' : 'is-hidden'].join(' ')
  root.setAttribute('data-character-id', character.id)
  root.setAttribute('data-character-presence', phase)
  root.setAttribute('data-character-visible', character.visible ? 'true' : 'false')
  assignData(root, 'data-character-anchor', resolveCharacterPositionAnchor(character.position))
  assignData(root, 'data-character-x', character.position?.x)
  assignData(root, 'data-character-y', character.position?.y)
  assignData(root, 'data-character-scale', character.position?.scale)
  assignData(root, 'data-character-rotation', character.position?.rotation)
  assignData(root, 'data-character-layer', character.layer)
  root.setAttribute('aria-hidden', 'true')
  applyStyleVars(root, characterProjectionVars(character))

  const customVisual = renderWebCharacterVisual({
    controller: context.controller,
    document: context.document,
    view: context.view,
    previousElement,
  }, character)
  const hasVisualContent = Boolean(customVisual) || Boolean(character.sprite)

  if (hasVisualContent && character.visible) {
    const id = createCharacterLightingId()
    const lighting = characterLightingSvg(id, context.view.background?.characterLighting)
    if (lighting) {
      root.append(createCharacterLightingSvgElement(context.document, lighting))
      root.style.filter = `url(#${id})`
      root.setAttribute('data-character-lighting', 'graded')
    }
  }

  if (customVisual) {
    assignData(root, 'data-character-visual', customVisual.getAttribute('data-qua-character-visual'))
    root.append(customVisual)
  }
  else if (character.sprite) {
    const sprite = options.renderSprite?.(context, character)
    if (sprite) {
      root.append(sprite)
    }
    else {
      const image = context.document.createElement('img')
      image.className = 'qua-character-sprite'
      image.alt = character.name
      context.bindAssetUrl(image, 'characters', character.sprite, 'src', runtimePackageCandidatesFromMetadata(character.metadata))
      root.append(image)
    }
  }

  return root
}

function indexPreviousCharacterElements(previous?: Node): Map<string, HTMLElement> {
  const result = new Map<string, HTMLElement>()
  if (!(previous instanceof Element)) {
    return result
  }
  for (const element of previous.querySelectorAll('[data-character-id]')) {
    if (element instanceof HTMLElement && element.dataset.characterId) {
      result.set(element.dataset.characterId, element)
    }
  }
  return result
}

function resolveRenderedCharacters(
  context: QuaWebDomLayerContext,
  state: CharacterRendererState,
  characters: readonly ViewCharacterProjection[],
  exitDurationMs: number,
): RenderedCharacterPresence[] {
  const visibleCharacters = characters.filter(character => character.visible !== false)
  const nextIds = new Set(visibleCharacters.map(character => character.id))

  for (const character of visibleCharacters) {
    const existing = state.rendered.get(character.id)
    if (existing?.removeTimer) {
      clearTimeout(existing.removeTimer)
    }
    const phase = !existing || existing.phase === 'exit' || (!existing.character.visible && character.visible)
      ? 'enter'
      : 'idle'
    state.rendered.set(character.id, {
      character,
      phase,
    })
  }

  for (const item of [...state.rendered.values()]) {
    if (nextIds.has(item.character.id) || item.phase === 'exit') {
      continue
    }
    item.phase = 'exit'
    item.removeTimer = setTimeout(() => {
      const current = state.rendered.get(item.character.id)
      if (current === item) {
        state.rendered.delete(item.character.id)
        context.renderer.render()
      }
    }, exitDurationMs)
  }

  return [...state.rendered.values()]
}

export function resolveCharacterTransitionOptions(options: CharacterTransitionConfig | undefined): ResolvedCharacterTransitionOptions {
  if (options === false) {
    return {
      enabled: false,
      enterDurationMs: 0,
      exitDurationMs: 0,
      moveDurationMs: 0,
      enterEasing: 'linear',
      exitEasing: 'linear',
      moveEasing: 'linear',
    }
  }
  const config = typeof options === 'object' && options !== null ? options : undefined
  return {
    enabled: config?.enabled !== false,
    enterDurationMs: positiveDuration(config?.enterDurationMs, 220),
    exitDurationMs: positiveDuration(config?.exitDurationMs, 180),
    moveDurationMs: positiveDuration(config?.moveDurationMs, 220),
    enterEasing: normalizeEasing(config?.enterEasing, 'ease'),
    exitEasing: normalizeEasing(config?.exitEasing, 'ease'),
    moveEasing: normalizeEasing(config?.moveEasing, 'ease'),
  }
}

function positiveDuration(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback
}

function normalizeEasing(value: unknown, fallback: AnimationTimingFunction): AnimationTimingFunction {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function clearRenderedCharacterTimers(state: CharacterRendererState): void {
  for (const item of state.rendered.values()) {
    if (item.removeTimer) {
      clearTimeout(item.removeTimer)
      item.removeTimer = undefined
    }
  }
  state.rendered.clear()
}

function findCharacterElement(root: HTMLElement, characterId: string): HTMLElement | undefined {
  for (const element of root.querySelectorAll('[data-character-id]')) {
    if (element instanceof HTMLElement && element.dataset.characterId === characterId) {
      return element
    }
  }
  return undefined
}
