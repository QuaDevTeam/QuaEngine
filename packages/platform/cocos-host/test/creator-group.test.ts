import { describe, expect, it, vi } from 'vitest'
import { creatorBlurPasses } from '../src/creator-group'
import { createCocosCreatorRuntimeHost } from '../src/creator-runtime'
import { createCreatorVideoBridge } from '../src/creator-video'

function fixture() {
  const listeners = new Map<string, Set<() => void>>()
  const live = new Set<unknown>()
  const cameras = new Set<any>()
  const vector = (x = 0, y = 0, z = 0) => ({ x, y, z })
  class Resource {
    constructor() { live.add(this) }
    destroy() { live.delete(this) }
  }
  class Node {
    active = true
    layer = 1
    parent: Node | undefined
    children: Node[] = []
    components = new Map<any, any>()
    position = vector()
    rotation = 0
    angle = 0
    scale = vector(1, 1, 1)
    worldScale = vector(1, 1, 1)
    constructor(public name = '') { live.add(this) }
    addChild(child: Node) {
      child.removeFromParent()
      child.parent = this
      this.children.push(child)
    }

    removeFromParent() { this.parent?.removeChild(this) }
    removeChild(child: Node) {
      this.children = this.children.filter(value => value !== child)
      if (child.parent === this)
        child.parent = undefined
    }

    removeAllChildren() { for (const child of this.children) child.removeFromParent() }
    setSiblingIndex(index: number) {
      const { children } = this.parent!
      children.splice(children.indexOf(this), 1)
      children.splice(index, 0, this)
    }

    setPosition(x: any, y = 0, z = 0) { this.position = typeof x === 'object' ? x : vector(x, y, z) }
    getPosition() { return this.position }
    setRotation(value: number) { this.rotation = value }
    setScale(x: any, y = 1, z = 1) { this.scale = typeof x === 'object' ? x : vector(x, y, z) }
    getScale() { return this.scale }
    getComponent(type: any) { return this.components.get(type) }
    addComponent(Type: any) {
      const value = new Type()
      value.node = this
      this.components.set(Type, value)
      if (Type === Camera)
        cameras.add(value)
      return value
    }

    destroy() {
      this.removeFromParent()
      live.delete(this)
      cameras.delete(this.components.get(Camera))
      for (const child of [...this.children]) child.destroy()
    }
  }
  class UITransform {
    width = 0
    height = 0
    anchorX = 0.5
    anchorY = 0.5
    setContentSize(width: number, height: number) { Object.assign(this, { width, height }) }
    setAnchorPoint(anchorX: number, anchorY: number) { Object.assign(this, { anchorX, anchorY }) }
  }
  class Camera { static ProjectionType = { ORTHO: 0 }; static ClearFlag = { SOLID_COLOR: 7 } }
  class Canvas { cameraComponent: unknown }
  class Sprite { static SizeMode = { CUSTOM: 0 }; static Type = { SIMPLE: 0 }; destroy() {} }
  class UIOpacity { opacity = 255 }
  class Graphics {
    fills: number[] = []
    fillColor: any
    clear() { this.fills = [] }
    rect() {}
    fill() { this.fills.push(this.fillColor.a) }
  }
  class Material extends Resource {
    values = new Map<string, any>()
    initialize() {}
    setProperty(name: string, value: unknown) { this.values.set(name, value) }
  }
  class RenderTexture extends Resource {
    width = 0
    height = 0
    reset(size: { width: number, height: number }) { Object.assign(this, size) }
    setFilters() {}
  }
  class SpriteFrame extends Resource { texture: any }
  class Color { constructor(public r = 0, public g = 0, public b = 0, public a = 255) {} }
  class Vec4 { constructor(public x: number, public y: number, public z: number, public w: number) {} }
  const scene = new Node('scene')
  const rootNode = new Node('root')
  scene.addChild(rootNode)
  rootNode.addComponent(Canvas).cameraComponent = { orthoHeight: 540 }
  const director = {
    getScene: () => scene,
    on: (event: string, listener: () => void) => listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
    off: (event: string, listener: () => void) => listeners.get(event)?.delete(listener),
  }
  const cc = {
    Node,
    UITransform,
    Camera,
    Canvas,
    Sprite,
    UIOpacity,
    Graphics,
    Material,
    RenderTexture,
    SpriteFrame,
    Color,
    Vec4,
    RenderRoot2D: class {},
    Texture2D: Object.assign(class extends Resource {}, { Filter: { LINEAR: 1 } }),
    gfx: { BlendFactor: {} },
    Director: { EVENT_BEFORE_DRAW: 'draw' },
    director,
    screen: { windowSize: { width: 1920, height: 1080 } },
    view: { getFrameSize: () => ({ width: 1920, height: 1080 }) },
    sys: { localStorage: {} },
  }
  const host = createCocosCreatorRuntimeHost({ cc, rootNode, projectionEffect: {}, namespace: 'group' })
  const node = (name: string, transform: object, parent = host.nodes.getRootNode()) => {
    const created = host.nodes.createNode('node', { name, parent })
    host.nodes.setNodeTransform(created, transform)
    host.nodes.setNodeBoxStyle!(created, { backgroundColor: '#ffffff' })
    return created
  }
  const alpha = (value: any) => value.native.children.find((child: Node) => child.name === 'qua-box').getComponent(Graphics).fills[0]
  return { host, cc, node, alpha, live, cameras, rootNode, scene, draw: () => listeners.get('draw')?.forEach(listener => listener()), listening: () => listeners.get('draw')?.size ?? 0 }
}

describe('creator node blur', () => {
  it('halves a wide blur first and keeps its width', () => {
    expect(creatorBlurPasses(400, 200, 12, 6)).toEqual([
      { width: 200, height: 100, stepX: 0, stepY: 0, sigma: 0 },
      { width: 200, height: 100, stepX: 1, stepY: 0, sigma: 6 },
      { width: 200, height: 100, stepX: 0, stepY: 1, sigma: 3 },
    ])
  })

  it('draws a node with its children off screen and shows the picture among its siblings', () => {
    const { host, node, cameras, live, rootNode, scene, draw, listening } = fixture()
    const before = node('before', { width: 10, height: 10, zIndex: 0 })
    const blurred = node('blurred', { x: 100, y: 50, width: 80, height: 40, zIndex: 1 })
    const child = node('child', { x: 70, y: 10, width: 50, height: 20 }, blurred)
    const after = node('after', { width: 10, height: 10, zIndex: 2 })
    const resting = live.size
    const natives = (values: any[]) => values.map(value => value.native)
    expect(rootNode.children).toEqual(natives([before, blurred, after]))

    host.nodes.setNodeTransform(blurred, { blur: 2 })
    draw()
    const view = rootNode.children[1]
    expect(rootNode.children.map(value => value.name)).toEqual(['before', 'blurred:blurred', 'after'])
    expect((blurred.native as any).parent.name).toBe('qua-group')
    // 120 × 40 of content and 7 on every side, in whole steps of 32.
    expect(view.getComponent([...view.components.keys()][0])).toMatchObject({ width: 160, height: 64, anchorX: 7 / 160 })
    const order = () => [...cameras].sort((a, b) => a.priority - b.priority)
    expect(order().map(camera => [camera.targetTexture.width, camera.targetTexture.height])).toEqual([[160, 64], [160, 64], [160, 64]])
    // A pass never draws a picture of its own target.
    expect(order()[1].visibility & order()[2].visibility).toBe(0)

    const textures = order().map(camera => camera.targetTexture)
    host.nodes.setNodeTransform(blurred, { blur: 2.2, rotation: 30 })
    draw()
    expect(order().map(camera => camera.targetTexture)).toEqual(textures)

    host.nodes.setNodeTransform(child, { blur: 1 })
    draw()
    // The inner group is finished before the outer one starts.
    expect(order().slice(0, 3).every(camera => !textures.includes(camera.targetTexture))).toBe(true)

    host.nodes.setNodeVisible(blurred, false)
    draw()
    expect(view.active).toBe(false)
    host.nodes.setNodeTransform(child, { blur: 0 })
    host.nodes.setNodeTransform(blurred, { blur: 0 })
    expect(rootNode.children).toEqual(natives([before, blurred, after]))
    expect([live.size, cameras.size, listening(), scene.children.length]).toEqual([resting, 0, 0, 1])

    host.nodes.setNodeTransform(blurred, { blur: 3 })
    host.nodes.destroyNode(blurred)
    expect([rootNode.children.length, cameras.size, listening(), scene.children.length]).toEqual([2, 0, 0, 1])
  })

  it('fades boxes with the nodes around them, once', () => {
    const { host, node, alpha } = fixture()
    const outer = node('outer', { width: 100, height: 100, opacity: 0.5 })
    const inner = node('inner', { width: 50, height: 50, opacity: 0.5 }, outer)
    const leaf = node('leaf', { width: 20, height: 20 }, inner)
    expect([outer, inner, leaf].map(alpha)).toEqual([128, 64, 64])
    host.nodes.setNodeTransform(outer, { opacity: 1 })
    expect([outer, inner, leaf].map(alpha)).toEqual([255, 128, 128])
    // The picture of a group already fades with what is around the group.
    host.nodes.setNodeTransform(outer, { opacity: 0.5 })
    host.nodes.setNodeTransform(inner, { blur: 2 })
    expect([outer, inner, leaf].map(alpha)).toEqual([128, 128, 128])
    host.nodes.setNodeTransform(inner, { blur: 0 })
    expect([outer, inner, leaf].map(alpha)).toEqual([128, 64, 64])
  })
})

describe('creator color filters', () => {
  const invert = [[-1, 0, 0, 1], [0, -1, 0, 1], [0, 0, -1, 1]] as const

  it('passes every matrix to the projection effect in order', () => {
    const { host, cc, node } = fixture()
    const image = node('image', { width: 10, height: 10 })
    host.nodes.setNodeSprite(image, { id: 'image', kind: 'spriteFrame', native: new cc.SpriteFrame() }, { filter: { color: [invert, [[2, 0, 0, 0], [0, 2, 0, 0], [0, 0, 2, 0]]] } })
    const { values } = (image.native as any).children.find((child: any) => child.name === 'qua-sprite').getComponent(cc.Sprite).customMaterial
    expect(values.get('colorInfo').x).toBe(2)
    expect(values.get('colorRows')).toHaveLength(24)
    expect([0, 3, 6].map(row => values.get('colorRows')[row])).toEqual([{ x: -1, y: 0, z: 0, w: 1 }, { x: 2, y: 0, z: 0, w: 0 }, { x: 0, y: 0, z: 0, w: 0 }])
  })

  it('filters decoded video and replaces the material only when the filter changes', () => {
    const { cc } = fixture()
    const decoder = { create: () => 1, project: vi.fn(), frame: vi.fn(), dispose: vi.fn() }
    const materials: { destroy: ReturnType<typeof vi.fn> }[] = []
    const material = vi.fn(() => {
      materials.push({ destroy: vi.fn() })
      return materials.at(-1)
    })
    const bridge = createCreatorVideoBridge(cc, decoder, material)!
    const native = new cc.Node('video') as any
    const resource = { id: 'movie', kind: 'video' as const, native: { nativeUrl: '/movie.mp4' } }
    bridge.project(native, resource, {})
    expect(material).not.toHaveBeenCalled()
    bridge.project(native, resource, { filter: { color: [invert] } })
    bridge.project(native, resource, { filter: { color: [invert] } })
    expect(material).toHaveBeenCalledOnce()
    expect(native.getComponent(cc.Sprite).customMaterial).toBe(materials[0])
    bridge.project(native, resource, {})
    expect(materials[0].destroy).toHaveBeenCalledOnce()
    bridge.dispose(native)
    expect(materials[1].destroy).toHaveBeenCalledOnce()
  })
})

describe('creator web video', () => {
  class Element {
    style: Record<string, string> = {}
    attributes: Record<string, string> = {}
    children: Element[] = []
    parentNode: Element | null = null
    id = ''
    ownerDocument: { createElementNS: () => Element } = { createElementNS: () => new Element() }
    get childElementCount() { return this.children.length }
    get firstElementChild() { return this.children[0] }
    get lastElementChild() { return this.children.at(-1) }
    setAttribute(name: string, value: string) { this.attributes[name] = value }
    appendChild(child: Element) {
      child.parentNode = this
      this.children.push(child)
      return child
    }

    remove() {
      this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1)
      this.parentNode = null
    }
  }

  it('filters, fades and blurs the element that Creator draws outside the canvas', () => {
    const { cc, rootNode } = fixture()
    const container = new Element()
    class VideoPlayer {
      static ResourceType = { LOCAL: 1 }
      static EventType = { READY_TO_PLAY: 'ready' }
      nativeVideo = container.appendChild(new Element())
      play() {}
      stop() {}
      destroy() { this.nativeVideo.remove() }
    }
    Object.assign(cc, { VideoPlayer })
    Object.assign(cc.Node.prototype, { on() {}, off() {} })
    // The host reads the players that Creator has when it starts.
    const video = createCocosCreatorRuntimeHost({ cc, rootNode, projectionEffect: {}, namespace: 'video' } as any)
    const outer = video.nodes.createNode('node', { name: 'outer', parent: video.nodes.getRootNode() })
    const movie = video.nodes.createNode('node', { name: 'movie', parent: outer })
    video.nodes.setNodeTransform(outer, { width: 100, height: 100, opacity: 0.5, blur: 3 })
    // Without a video, the group is drawn off screen.
    expect((outer.native as any).parent.name).toBe('qua-group')
    const resource = { id: 'movie', kind: 'video' as const, native: {} }
    const rows = [[-1, 0, 0, 1], [0, -1, 0, 1], [0, 0, -1, 1]] as const
    video.nodes.setNodeSprite(movie, resource, { mode: 'video', filter: { color: [rows, rows] } })
    const element = container.children[0]
    expect((outer.native as any).parent).toBe(rootNode)
    expect(element.style.opacity).toBe('0.5')
    expect(element.style.filter).toMatch(/^url\(#qua-video-filter-\d+\) blur\(3px\)$/)
    const filter = container.children[1].children[0]
    expect(filter.children.map(step => step.attributes.values)).toEqual(Array.from({ length: 2 }).fill('-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0'))

    video.nodes.setNodeTransform(movie, { opacity: 0.5, blur: 4 })
    video.nodes.setNodeSprite(movie, resource, { mode: 'video', filter: { color: [rows] } })
    expect(element.style.opacity).toBe('0.25')
    expect(element.style.filter).toMatch(/ blur\(5px\)$/)
    expect(filter.children).toHaveLength(1)
    video.nodes.setNodeTransform(movie, { blur: 0 })
    video.nodes.setNodeTransform(outer, { opacity: 1, blur: 0 })
    video.nodes.setNodeSprite(movie, resource, { mode: 'video' })
    expect(element.style).toMatchObject({ opacity: '0.5', filter: '' })

    video.nodes.destroyNode(movie)
    expect(container.children).toEqual([])
    video.nodes.setNodeTransform(outer, { blur: 3 })
    expect((outer.native as any).parent.name).toBe('qua-group')
  })
})
