import { describe, expect, it, vi } from 'vitest'
import { createCocosCreatorHost } from '../src/creator'
import { createFakeCocosHost } from '../src/testing'

function createMockNode(name = 'node') {
  const node: any = {
    name,
    layer: 1,
    parent: undefined as any,
    children: [] as any[],
    destroyed: false,
    addChild(child: any) {
      child.parent = node
      if (!node.children.includes(child))
        node.children.push(child)
    },
    removeChild(child: any) {
      node.children = node.children.filter((item: any) => item !== child)
      if (child.parent === node)
        child.parent = undefined
    },
    removeFromParent() {
      node.parent?.removeChild(node)
    },
    destroy() {
      node.destroyed = true
      node.removeFromParent()
    },
    setPosition(x: number, y: number, z = 0) {
      node.x = x
      node.y = y
      node.z = z
    },
  }
  return node
}

describe('cocosCreatorHost embed and Spine support', () => {
  it('resolves registerEmbed by src -> nodeId -> type priority, remounts live, and preserves parent-owned cc.Nodes', async () => {
    const rootNode = createMockNode('root')
    const host = createCocosCreatorHost({ rootNode })
    const events: Array<{ event: string, payload?: Record<string, unknown> }> = []
    const factoryEvents: string[] = []
    const parentOwnedNode = createMockNode('existing-widget')
    const createdNodes: any[] = []

    host.registerEmbed('widget', () => {
      const child = createMockNode('type-factory')
      createdNodes.push(child)
      return child
    })
    host.registerEmbed('slot-a', parentOwnedNode)
    host.registerEmbed('slot:custom', (_parent, mountOptions) => {
      factoryEvents.push(`mount:${mountOptions.id}:${mountOptions.src}`)
      const child = createMockNode(`factory:${mountOptions.id}`)
      createdNodes.push(child)
      return {
        update: (next) => {
          factoryEvents.push(`update:${next.width}x${next.height}`)
          child.width = next.width
        },
        dispose: () => {
          factoryEvents.push(`dispose:${mountOptions.id}`)
          child.destroy()
        },
      }
    })

    const slot = host.nodes.createNode('embed-slot', { parent: host.nodes.getRootNode() })
    const handle = await host.embed!.mountEmbed(slot, {
      id: 'embed-1',
      nodeId: 'slot-a',
      type: 'widget',
      src: 'slot:custom',
      width: 320,
      height: 180,
    })
    handle.onEvent?.((event, payload) => events.push({ event, payload }))

    expect(factoryEvents).toEqual(['mount:embed-1:slot:custom'])
    expect(createdNodes[0]?.destroyed).toBe(false)

    host.emitEmbedEvent('embed-1', 'ready', { source: 'custom' })
    expect(events).toEqual([{ event: 'ready', payload: { source: 'custom' } }])

    await handle.update?.({
      id: 'embed-1',
      nodeId: 'slot-a',
      type: 'widget',
      src: 'slot:custom',
      width: 480,
      height: 240,
    })
    expect(factoryEvents).toContain('update:480x240')

    // Removing the higher-priority src target falls back live to nodeId ("slot-a").
    host.unregisterEmbed('slot:custom')
    await vi.waitFor(() => {
      expect(factoryEvents).toContain('dispose:embed-1')
      expect(parentOwnedNode.parent).toBe((slot as any).native)
    })
    expect(parentOwnedNode.destroyed).toBe(false)

    // Destroying the parent slot detaches the non-owned cc.Node without destroying it.
    host.nodes.destroyNode(slot)
    expect(parentOwnedNode.parent).toBeUndefined()
    expect(parentOwnedNode.destroyed).toBe(false)
  })

  it('activates default cc.sp.Skeleton bridge when available and handles fake embed mounts', async () => {
    const rootNode = createMockNode('root')
    const skeletonDataInstances: any[] = []
    class MockSkeletonData {
      atlasText = ''
      textureNames: string[] = []
      textures: any[] = []
      skeletonJson: unknown
      constructor() {
        skeletonDataInstances.push(this)
      }
    }
    const mockSkeletonComponent = {
      premultipliedAlpha: false,
      skeletonData: undefined as any,
      timeScale: 1,
      skin: '',
      calls: [] as string[],
      completeCb: undefined as ((entry: any) => void) | undefined,
      setSkin(skin: string) {
        mockSkeletonComponent.skin = skin
        mockSkeletonComponent.calls.push(`skin:${skin}`)
      },
      setAnimation(track: number, animation: string, loop: boolean) {
        mockSkeletonComponent.calls.push(`set:${track}:${animation}:${loop}`)
      },
      addAnimation(track: number, animation: string, loop: boolean, delay: number) {
        mockSkeletonComponent.calls.push(`add:${track}:${animation}:${loop}:${delay}`)
      },
      setCompleteListener(cb: (entry: any) => void) {
        mockSkeletonComponent.completeCb = cb
      },
    }
    const MockSkeleton = function () {}
    class MockNode {
      name: string
      parent: any
      children: any[] = []
      components = new Map<unknown, any>()
      constructor(name = '') {
        this.name = name
      }

      addChild(child: any) {
        child.parent = this
        this.children.push(child)
      }

      removeFromParent() {
        if (this.parent)
          this.parent.children = this.parent.children.filter((c: any) => c !== this)
        this.parent = undefined
      }

      addComponent(type: unknown) {
        const inst = type === 'sp.Skeleton' || type === MockSkeleton ? mockSkeletonComponent : { setContentSize() {} }
        this.components.set(type, inst)
        return inst
      }

      getComponent(type: unknown) {
        return this.components.get(type)
      }

      destroy() {}
    }
    const host = createCocosCreatorHost({
      rootNode,
      cc: {
        Node: MockNode as any,
        sp: { Skeleton: MockSkeleton, SkeletonData: MockSkeletonData },
      },
      resources: {
        createResource: async (_kind, _data, { id, source }) => ({ id, kind: 'texture', source, native: { tex: source } }),
      },
    })

    expect(host.capabilities?.embed).toBe(true)
    expect(host.capabilities?.spine).toBe(true)

    const node = host.nodes.createNode('spine-holder', { parent: host.nodes.getRootNode() })
    const ended: string[] = []
    const spineHandle = await host.spine!.mountSkeleton(node, {
      id: 'hero-spine',
      skeletonPath: 'spine/hero.json',
      atlasPath: 'spine/hero.atlas',
      format: 'json',
      skeletonBytes: new Uint8Array(),
      skeletonText: JSON.stringify({ skeleton: { spine: '4.2' }, animations: { walk: {}, idle: {} } }),
      atlasText: 'hero.png\nsize: 64,64\n',
      pages: [{ name: 'hero.png', path: 'spine/hero.png', bytes: new Uint8Array([1, 2, 3]) }],
      premultipliedAlpha: true,
      skin: 'summer',
      timeScale: 1.25,
      tracks: [{ trackIndex: 0, playbackId: 'pb-1', animation: 'walk', loop: false, queue: [{ playbackId: 'pb-2', animation: 'idle', loop: true, delay: 0.2 }] }],
    })
    spineHandle.onAnimationEnded?.(payload => ended.push(`${payload.playbackId}:${payload.animation}`))

    expect(skeletonDataInstances).toHaveLength(1)
    expect(skeletonDataInstances[0].textureNames).toEqual(['hero.png'])
    expect(mockSkeletonComponent.skin).toBe('summer')
    expect(mockSkeletonComponent.calls).toEqual(['skin:summer', 'set:0:walk:false', 'add:0:idle:true:0.2'])
    mockSkeletonComponent.completeCb?.({ trackIndex: 0, animation: { name: 'walk' } })
    expect(ended).toEqual(['pb-1:walk'])
    await spineHandle.dispose()

    const fake = createFakeCocosHost()
    const fakeNode = fake.nodes.createNode('slot', { parent: fake.root })
    const fakeEvents: string[] = []
    const fakeHandle = await fake.embed!.mountEmbed(fakeNode, { id: 'slot-1', type: 'widget', src: 'custom:1' })
    fakeHandle.onEvent?.(event => fakeEvents.push(event))
    fake.embedMountsById.get('slot-1')?.emitEvent('clicked')
    expect(fakeEvents).toEqual(['clicked'])
    await fakeHandle.dispose()
    expect(fake.embedMountsById.get('slot-1')?.disposed).toBe(true)
  })
})
