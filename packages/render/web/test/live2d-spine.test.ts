import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { SpineViewProjection } from '@quajs/plugin-spine/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { Pipeline } from '@quajs/pipeline'
import {
  LIVE2D_PLUGIN_ID,
  Live2DRenderToLogicEvents,
  onLive2DRenderToLogic,
} from '@quajs/plugin-live2d/contracts'
import {
  onSpineRenderToLogic,
  SPINE_PLUGIN_ID,
  SpineRenderToLogicEvents,
} from '@quajs/plugin-spine/contracts'
import { Box, Embed } from '@quajs/quaui'
import { compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { createViewLayoutProjection, emitLogicToRender, LogicToRenderEvents, onRenderToLogic, RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQuaWebDomRenderer } from '../src'
import { registerAudioPlayback } from '../src/audio-playback'
import { emptyView } from '../src/defaults'
import { createCharacterWebRendererPlugin } from '../src/plugins/character'
import { createEmbedWebRendererPlugin } from '../src/plugins/embed'
import {
  createCubismWebDriver,
  createLive2DQuiEmbed,
  createLive2DWebRendererPlugin,
  Live2DEmbed,
  loadLive2DModelBundle,
} from '../src/plugins/live2d'
import {
  createSpineCanvasDriver,
  createSpineQuiEmbed,
  createSpineWebGLDriver,
  createSpineWebRendererPlugin,
  loadSpineSkeletonBundle,
  SpineEmbed,
} from '../src/plugins/spine'
import { createQuiWebSurface } from '../src/qui'

async function flushDom(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

async function createDynamicAssets(): Promise<{ assets: QuaAssets, files: Map<string, Uint8Array> }> {
  const encoder = new TextEncoder()
  const files = new Map<string, Uint8Array>([
    [
      'live2d/hero/hero.model3.json',
      encoder.encode(JSON.stringify({
        Version: 3,
        FileReferences: {
          Moc: 'hero.moc3',
          Textures: ['textures/00.png'],
          Expressions: [
            { Name: 'smile', File: 'expressions/smile.exp3.json' },
          ],
          Motions: {
            Idle: [{ File: 'motions/idle.motion3.json', Name: 'idle', FadeInTime: 0.2, FadeOutTime: 0.2 }],
            Wave: [{ File: 'motions/wave.motion3.json', Name: 'wave' }],
          },
        },
        Groups: [
          { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
          { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
        ],
      })),
    ],
    ['live2d/hero/hero.moc3', new Uint8Array([1, 2, 3, 4])],
    ['live2d/hero/textures/00.png', new Uint8Array([5, 6, 7, 8])],
    ['live2d/hero/expressions/smile.exp3.json', encoder.encode(JSON.stringify({ Type: 'Live2D Expression' }))],
    ['live2d/hero/motions/idle.motion3.json', encoder.encode(JSON.stringify({ Version: 3 }))],
    ['live2d/hero/motions/wave.motion3.json', encoder.encode(JSON.stringify({ Version: 3 }))],
    ['spine/companion/pet.json', encoder.encode(JSON.stringify({ skeleton: { spine: '4.1' }, animations: { idle: {}, jump: {}, happy: {}, talk: {} } }))],
    ['spine/companion/pet.atlas', encoder.encode('pet.png\nsize: 64,64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nbody\n  rotate: false\n  xy: 0, 0\n  size: 32, 32\n')],
    ['spine/companion/pet.png', new Uint8Array([9, 10, 11, 12])],
    ['spine/companion/pet.skel', new Uint8Array([0x01, 0x02, 0x03])],
  ])

  const manifestAssets = [...files.keys()].map(name => ({
    id: `mem:${name}`,
    bundleName: 'memory',
    name,
    type: 'characters' as const,
    locale: 'default',
    path: `characters/${name}`,
    mimeType: name.endsWith('.json')
      ? 'application/json'
      : name.endsWith('.png')
        ? 'image/png'
        : name.endsWith('.atlas')
          ? 'text/plain'
          : 'application/octet-stream',
  }))

  const assets = new QuaAssets({
    adapter: {
      name: 'web-live2d-spine-test',
      storage: new MemoryAssetStorage(),
      crypto: { sha256: async () => '' },
    },
    provider: {
      mode: 'memory',
      getManifest: async () => ({
        version: '1',
        assets: manifestAssets,
      }),
      getAsset: async (_id, record) => {
        const bytes = record?.name ? files.get(record.name) : undefined
        if (!bytes) {
          throw new Error(`Missing test asset: ${record?.name}`)
        }
        return bytes
      },
    },
  })
  await assets.initialize()
  return { assets, files }
}

function makeView(partial: Partial<QuaViewProjection> = {}): QuaViewProjection {
  return {
    ...emptyView(),
    ...partial,
  }
}

/** happy-dom does not inherit custom properties, so look up the stage that sets the scale. */
function inheritStageScale(): void {
  const original = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = original(element, pseudo)
    const read = style.getPropertyValue.bind(style)
    style.getPropertyValue = (name) => {
      if (name !== '--qua-layout-scale')
        return read(name)
      for (let node: Element | null = element; node; node = node.parentElement) {
        const value = (node as HTMLElement).style?.getPropertyValue(name)
        if (value)
          return value
      }
      return ''
    }
    return style
  })
}

describe('@quajs/renderer-web Live2D & Spine plugins', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('mounts standalone Live2D and Spine instances across stage planes, adapts stage layouts, and preserves canvas nodes across renders', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const disposed: string[] = []
    const resized: Array<{ id: string, width: number, height: number }> = []

    const live2dPlugin = createLive2DWebRendererPlugin({
      driver: {
        mount(ctx) {
          return {
            resize: (width, height) => resized.push({ id: ctx.targetId, width, height }),
            dispose: () => disposed.push(`l2d:${ctx.targetId}`),
          }
        },
      },
    })
    const spinePlugin = createSpineWebRendererPlugin({
      driver: {
        mount(ctx) {
          return {
            resize: (width, height) => resized.push({ id: ctx.targetId, width, height }),
            dispose: () => disposed.push(`spine:${ctx.targetId}`),
          }
        },
      },
    })

    const initial = makeView({
      layout: createViewLayoutProjection('landscape'),
      plugins: {
        [LIVE2D_PLUGIN_ID]: {
          revision: 1,
          instances: {
            'bg-l2d': {
              id: 'bg-l2d',
              model: 'live2d/hero/hero.model3.json',
              visible: true,
              plane: 'scene',
              x: 400,
              y: 500,
              width: 480,
              height: 600,
              scale: 1.2,
              flipX: true,
            },
          },
          characters: {},
        } satisfies Live2DViewProjection,
        [SPINE_PLUGIN_ID]: {
          revision: 1,
          instances: {
            'fg-spine': {
              id: 'fg-spine',
              skeleton: 'spine/companion/pet.json',
              atlas: 'spine/companion/pet.atlas',
              visible: true,
              plane: 'stage',
              x: 1500,
              y: 800,
              width: 320,
              height: 360,
              skin: 'default',
              tracks: [{ trackIndex: 0, playbackId: 'pb-idle', animation: 'idle', loop: true }],
            },
          },
          characters: {},
        } satisfies SpineViewProjection,
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    let box = { width: 1920, height: 1080 }
    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => ({
      width: box.width,
      height: box.height,
      top: 0,
      left: 0,
      right: box.width,
      bottom: box.height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }))

    const renderer = createQuaWebDomRenderer({
      container,
      pipeline,
      assets,
      initialView: initial,
      plugins: [live2dPlugin, spinePlugin],
    })
    await renderer.mount()
    await flushDom()

    const l2dCanvasBefore = container.querySelector('.qua-stage-scene-content [data-live2d-id="bg-l2d"] canvas')
    const spineCanvasBefore = container.querySelector('.qua-stage-plane [data-spine-id="fg-spine"] canvas')
    expect(l2dCanvasBefore).toBeInstanceOf(HTMLCanvasElement)
    expect(spineCanvasBefore).toBeInstanceOf(HTMLCanvasElement)

    const l2dWrapper = container.querySelector('[data-live2d-id="bg-l2d"]') as HTMLElement
    expect(l2dWrapper.style.left).toBe('400px')
    expect(l2dWrapper.style.top).toBe('500px')
    expect(l2dWrapper.style.width).toBe('480px')
    expect(l2dWrapper.style.height).toBe('600px')
    expect(l2dWrapper.style.transform).toContain('scale(-1.2, 1.2)')

    // Switch layout to portrait and shrink container to phone size (360x780), verify logical stage & canvas preservation
    box = { width: 360, height: 780 }
    const nextView = makeView({
      ...initial,
      layout: createViewLayoutProjection('portrait'),
      dialogue: { visible: true, text: 'Stage updated' },
    })
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, { view: nextView })
    await flushDom()

    const stage = container.querySelector('.qua-stage') as HTMLElement
    expect(stage.style.width).toBe('1080px')
    expect(stage.style.height).toBe('2340px')
    expect(container.querySelector('[data-live2d-id="bg-l2d"] canvas')).toBe(l2dCanvasBefore)
    expect(container.querySelector('[data-spine-id="fg-spine"] canvas')).toBe(spineCanvasBefore)

    await renderer.unmount()
    expect(disposed).toContain('l2d:bg-l2d')
    expect(disposed).toContain('spine:fg-spine')
    expect(resized.length).toBeGreaterThanOrEqual(2)
  })

  it('takes over character rendering from metadata and bindings with characterLighting and lip-sync (audio PCM + dialogue)', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const l2dParams: Array<Record<string, number>> = []
    const l2dExpressions: Array<string | undefined> = []
    const spineBones: number[] = []
    let voiceRms = 0.2

    registerAudioPlayback(pipeline, {
      getPlaybackEntries: () => [{
        id: 'voice-1',
        positionMs: 100,
        durationMs: 2000,
        pcm: { rms: voiceRms, peak: voiceRms, frequency: 440 },
        playbackRate: 1,
        gain: 1,
        eq: [],
        state: 'playing',
      }],
    } as any)

    const live2dPlugin = createLive2DWebRendererPlugin({
      driver: {
        mount() {
          return {
            sync(state) {
              l2dExpressions.push(state.expression)
              if (state.lipSyncValues) {
                l2dParams.push({ ...state.lipSyncValues })
              }
            },
            dispose() {},
          }
        },
      },
    })
    const spinePlugin = createSpineWebRendererPlugin({
      driver: {
        mount() {
          return {
            applyLipSync(config, value) {
              if (config?.boneName === 'jaw') {
                spineBones.push(value)
              }
            },
            dispose() {},
          }
        },
      },
    })

    const initial = makeView({
      background: {
        mode: 'image',
        assetName: 'room.png',
        characterLighting: { ambient: [0.8, 0.85, 0.95] },
      },
      characters: [
        {
          id: 'heroine',
          name: 'Heroine',
          visible: true,
          expression: 'smile',
          metadata: { live2d: { model: 'live2d/hero/hero.model3.json', lipSync: { mode: 'audio', gain: 3 } } },
        },
        {
          id: 'mascot',
          name: 'Mascot',
          visible: true,
          expression: 'happy',
          metadata: { spine: { skeleton: 'spine/companion/pet.json', lipSync: { mode: 'dialogue', boneName: 'jaw' } } },
        },
      ],
      dialogue: {
        visible: true,
        characterId: 'heroine',
        text: 'Hello player!',
      },
      plugins: {
        audio: {
          voices: [{ id: 'voice-1' }],
        },
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    const renderer = createQuaWebDomRenderer({
      container,
      pipeline,
      assets,
      initialView: initial,
      plugins: [live2dPlugin, spinePlugin, createCharacterWebRendererPlugin({ transitions: false })],
    })
    await renderer.mount()
    await flushDom()

    const heroineEl = container.querySelector('[data-character-id="heroine"]') as HTMLElement
    expect(heroineEl.getAttribute('data-character-visual')).toBe('live2d')
    expect(heroineEl.getAttribute('data-character-lighting')).toBe('graded')
    expect(heroineEl.querySelector('.qua-character-live2d canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(heroineEl.querySelector('img.qua-character-sprite')).toBeNull()
    expect(l2dExpressions).toContain('smile')
    expect(l2dParams.some(entry => (entry.ParamMouthOpenY ?? 0) > 0.1)).toBe(true)

    const mascotEl = container.querySelector('[data-character-id="mascot"]') as HTMLElement
    expect(mascotEl.getAttribute('data-character-visual')).toBe('spine')
    expect(mascotEl.querySelector('.qua-character-spine canvas')).toBeInstanceOf(HTMLCanvasElement)

    // Switch speaker to mascot -> dialogue envelope lip-sync drives mascot jaw bone
    voiceRms = 0
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        ...initial,
        dialogue: { visible: true, characterId: 'mascot', text: 'Squeak squeak!' },
      },
    })
    await flushDom(8)
    expect(spineBones.some(value => value > 0)).toBe(true)

    await renderer.unmount()
  })

  it('sizes every model canvas for the fitted stage and follows scale and DPR changes in the frame that draws', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    inheritStageScale()
    const density = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1)
    const log: Record<string, string[]> = {}
    const driver = {
      mount(ctx: { canvas: HTMLCanvasElement, targetId: string, width: number, height: number, devicePixelRatio: number }) {
        const entries = log[ctx.targetId] ??= []
        entries.push(`mount ${ctx.width}x${ctx.height}@${ctx.devicePixelRatio} ${ctx.canvas.width}x${ctx.canvas.height}`)
        return {
          resize: (width: number, height: number, ratio?: number) => void entries.push(`resize ${width}x${height}@${ratio} ${ctx.canvas.width}x${ctx.canvas.height}`),
          render: () => void entries.push('render'),
          dispose: () => {},
        }
      },
    }
    const size = { width: 200, height: 100 }
    const view = makeView({
      layout: createViewLayoutProjection('landscape'),
      characters: ['hero', 'pet'].map(id => ({ id, name: id, visible: true })) as unknown as QuaViewProjection['characters'],
      plugins: {
        [LIVE2D_PLUGIN_ID]: {
          revision: 1,
          instances: { 'l2d-prop': { id: 'l2d-prop', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage', ...size } },
          characters: { hero: { model: 'live2d/hero/hero.model3.json', ...size } },
        } as unknown as Live2DViewProjection,
        [SPINE_PLUGIN_ID]: {
          revision: 1,
          instances: { 'spine-prop': { id: 'spine-prop', skeleton: 'spine/companion/pet.json', visible: true, plane: 'stage', tracks: [], ...size } },
          characters: { pet: { skeleton: 'spine/companion/pet.json', tracks: [], ...size } },
        } as unknown as SpineViewProjection,
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ width: 3840, height: 2160, top: 0, left: 0, right: 3840, bottom: 2160, x: 0, y: 0, toJSON: () => ({}) })
    const renderer = createQuaWebDomRenderer({
      container,
      pipeline,
      assets,
      initialView: view,
      plugins: [createCharacterWebRendererPlugin(), createLive2DWebRendererPlugin({ driver }), createSpineWebRendererPlugin({ driver })],
    })
    await renderer.mount()

    const stage = container.querySelector('.qua-stage') as HTMLElement
    const surfaceHost = document.createElement('div')
    stage.append(surfaceHost)
    const surface = createQuiWebSurface({
      container: surfaceHost,
      pipeline,
      assets,
      elementId: 'menu',
      surfaceKey: 'menu',
      embeds: {
        live2d: createLive2DQuiEmbed({ assets, pipeline, driver }),
        spine: createSpineQuiEmbed({ assets, pipeline, driver }),
      },
    })
    surface.update(compileQuiTsxProjection(Box({
      id: 'menu',
      children: [
        Live2DEmbed({ id: 'l2d-embed', model: 'live2d/hero/hero.model3.json', style: size }),
        SpineEmbed({ id: 'spine-embed', skeleton: 'spine/companion/pet.json', style: size }),
      ],
    }), { viewport: { width: 1920, height: 1080 } }).root!)
    await flushDom()

    const targets = ['hero', 'l2d-embed', 'l2d-prop', 'pet', 'spine-embed', 'spine-prop']
    const canvases = () => [...container.querySelectorAll('canvas')]
    const mounted = canvases()
    const expectSize = async (ratio: number) => {
      await flushDom()
      expect(canvases()).toEqual(mounted)
      expect(mounted.map(canvas => [canvas.width, canvas.height])).toEqual(targets.map(() => [200 * ratio, 100 * ratio]))
      for (const id of targets) {
        const resized = log[id]!.findLastIndex(entry => entry.startsWith('resize'))
        expect(log[id]![resized]).toBe(`resize 200x100@${ratio} ${200 * ratio}x${100 * ratio}`)
        expect(log[id]![resized + 1]).toBe('render')
      }
    }
    expect(Object.keys(log).sort()).toEqual(targets)
    await expectSize(2)

    // No view update: a host such as Vue only changes the stage style.
    stage.style.setProperty('--qua-layout-scale', '0.5')
    await expectSize(0.5)
    density.mockReturnValue(3)
    await expectSize(1.5)

    // Detached while the stage is rebuilt: keep the size, so the picture is not cleared.
    const resizes = () => targets.map(id => log[id]!.filter(entry => entry.startsWith('resize')).length)
    const before = resizes()
    stage.remove()
    density.mockReturnValue(1)
    await flushDom()
    expect(resizes()).toEqual(before)
    container.append(stage)
    await expectSize(0.5)

    surface.dispose()
    await renderer.unmount()
  })

  it('keeps the apparent size of Spine skeletons that are drawn without fitted bounds', async () => {
    const { assets } = await createDynamicAssets()
    const bundle = await loadSpineSkeletonBundle(assets, { skeleton: 'spine/companion/pet.json' })
    const canvas = document.createElement('canvas')
    const ops: string[] = []
    const context2d = {
      setTransform: (...matrix: number[]) => void ops.push(`transform ${matrix.join(' ')}`),
      clearRect: (...rect: number[]) => void ops.push(`clear ${rect.join(' ')}`),
    }
    vi.spyOn(canvas, 'getContext').mockReturnValue(context2d as unknown as RenderingContext)
    const runtime = {
      createAtlas: () => ({}),
      AtlasAttachmentLoader: class {},
      SkeletonJson: class { readSkeletonData() { return {} } },
      Skeleton: class {},
      AnimationStateData: class {},
      AnimationState: class {
        setAnimation() {}
        update() {}
        apply() {}
      },
    }
    const camera = { position: { x: 0, y: 0 }, zoom: 1, setViewport: () => {}, update: () => {} }
    const mountContext = { canvas, bundle, width: 200, height: 100, devicePixelRatio: 2, targetKind: 'instance' as const, targetId: 'pet' }
    Object.assign(canvas, { width: 400, height: 200 })

    const flat = await createSpineCanvasDriver({
      ...runtime,
      SkeletonRenderer: class { draw() { ops.push('draw') } },
    } as unknown as Parameters<typeof createSpineCanvasDriver>[0]).mount(mountContext)
    flat.render?.()
    expect(ops).toEqual(['transform 1 0 0 1 0 0', 'clear 0 0 400 200', 'transform 2 0 0 2 0 0', 'draw'])

    const webgl = await createSpineWebGLDriver({
      ...runtime,
      createWebGLContext: () => ({ viewport() {}, clearColor() {}, clear() {} }),
      SceneRenderer: class {
        camera = camera
        begin() {}
        drawSkeleton() {}
        end() {}
        dispose() {}
      },
    } as unknown as Parameters<typeof createSpineWebGLDriver>[0]).mount(mountContext)
    webgl.render?.()
    expect(camera.zoom).toBe(0.5)

    ops.length = 0
    Object.assign(canvas, { width: 100, height: 50 })
    for (const handle of [flat, webgl]) {
      handle.resize?.(200, 100, 0.5)
      handle.render?.()
    }
    expect(ops).toContain('transform 0.5 0 0 0.5 0 0')
    expect(camera.zoom).toBe(2)
  })

  it('bridges createCubismWebDriver and createSpineWebGLDriver / createSpineCanvasDriver including composite skins, multi-track queues, and MOTION_ENDED / ANIMATION_ENDED', async () => {
    const { assets, files } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const l2dCompleted: string[] = []
    const spineCompleted: string[] = []
    onLive2DRenderToLogic(pipeline, Live2DRenderToLogicEvents.MOTION_ENDED, payload => void l2dCompleted.push(payload.playbackId))
    onSpineRenderToLogic(pipeline, SpineRenderToLogicEvents.ANIMATION_ENDED, payload => void spineCompleted.push(`${payload.trackIndex}:${payload.playbackId}:${payload.animation}`))

    const cubismCalls: string[] = []
    let motionCallback: (() => void) | undefined
    const cubismDriver = createCubismWebDriver({
      loadModelFromBundle(_canvas, bundle) {
        expect(bundle.manifest.moc).toBe('hero.moc3')
        expect(bundle.textures).toHaveLength(1)
        return {
          setExpression: name => void cubismCalls.push(`expr:${name}`),
          startMotion(group, index, _priority, onFinish) {
            cubismCalls.push(`motion:${group}:${index}`)
            motionCallback = onFinish
          },
          setParameterValueById: (id, value) => void cubismCalls.push(`param:${id}:${value > 0 ? 'pos' : '0'}`),
          draw: () => void cubismCalls.push('draw'),
          destroy: () => void cubismCalls.push('destroy'),
        }
      },
    })

    const spineOps: string[] = []
    let spineListener: { complete?: (entry: any) => void } | undefined
    const entriesByTrack = new Map<number, any>()
    const spineWebGLDriver = createSpineWebGLDriver({
      createWebGLContext: () => ({}),
      createAtlas: () => ({}),
      AtlasAttachmentLoader: class {},
      SkeletonJson: class {
        readSkeletonData(text: string | Record<string, unknown>) {
          return { text }
        }
      },
      Skin: class {
        added: string[] = []
        constructor(public name: string) {}
        addSkin(skin: { name?: string }) {
          this.added.push(skin.name || '')
          spineOps.push(`addSkin:${skin.name}`)
        }
      },
      Skeleton: class {
        data = { findSkin: (name: string) => ({ name }) }
        setSkin(skin: any) {
          spineOps.push(`setCompositeSkin:${skin.added.join('+')}`)
        }

        setSlotsToSetupPose() {
          spineOps.push('slotsToSetupPose')
        }

        updateWorldTransform() {}
      },
      AnimationStateData: class {
        defaultMix = 0
      },
      AnimationState: class {
        addListener(listener: { complete?: (entry: any) => void }) {
          spineListener = listener
        }

        setAnimation(trackIndex: number, animation: string, loop: boolean) {
          spineOps.push(`set:${trackIndex}:${animation}:${loop}`)
          const entry = { animation: { name: animation }, loop }
          entriesByTrack.set(trackIndex, entry)
          return entry
        }

        addAnimation(trackIndex: number, animation: string, loop: boolean, delay: number) {
          spineOps.push(`add:${trackIndex}:${animation}:${loop}:${delay}`)
          return { animation: { name: animation }, loop }
        }

        clearTrack(trackIndex: number) {
          spineOps.push(`clear:${trackIndex}`)
          entriesByTrack.delete(trackIndex)
        }

        getCurrent(trackIndex: number) {
          return entriesByTrack.get(trackIndex)
        }

        update() {}
        apply() {}
      },
      createRenderer: () => ({
        render: () => {},
        dispose: () => void spineOps.push('dispose'),
      }),
    })

    const canvasDriverOps: string[] = []
    const spineCanvasDriver = createSpineCanvasDriver({
      createInstance: () => ({
        skeleton: {
          setSkinByName: name => void canvasDriverOps.push(`skin:${name}`),
          setSlotsToSetupPose: () => {},
          updateWorldTransform: () => {},
        },
        state: {
          setAnimation: (_t, anim) => ({ animation: { name: anim }, loop: false }),
          update: () => {},
          apply: () => {},
        },
        render: () => void canvasDriverOps.push('render'),
        dispose: () => void canvasDriverOps.push('dispose'),
      }),
    })
    expect(spineCanvasDriver.name).toBe('spine-canvas')
    const skelBundle = await loadSpineSkeletonBundle(assets, { skeleton: 'spine/companion/pet.skel', atlas: 'spine/companion/pet.atlas' })
    expect(skelBundle.format).toBe('binary')
    expect(skelBundle.pages).toHaveLength(1)

    const live2dBundleBefore = await loadLive2DModelBundle(assets, { model: 'live2d/hero/hero.model3.json' })
    expect(live2dBundleBefore.expressions.smile).toBeTruthy()
    files.set('live2d/hero/hero.moc3', new Uint8Array([99, 98, 97]))
    await assets.loadDynamicBundle({
      manifest: {
        name: 'runtime.patch',
        version: '1.0.0',
        assets: [{
          name: 'live2d/hero/hero.moc3',
          type: 'characters',
          size: 3,
          hash: 'patched',
          path: 'characters/live2d/hero/hero.moc3',
          runtimePackageId: 'runtime.patch',
        }],
      },
      assets: { 'characters/live2d/hero/hero.moc3': new Uint8Array([99, 98, 97]) },
    } as any).catch(() => {})

    const view = makeView({
      plugins: {
        [LIVE2D_PLUGIN_ID]: {
          revision: 1,
          instances: {
            lead: {
              id: 'lead',
              model: 'live2d/hero/hero.model3.json',
              visible: true,
              plane: 'stage',
              expression: 'smile',
              motion: { playbackId: 'm-1', group: 'Wave', name: 'wave', loop: false },
            },
          },
          characters: {},
        } satisfies Live2DViewProjection,
        [SPINE_PLUGIN_ID]: {
          revision: 1,
          instances: {
            buddy: {
              id: 'buddy',
              skeleton: 'spine/companion/pet.json',
              visible: true,
              plane: 'subject',
              skins: ['hat', 'glasses'],
              tracks: [
                {
                  trackIndex: 0,
                  playbackId: 's-1',
                  animation: 'jump',
                  loop: false,
                  queue: [{ playbackId: 's-2', animation: 'idle', loop: true }],
                },
              ],
            },
          },
          characters: {},
        } satisfies SpineViewProjection,
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    const renderer = createQuaWebDomRenderer({
      container,
      pipeline,
      assets,
      initialView: view,
      plugins: [
        createLive2DWebRendererPlugin({ driver: cubismDriver }),
        createSpineWebRendererPlugin({ driver: spineWebGLDriver }),
      ],
    })
    await renderer.mount()
    await flushDom(8)

    expect(cubismCalls).toContain('expr:smile')
    expect(cubismCalls).toContain('motion:Wave:0')
    expect(spineOps).toContain('setCompositeSkin:hat+glasses')
    expect(spineOps).toContain('set:0:jump:false')
    expect(spineOps).toContain('add:0:idle:true:0')

    motionCallback?.()
    spineListener?.complete?.(entriesByTrack.get(0))
    await flushDom()

    expect(l2dCompleted).toEqual(['m-1'])
    expect(spineCompleted).toEqual(['0:s-1:jump'])

    // Remove track 0 and verify clearTrack is dispatched
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        ...view,
        plugins: {
          ...view.plugins,
          [SPINE_PLUGIN_ID]: {
            revision: 2,
            instances: {
              buddy: {
                ...(view.plugins[SPINE_PLUGIN_ID] as SpineViewProjection).instances.buddy,
                tracks: [],
              },
            },
            characters: {},
          },
        },
      },
    })
    await flushDom()
    expect(spineOps).toContain('clear:0')

    await renderer.unmount()
    expect(cubismCalls).toContain('destroy')
    expect(spineOps).toContain('dispose')
  })

  it('degrades gracefully with a one-time diagnostic when drivers are missing', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const errors: string[] = []
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onRenderToLogic(pipeline, RenderToLogicEvents.RENDER_ERROR, payload => void errors.push(payload.message || ''))

    const view = makeView({
      plugins: {
        [LIVE2D_PLUGIN_ID]: {
          revision: 1,
          instances: {
            a: { id: 'a', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage' },
            b: { id: 'b', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage' },
          },
          characters: {},
        } satisfies Live2DViewProjection,
        [SPINE_PLUGIN_ID]: {
          revision: 1,
          instances: {
            s1: { id: 's1', skeleton: 'spine/companion/pet.json', visible: true, plane: 'stage', tracks: [] },
          },
          characters: {},
        } satisfies SpineViewProjection,
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    const renderer = createQuaWebDomRenderer({
      container,
      pipeline,
      assets,
      initialView: view,
      plugins: [createLive2DWebRendererPlugin(), createSpineWebRendererPlugin()],
    })
    await renderer.mount()
    await flushDom()

    expect(container.querySelector('[data-live2d-id="a"]')?.getAttribute('data-live2d-status')).toBe('missing-driver')
    expect(container.querySelector('[data-spine-id="s1"]')?.getAttribute('data-spine-status')).toBe('missing-driver')
    expect(errors.filter(msg => msg.includes('Live2DWebDriver'))).toHaveLength(1)
    expect(errors.filter(msg => msg.includes('SpineWebDriver'))).toHaveLength(1)
    expect(warnSpy).toHaveBeenCalledTimes(2)

    await renderer.unmount()
  })

  it('mounts Live2DEmbed, SpineEmbed, direct DOM elements, embedLayers, and character.metadata.embed with QSS styles', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const live2dOps: string[] = []
    const spineOps: string[] = []
    const live2dDriver = {
      mount: async () => ({
        setExpression: (expr: string | undefined) => void live2dOps.push(`expr:${expr}`),
        dispose: () => void live2dOps.push('dispose'),
      }),
    }
    const spineDriver = {
      mount: async () => ({
        setSkin: (skin: string | undefined, skins?: readonly string[]) => void spineOps.push(`skin:${skin ?? skins?.join('+')}`),
        dispose: () => void spineOps.push('dispose'),
      }),
    }

    const customCanvas = document.createElement('canvas')
    customCanvas.dataset.role = 'direct-canvas'
    const charElement = document.createElement('div')
    charElement.dataset.role = 'char-embed'
    const embeds = {
      'live2d': createLive2DQuiEmbed({ assets, pipeline, driver: live2dDriver }),
      'spine': createSpineQuiEmbed({ assets, pipeline, driver: spineDriver }),
      'free-slot': customCanvas,
      'aura-target': charElement,
    }
    const root = compileQuiTsxProjection(
      Box({
        id: 'panel',
        width: 700,
        height: 260,
        children: [
          Live2DEmbed({ id: 'portrait', x: 10, y: 10, width: 200, height: 220, model: 'live2d/hero/hero.model3.json', expression: 'smile', objectFit: 'contain' }),
          SpineEmbed({ id: 'chibi', x: 240, y: 10, width: 200, height: 220, skeleton: 'spine/companion/pet.json', skin: 'summer' }),
          Embed({ id: 'free-slot', x: 460, y: 10, width: 200, height: 220 }),
        ],
      }),
    ).root!

    const surfaceContainer = document.createElement('div')
    const surface = createQuiWebSurface({ container: surfaceContainer, pipeline, assets, elementId: 'card', embeds })
    surface.update(root)
    await flushDom()

    expect(surfaceContainer.querySelector('[data-live2d-model="live2d/hero/hero.model3.json"]')?.getAttribute('data-live2d-status')).toBe('ready')
    expect(surfaceContainer.querySelector('[data-spine-skeleton="spine/companion/pet.json"]')?.getAttribute('data-spine-status')).toBe('ready')
    expect(surfaceContainer.querySelector('[data-role="direct-canvas"]')?.parentElement?.classList.contains('qui-embed-host')).toBe(true)
    expect(live2dOps).toContain('expr:smile')
    expect(spineOps).toContain('skin:summer')
    surface.dispose()
    expect(live2dOps).toContain('dispose')
    expect(spineOps).toContain('dispose')
    expect(customCanvas.parentElement).toBeNull()

    const stageContainer = document.createElement('div')
    const stageRenderer = createQuaWebDomRenderer({
      container: stageContainer,
      pipeline,
      assets,
      initialView: makeView({
        characters: [{
          id: 'hero-embed',
          name: 'HeroEmbed',
          visible: true,
          sprite: '',
          position: { x: 960, y: 540 },
          opacity: 1,
          layer: 0,
          metadata: {
            embed: {
              src: 'aura-target',
              width: 320,
              height: 480,
            },
          },
        }],
        plugins: {
          embedLayers: {
            items: [{
              id: 'stage-l2d',
              type: 'live2d',
              src: 'live2d/hero/hero.model3.json',
              plane: 'stage',
              x: 400,
              y: 300,
              width: 240,
              height: 280,
              props: { expression: 'happy' },
            }],
          },
        },
      }),
      plugins: [
        createCharacterWebRendererPlugin(),
        createEmbedWebRendererPlugin({ embeds }),
      ],
    })
    await stageRenderer.mount()
    await flushDom()
    expect(stageContainer.querySelector('[data-qua-embed-layer-id="stage-l2d"] [data-live2d-status="ready"]')).toBeTruthy()
    expect(stageContainer.querySelector('[data-character-embed-id="hero-embed"] [data-role="char-embed"]')).toBe(charElement)
    await stageRenderer.unmount()
    expect(charElement.parentElement).toBeNull()
  })

  it('hot-swaps stage and character Embed bindings live without a new view update via plugin setEmbed and clearEmbeds', async () => {
    const { assets } = await createDynamicAssets()
    const pipeline = new Pipeline()
    const stageContainer = document.createElement('div')
    const embedPlugin = createEmbedWebRendererPlugin()
    const renderer = createQuaWebDomRenderer({
      container: stageContainer,
      pipeline,
      assets,
      initialView: makeView({
        characters: [{
          id: 'char-slot',
          name: 'Hero',
          visible: true,
          sprite: '',
          position: { x: 960, y: 540 },
          opacity: 1,
          layer: 0,
          metadata: {
            embed: { width: 200, height: 300 },
          },
        }],
        plugins: {
          embedLayers: {
            items: [{
              id: 'stage-slot',
              plane: 'stage',
              x: 100,
              y: 100,
              width: 300,
              height: 200,
            }],
          },
        },
      }),
      plugins: [
        createCharacterWebRendererPlugin(),
        embedPlugin,
      ],
    })
    await renderer.mount()
    await flushDom()

    // Unbound wrappers already exist in the live stage DOM.
    expect(stageContainer.querySelector('[data-qua-embed-layer-id="stage-slot"]')?.childElementCount).toBe(0)
    expect(stageContainer.querySelector('[data-character-embed-id="char-slot"]')?.childElementCount).toBe(0)

    const disposeA = vi.fn()
    const canvasA = document.createElement('canvas')
    const videoB = document.createElement('video')
    const charEl = document.createElement('canvas')

    embedPlugin.setEmbed('stage-slot', () => ({ element: canvasA, dispose: disposeA }))
    embedPlugin.setEmbed('char-slot', charEl)
    expect(canvasA.parentElement).toBe(stageContainer.querySelector('[data-qua-embed-layer-id="stage-slot"]'))
    expect(charEl.parentElement).toBe(stageContainer.querySelector('[data-character-embed-id="char-slot"]'))

    // Swap stage-slot live to another content without emitting any view update.
    embedPlugin.setEmbed('stage-slot', videoB)
    expect(disposeA).toHaveBeenCalledOnce()
    expect(canvasA.parentElement).toBeNull()
    expect(videoB.parentElement).toBe(stageContainer.querySelector('[data-qua-embed-layer-id="stage-slot"]'))

    embedPlugin.clearEmbeds()
    expect(videoB.parentElement).toBeNull()
    expect(charEl.parentElement).toBeNull()
    await renderer.unmount()
  })
})
