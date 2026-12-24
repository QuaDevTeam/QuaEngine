import type { BundleManifest } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { AnimationPlugin, playTimelineWithEngine } from '@quajs/plugin-animation'
import { SettingsPlugin } from '@quajs/plugin-settings'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bindCharacterLive2DWithEngine,
  clearLive2DWithEngine,
  emitLive2DRenderToLogic,
  getLive2DProjection,
  hideLive2DWithEngine,
  LIVE2D_PLUGIN_ID,
  LIVE2D_SETTINGS_SCOPE,
  Live2DPlugin,
  Live2DRenderToLogicEvents,
  parseLive2DModel3Manifest,
  playLive2DMotionWithEngine,
  removeLive2DWithEngine,
  resolveCharacterLive2DProjection,
  resolveModelRelativeAssetPath,
  setLive2DExpressionWithEngine,
  setLive2DLipSyncWithEngine,
  setLive2DParamsWithEngine,
  showLive2DWithEngine,
  unbindCharacterLive2DWithEngine,
  updateLive2DWithEngine,
} from '../src'
import { live2dInstanceTarget, projectLive2DInstance } from '../src/animation'
import { createLive2DDecoratorCompiler, live2dDecoratorMappings } from '../src/script-compiler'

const engines: QuaEngine[] = []

describe('@quajs/plugin-live2d', () => {
  afterEach(async () => {
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  it('manages standalone stage instances in engine-owned view.plugins.live2d state', async () => {
    const engine = createEngine()
    engine.use(new Live2DPlugin())
    await engine.init()

    const shown = await showLive2DWithEngine(engine, 'mascot', 'live2d/mascot/mascot.model3.json', {
      plane: 'scene',
      x: 420,
      y: 680,
      scale: 0.9,
      flipX: true,
      zIndex: 12,
      speakingCharacterId: 'narrator-avatar',
    })

    expect(shown).toEqual(expect.objectContaining({
      id: 'mascot',
      model: 'live2d/mascot/mascot.model3.json',
      plane: 'scene',
      visible: true,
      x: 420,
      y: 680,
      scale: 0.9,
      flipX: true,
      zIndex: 12,
      speakingCharacterId: 'narrator-avatar',
    }))

    await updateLive2DWithEngine(engine, 'mascot', { x: 540, opacity: 0.75 })
    await setLive2DExpressionWithEngine(engine, 'mascot', 'smile')
    await setLive2DParamsWithEngine(engine, 'mascot', [{ id: 'ParamAngleX', value: 18, weight: 0.8 }])
    await setLive2DLipSyncWithEngine(engine, 'mascot', { enabled: true, mode: 'dialogue', parameterIds: ['ParamMouthOpenY'] })

    let projection = getLive2DProjection(engine)
    expect(projection.instances.mascot).toEqual(expect.objectContaining({
      x: 540,
      opacity: 0.75,
      expression: 'smile',
      params: [{ id: 'ParamAngleX', value: 18, weight: 0.8 }],
      lipSync: expect.objectContaining({
        enabled: true,
        mode: 'dialogue',
        parameterIds: ['ParamMouthOpenY'],
      }),
    }))

    await hideLive2DWithEngine(engine, 'mascot')
    expect(getLive2DProjection(engine).instances.mascot.visible).toBe(false)

    await removeLive2DWithEngine(engine, 'mascot')
    projection = getLive2DProjection(engine)
    expect(projection.instances.mascot).toBeUndefined()
    expect(engine.getPluginProjection(LIVE2D_PLUGIN_ID)).toBeUndefined()
  })

  it('binds characters and merges character.metadata.live2d with expressionMap resolution', async () => {
    const engine = createEngine()
    engine.use(new Live2DPlugin())
    await engine.init()

    await engine.showCharacter({
      id: 'hiyori',
      name: 'Hiyori',
      visible: true,
      expression: 'excited',
      metadata: {
        live2d: {
          model: 'live2d/hiyori/hiyori.model3.json',
          scale: 0.85,
          expressionMap: {
            excited: {
              expression: 'f02',
              motion: { group: 'TapBody', index: 1, priority: 2 },
              params: [{ id: 'ParamCheek', value: 1 }],
            },
          },
        },
      },
    })

    const resolvedFromMetadata = resolveCharacterLive2DProjection(
      engine.getViewState().characters[0],
      getLive2DProjection(engine),
    )
    expect(resolvedFromMetadata).toEqual(expect.objectContaining({
      characterId: 'hiyori',
      model: 'live2d/hiyori/hiyori.model3.json',
      scale: 0.85,
      expression: 'f02',
      motion: expect.objectContaining({ group: 'TapBody', index: 1, priority: 2 }),
      params: [{ id: 'ParamCheek', value: 1 }],
    }))

    await bindCharacterLive2DWithEngine(engine, 'hiyori', {
      offsetY: -24,
      expressionMap: {
        excited: 'f03',
      },
    })

    const resolvedWithBinding = resolveCharacterLive2DProjection(
      engine.getViewState().characters[0],
      getLive2DProjection(engine),
    )
    expect(resolvedWithBinding).toEqual(expect.objectContaining({
      characterId: 'hiyori',
      model: 'live2d/hiyori/hiyori.model3.json',
      offsetY: -24,
      expression: 'f03',
    }))

    await setLive2DExpressionWithEngine(engine, 'hiyori', 'blush')
    expect(engine.getViewState().characters[0].expression).toBe('blush')
    expect(getLive2DProjection(engine).characters.hiyori.expression).toBe('blush')

    await unbindCharacterLive2DWithEngine(engine, 'hiyori')
    expect(getLive2DProjection(engine).characters.hiyori).toBeUndefined()
  })

  it('plays motions with wait=true and clears non-looping motions upon MOTION_ENDED', async () => {
    const engine = createEngine()
    engine.use(new Live2DPlugin())
    await engine.init()

    await showLive2DWithEngine(engine, 'mascot', 'live2d/mascot/mascot.model3.json')

    let settled = false
    const motionPromise = playLive2DMotionWithEngine(engine, 'mascot', 'TapBody', {
      index: 0,
      wait: true,
    }).then((result) => {
      settled = true
      return result
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    const currentMotion = getLive2DProjection(engine).instances.mascot.motion!
    expect(currentMotion.group).toBe('TapBody')

    await emitLive2DRenderToLogic(engine.getPipeline(), Live2DRenderToLogicEvents.MOTION_ENDED, {
      targetKind: 'instance',
      targetId: 'mascot',
      playbackId: currentMotion.playbackId,
      group: 'TapBody',
      index: 0,
    })

    const result = await motionPromise
    expect(result.playbackId).toBe(currentMotion.playbackId)
    expect(getLive2DProjection(engine).instances.mascot.motion).toBeUndefined()
  })

  it('supports save, load, and rollback of Live2D projections', async () => {
    const engine = createEngine()
    engine.use(new Live2DPlugin())
    await engine.init()

    await engine.dialogue([
      {
        uuid: 'step-before',
        run: async (ctx) => {
          await showLive2DWithEngine(ctx.engine, 'bg-pet', 'live2d/pet/pet.model3.json', { x: 200, y: 800 })
          await ctx.engine.createRollbackAnchor('developer')
        },
      },
      {
        uuid: 'step-after',
        run: async (ctx) => {
          await updateLive2DWithEngine(ctx.engine, 'bg-pet', { x: 900, expression: 'angry' })
          await bindCharacterLive2DWithEngine(ctx.engine, 'yuki', 'live2d/yuki/yuki.model3.json')
        },
      },
    ])

    expect(getLive2DProjection(engine).instances['bg-pet'].x).toBe(900)
    expect(getLive2DProjection(engine).characters.yuki).toBeDefined()

    await engine.rollback('step-before')
    expect(getLive2DProjection(engine).instances['bg-pet'].x).toBe(200)
    expect(getLive2DProjection(engine).characters.yuki).toBeUndefined()

    await engine.saveToSlot('slot-1')
    await clearLive2DWithEngine(engine)
    expect(engine.getPluginProjection(LIVE2D_PLUGIN_ID)).toBeUndefined()

    await engine.loadFromSlot('slot-1', { force: true })
    expect(getLive2DProjection(engine).instances['bg-pet']).toEqual(expect.objectContaining({
      id: 'bg-pet',
      x: 200,
      y: 800,
    }))
  })

  it('tracks runtime QPK provenance and enforces guarded unload and force eviction', async () => {
    const runtimeManifest = createRuntimeBundleManifest({
      id: 'runtime.live2d',
      version: '1.0.0',
    })
    const engine = createEngine({
      'https://cdn.example.com/live2d.qpk': createQpkBundle(runtimeManifest, new Map()),
    })
    engine.use(new Live2DPlugin())
    await engine.init()
    await engine.loadRuntimePackage('live2d.qpk')

    await bindCharacterLive2DWithEngine(engine, 'baseChar', 'live2d/base/base.model3.json')
    await engine.setStoryPoint({ stepId: 'runtime-step', contentPackageId: 'runtime.live2d' })
    await showLive2DWithEngine(engine, 'guest', 'live2d/guest/guest.model3.json', { x: 960, y: 540 })
    await engine.setStoryPoint({ stepId: 'base-step' })

    const projection = getLive2DProjection(engine)
    expect(projection.instances.guest.contentPackageId).toBe('runtime.live2d')
    expect(projection.requiredRuntimePackages).toEqual(['runtime.live2d'])
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(['runtime.live2d'])

    await expect(engine.unloadRuntimePackage('runtime.live2d')).rejects.toThrow('current view projection')

    await engine.unloadRuntimePackage('runtime.live2d', { force: true })
    const afterUnload = getLive2DProjection(engine)
    expect(afterUnload.instances.guest).toBeUndefined()
    expect(afterUnload.characters.baseChar).toEqual(expect.objectContaining({
      characterId: 'baseChar',
      model: 'live2d/base/base.model3.json',
    }))
    expect(afterUnload.requiredRuntimePackages).toEqual([])
  })

  it('shares plugin options and motion waits with the engine facade a package step receives', async () => {
    const runtimeManifest = createRuntimeBundleManifest({ id: 'runtime.live2d', version: '1.0.0' })
    const engine = createEngine({
      'https://cdn.example.com/live2d.qpk': createQpkBundle(runtimeManifest, new Map()),
    })
    engine.use(new Live2DPlugin({ defaultPhysics: false }))
    await engine.init()
    await engine.loadRuntimePackage('live2d.qpk')
    // Every step may get a new facade, so nothing may depend on its identity.
    const stepEngine = () => engine.getRuntimePackageEngine('runtime.live2d')

    const shown = await showLive2DWithEngine(stepEngine(), 'guest', 'live2d/guest/guest.model3.json')
    expect(shown).toMatchObject({ physics: false, contentPackageId: 'runtime.live2d' })

    const settled: string[] = []
    const first = playLive2DMotionWithEngine(stepEngine(), 'guest', 'Wave', { wait: true }).then(() => settled.push('Wave'))
    await expect.poll(() => getLive2DProjection(engine).instances.guest.motion?.group).toBe('Wave')
    expect(settled).toEqual([])

    const second = playLive2DMotionWithEngine(stepEngine(), 'guest', 'Bow', { wait: true }).then(() => settled.push('Bow'))
    await expect.poll(() => settled).toEqual(['Wave'])

    const { playbackId } = getLive2DProjection(engine).instances.guest.motion!
    await emitLive2DRenderToLogic(engine.getPipeline(), Live2DRenderToLogicEvents.MOTION_ENDED, {
      targetKind: 'instance',
      targetId: 'guest',
      playbackId,
      group: 'Bow',
      index: 0,
    })
    await expect.poll(() => settled).toEqual(['Wave', 'Bow'])
    await Promise.all([first, second])
    expect(getLive2DProjection(engine).instances.guest.motion).toBeUndefined()
  })

  it('registers animation adapter and projects live2dInstance tracks', async () => {
    const engine = createEngine()
    engine.use(new AnimationPlugin())
    engine.use(new Live2DPlugin())
    await engine.init()

    await showLive2DWithEngine(engine, 'mascot', 'live2d/mascot/mascot.model3.json', { x: 100, y: 200 })

    await playTimelineWithEngine(engine, {
      duration: 1000,
      tracks: [
        {
          target: live2dInstanceTarget('mascot'),
          property: 'x',
          keyframes: [
            { at: 0, value: 100 },
            { at: 1000, value: 500 },
          ],
        },
      ],
    }, { wait: false })

    const active = engine.getViewState().animations
    const midpoint = projectLive2DInstance(
      getLive2DProjection(engine).instances.mascot,
      active,
      active[0].startedAt + 500,
    )
    expect(midpoint.x).toBeCloseTo(300, 1)
  })

  it('registers optional developer settings scope when SettingsPlugin is installed', async () => {
    const engine = createEngine()
    engine.use(new SettingsPlugin())
    engine.use(new Live2DPlugin({ defaultAutoBlink: false }))
    await engine.init()

    const settingsPlugin = engine.getPlugin('@quajs/plugin-settings') as SettingsPlugin
    expect(settingsPlugin.getDeveloperValues(LIVE2D_SETTINGS_SCOPE)).toEqual(expect.objectContaining({
      defaultAutoBlink: false,
      defaultAutoBreath: true,
      defaultPhysics: true,
      defaultLipSync: true,
    }))
  })

  it('parses model3.json manifests and validates relative asset paths', () => {
    const manifest = parseLive2DModel3Manifest({
      Version: 3,
      FileReferences: {
        Moc: 'hiyori.moc3',
        Textures: ['hiyori.2048/texture_00.png', 'hiyori.2048/texture_01.png'],
        Physics: 'hiyori.physics3.json',
        Pose: 'hiyori.pose3.json',
        Expressions: [
          { Name: 'smile', File: 'expressions/smile.exp3.json' },
        ],
        Motions: {
          Idle: [{ File: 'motions/idle_01.motion3.json', FadeInTime: 0.4, FadeOutTime: 0.4 }],
        },
      },
      Groups: [
        { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
        { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
      ],
    })

    expect(manifest).toEqual({
      version: 3,
      moc: 'hiyori.moc3',
      textures: ['hiyori.2048/texture_00.png', 'hiyori.2048/texture_01.png'],
      physics: 'hiyori.physics3.json',
      pose: 'hiyori.pose3.json',
      expressions: { smile: 'expressions/smile.exp3.json' },
      motions: { Idle: [{ file: 'motions/idle_01.motion3.json', fadeInTime: 0.4, fadeOutTime: 0.4 }] },
      lipSyncParameterIds: ['ParamMouthOpenY'],
      eyeBlinkParameterIds: ['ParamEyeLOpen', 'ParamEyeROpen'],
    })

    expect(resolveModelRelativeAssetPath('live2d/hiyori/hiyori.model3.json', './motions/idle.motion3.json'))
      .toBe('live2d/hiyori/motions/idle.motion3.json')
    expect(resolveModelRelativeAssetPath('live2d/hiyori/hiyori.model3.json', '../shared/tex.png'))
      .toBe('live2d/shared/tex.png')
    expect(() => resolveModelRelativeAssetPath('live2d/hiyori/hiyori.model3.json', '../../../secret.json'))
      .toThrow('escapes base model directory')
    expect(() => resolveModelRelativeAssetPath('live2d/hiyori/hiyori.model3.json', '/abs/path.moc3'))
      .toThrow('Invalid Live2D asset path')
  })

  it('lowers Live2D QuaScript decorators with speaker fallback and asset hints', () => {
    const compiler = createLive2DDecoratorCompiler()

    const showResult = compiler.compile({
      decorator: { name: 'ShowLive2D', args: ['mascot', 'live2d/mascot/mascot.model3.json'] },
      context: { stepType: 'action' },
      mapping: live2dDecoratorMappings.ShowLive2D,
    })
    expect(showResult?.runtimeHelpers).toEqual(['showLive2DWithEngine'])
    expect(showResult?.assetHints).toEqual([{ type: 'characters', name: 'live2d/mascot/mascot.model3.json' }])

    const dialogueMotion = compiler.compile({
      decorator: { name: 'PlayLive2DMotion', args: ['TapBody'] },
      context: { stepType: 'dialogue', characterName: 'hiyori' },
      mapping: live2dDecoratorMappings.PlayLive2DMotion,
    })
    expect(dialogueMotion?.runtimeHelpers).toEqual(['playLive2DMotionWithEngine'])
    expect(dialogueMotion?.call?.arguments).toHaveLength(3)

    expect(() => compiler.compile({
      decorator: { name: 'BindCharacterLive2D', args: ['live2d/hiyori/hiyori.model3.json'] },
      context: { stepType: 'action' },
      mapping: live2dDecoratorMappings.BindCharacterLive2D,
    })).toThrow('outside dialogue lines')
  })
})

function createEngine(files: Record<string, Uint8Array> = {}): QuaEngine {
  const engine = new QuaEngine({
    assets: {
      endpoint: 'https://cdn.example.com',
      adapter: createMemoryAdapter(files),
    },
    store: {
      storage: {
        backend: MemoryBackend,
      },
    },
    saves: {
      preview: {
        defaults: {
          mode: 'disabled',
        },
      },
    },
    trustPolicy: {
      allowUnsignedInDevelopment: true,
    },
  })
  engines.push(engine)
  return engine
}

function createRuntimeBundleManifest(options: { id: string, version: string }): BundleManifest {
  return {
    version: '1.0.0',
    bundleName: options.id,
    buildNumber: '1',
    created: new Date().toISOString(),
    size: 0,
    bundleKind: 'runtime-package',
    runtimePackage: {
      id: options.id,
      version: options.version,
      entry: 'scripts/entry.js',
    },
    assets: {},
  }
}

function createMemoryAdapter(files: Record<string, Uint8Array> = {}) {
  return {
    name: 'live2d-plugin-test-memory',
    storage: {
      async open() {},
      async close() {},
      async getAsset() { return undefined },
      async storeAsset() {},
      async storeAssets() {},
      async findAssets() { return [] },
      async getAssetWithLocaleFallback() { return undefined },
      async deleteAssetsByBundle() { return 0 },
      async storeBundle() {},
      async getBundle() { return undefined },
      async getAllBundles() { return [] },
      async deleteBundle() {},
      async clearAll() {},
      async getDatabaseSize() { return 0 },
      async cleanupAssets() { return 0 },
      async getCacheStats() {
        return {
          totalAssets: 0,
          totalBundles: 0,
          totalSize: 0,
          oldestAsset: null,
          newestAsset: null,
        }
      },
    },
    fetcher: {
      async fetchBytes(url: string) {
        const bytes = files[url]
        if (!bytes) {
          throw new Error(`No test asset file registered: ${url}`)
        }
        return bytes
      },
    },
    crypto: {
      async sha256() {
        return ''
      },
    },
  }
}

function createQpkBundle(manifest: BundleManifest, files: Map<string, Uint8Array>): Uint8Array {
  const utf8 = (text: string) => new TextEncoder().encode(text)
  const entries = Array.from(files.entries()).map(([path, data]) => {
    const pathBytes = utf8(path)
    const entry = new Uint8Array(4 + pathBytes.byteLength + 4 + data.byteLength)
    const view = new DataView(entry.buffer)
    view.setUint32(0, pathBytes.byteLength, true)
    entry.set(pathBytes, 4)
    view.setUint32(4 + pathBytes.byteLength, data.byteLength, true)
    entry.set(data, 4 + pathBytes.byteLength + 4)
    return entry
  })
  const totalData = entries.reduce((sum, entry) => sum + entry.byteLength, 0)
  const dataSection = new Uint8Array(totalData)
  let offset = 0
  for (const entry of entries) {
    dataSection.set(entry, offset)
    offset += entry.byteLength
  }
  const manifestBytes = utf8(JSON.stringify(manifest))
  const headerSize = 32
  const bytes = new Uint8Array(headerSize + dataSection.byteLength + manifestBytes.byteLength)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x51504B00, false)
  view.setUint32(4, 1, true)
  view.setUint32(8, 0, true)
  view.setUint32(12, headerSize, true)
  view.setUint32(16, headerSize + dataSection.byteLength, true)
  view.setUint32(20, 0, true)
  view.setUint32(24, manifestBytes.byteLength, true)
  view.setUint32(28, 0, true)
  bytes.set(dataSection, headerSize)
  bytes.set(manifestBytes, headerSize + dataSection.byteLength)
  return bytes
}
