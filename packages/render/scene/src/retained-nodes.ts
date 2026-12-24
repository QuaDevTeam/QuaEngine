import type { SceneHostNode, SceneHostTransform } from '@quajs/scene-host'
import type { SceneRendererHostContext } from './types'

/** A node that stays on screen between renders. */
export interface RetainedNode {
  readonly node: SceneHostNode
  transform?: SceneHostTransform
}

const TRANSFORM_DEFAULTS = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, zIndex: 0 } as const satisfies SceneHostTransform

const childOrders = new WeakMap<SceneHostNode, readonly SceneHostNode[]>()

/**
 * Hosts keep every transform value they are not given, so a retained node gets the
 * default for each value the new projection no longer sets.
 */
export function updateNodeTransform(context: SceneRendererHostContext, target: RetainedNode, transform: SceneHostTransform): void {
  const next = { ...transform }
  for (const key of Object.keys(TRANSFORM_DEFAULTS) as Array<keyof typeof TRANSFORM_DEFAULTS>) {
    if (next[key] === undefined && target.transform?.[key] !== undefined)
      next[key] = TRANSFORM_DEFAULTS[key]
  }
  target.transform = next
  context.host.nodes.setNodeTransform(target.node, next)
}

/** What a layer shows, and the nodes that can move without being created again. */
interface PlacedLayer {
  /** Everything the layer was made from, except where things are. */
  content: string
  nodes: RetainedNode[]
}

export interface LayerPlacement {
  content: string
  /** Transforms of `PlacedLayer.nodes`, in the same order. The first one belongs to the layer itself. */
  transforms: readonly SceneHostTransform[]
}

const placedLayers = new WeakMap<SceneHostNode, PlacedLayer>()
const MOTION_FIELDS = new Set(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation', 'opacity', 'zIndex'])

export function omitMotion(projection: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(projection).filter(([field]) => !MOTION_FIELDS.has(field)))
}

/** Starts a new rendering of a layer. The returned function places its nodes, by index in `placement.transforms`. */
export function placeLayer(
  context: SceneRendererHostContext,
  layer: SceneHostNode,
  placement: LayerPlacement,
): (index: number, node: SceneHostNode) => void {
  const placed: PlacedLayer = { content: placement.content, nodes: [placedLayers.get(layer)?.nodes[0] ?? { node: layer }] }
  placedLayers.set(layer, placed)
  updateNodeTransform(context, placed.nodes[0]!, placement.transforms[0]!)
  return (index, node) => updateNodeTransform(context, placed.nodes[index] = { node }, placement.transforms[index]!)
}

/** Returns false when the layer shows something else than `placement` describes, so moving it is not enough. */
export function moveLayer(context: SceneRendererHostContext, layer: SceneHostNode, placement: LayerPlacement): boolean {
  const placed = placedLayers.get(layer)
  if (placed?.content !== placement.content)
    return false
  // A node is missing when creating it failed.
  placed.nodes.forEach((target, index) => {
    const transform = placement.transforms[index]!
    if (JSON.stringify({ ...target.transform, ...transform }) !== JSON.stringify(target.transform))
      updateNodeTransform(context, target, transform)
  })
  return true
}

export function addNode(context: SceneRendererHostContext, parent: SceneHostNode, kind: string, name?: string): SceneHostNode {
  const node = context.host.nodes.createNode(kind, { parent, name })
  childOrders.set(parent, [...(childOrders.get(parent) || []), node])
  return node
}

/** Children made with `addNode` draw in the order they were added. They are added again only when that order is wrong. */
export function arrangeNodes(context: SceneRendererHostContext, parent: SceneHostNode, nodes: Iterable<SceneHostNode>): void {
  const wanted = [...new Set(nodes)]
  const current = (childOrders.get(parent) || []).filter(node => wanted.includes(node))
  childOrders.set(parent, wanted)
  if (current.some((node, index) => node !== wanted[index])) {
    for (const node of wanted)
      context.host.nodes.appendChild(parent, node)
  }
}
