import type { BundleManifest } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { AnimationPlugin, playTimelineWithEngine } from '@quajs/plugin-animation'
import { SettingsPlugin } from '@quajs/plugin-settings'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bindCharacterSpineWithEngine,
  clearSpineTrackWithEngine,
  clearSpineWithEngine,
  emitSpineRenderToLogic,
  getSpineProjection,
  hideSpineWithEngine,
  inferSpineAtlasPath,
  parseSpineAtlasPages,
  playSpineAnimationWithEngine,
  removeSpineWithEngine,
  resolveCharacterSpineProjection,
  resolveSpineRelativeAssetPath,
  setSpineLipSyncWithEngine,
  setSpineSkinWithEngine,
  showSpineWithEngine,
  SPINE_PLUGIN_ID,
  SPINE_SETTINGS_SCOPE,
  SpinePlugin,
  SpineRenderToLogicEvents,
  unbindCharacterSpineWithEngine,
  updateSpineWithEngine,
} from '../src'
import { projectSpineInstance, spineInstanceTarget } from '../src/animation'
import { createSpineDecoratorCompiler, spineDecoratorMappings } from '../src/script-compiler'

const engines: QuaEngine[] = []

describe('@quajs/plugin-spine', () => {
  afterEach(async () => {
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  it('manages standalone stage instances, skins, tracks, and queues in engine state', async () => {
    const engine = createEngine()
    engine.use(new SpinePlugin())
    await engine.init()

    const shown = await showSpineWithEngine(engine, 'boss', 'spine/boss/boss.skel', {
      plane: 'scene',
      x: 1200,
      y: 720,
      scale: 1.1,
      skin: 'phase1',
      animation: 'idle',
    })

    expect(shown).toEqual(expect.objectContaining({
      id: 'boss',
      skeleton: 'spine/boss/boss.skel',
      atlas: 'spine/boss/boss.atlas',
      plane: 'scene',
      visible: true,
      skin: 'phase1',
      tracks: [expect.objectContaining({ trackIndex: 0, animation: 'idle', loop: true })],
    }))

    await updateSpineWithEngine(engine, 'boss', { x: 1320, opacity: 0.9 })
    await setSpineSkinWithEngine(engine, 'boss', ['armor', 'weapon-a'])
    await setSpineLipSyncWithEngine(engine, 'boss', { enabled: true, mode: 'audio', trackIndex: 2, animation: 'talk' })
    await playSpineAnimationWithEngine(engine, 'boss', 'attack', { trackIndex: 0, loop: false })
    await playSpineAnimationWithEngine(engine, 'boss', 'recover', { trackIndex: 0, queue: true, loop: true })
    await playSpineAnimationWithEngine(engine, 'boss', 'blink', { trackIndex: 1, loop: true, alpha: 0.8 })

    let projection = getSpineProjection(engine)
    expect(projection.instances.boss).toEqual(expect.objectContaining({
      x: 1320,
      opacity: 0.9,
      skin: undefined,
      skins: ['armor', 'weapon-a'],
      tracks: [
        expect.objectContaining({
          trackIndex: 0,
          animation: 'attack',
          loop: false,
          queue: [expect.objectContaining({ animation: 'recover', loop: true })],
        }),
        expect.objectContaining({
          trackIndex: 1,
          animation: 'blink',
          loop: true,
          alpha: 0.8,
        }),
      ],
    }))

    await clearSpineTrackWithEngine(engine, 'boss', 1)
    expect(getSpineProjection(engine).instances.boss.tracks).toHaveLength(1)

    await hideSpineWithEngine(engine, 'boss')
    expect(getSpineProjection(engine).instances.boss.visible).toBe(false)

    await removeSpineWithEngine(engine, 'boss')
    projection = getSpineProjection(engine)
    expect(projection.instances.boss).toBeUndefined()
    expect(engine.getPluginProjection(SPINE_PLUGIN_ID)).toBeUndefined()
  })

  it('binds characters and merges character.metadata.spine with expressionMap resolution', async () => {
    const engine = createEngine()
    engine.use(new SpinePlugin())
    await engine.init()

    await engine.showCharacter({
      id: 'spineboy',
      name: 'Spineboy',
      visible: true,
      expression: 'battle',
      metadata: {
        spine: {
          skeleton: 'spine/spineboy/spineboy-pro.skel',
          scale: 0.9,
          expressionMap: {
            battle: {
              skin: 'combat',
              animation: 'aim',
              trackIndex: 1,
              loop: true,
            },
          },
        },
      },
    })

    const resolvedFromMetadata = resolveCharacterSpineProjection(
      engine.getViewState().characters[0],
      getSpineProjection(engine),
    )
    expect(resolvedFromMetadata).toEqual(expect.objectContaining({
      characterId: 'spineboy',
      skeleton: 'spine/spineboy/spineboy-pro.skel',
      atlas: 'spine/spineboy/spineboy-pro.atlas',
      skin: 'combat',
      tracks: [expect.objectContaining({ trackIndex: 1, animation: 'aim', loop: true })],
    }))

    await bindCharacterSpineWithEngine(engine, 'spineboy', {
      animation: 'idle',
      offsetY: -12,
      expressionMap: {
        battle: {
          skins: ['combat', 'visor'],
          animation: 'roar',
          trackIndex: 1,
        },
      },
    })

    const resolvedWithBinding = resolveCharacterSpineProjection(
      engine.getViewState().characters[0],
      getSpineProjection(engine),
    )
    expect(resolvedWithBinding).toEqual(expect.objectContaining({
      characterId: 'spineboy',
      offsetY: -12,
      skins: ['combat', 'visor'],
      tracks: [
        expect.objectContaining({ trackIndex: 0, animation: 'idle', loop: true }),
        expect.objectContaining({ trackIndex: 1, animation: 'roar', loop: false }),
      ],
    }))

    await unbindCharacterSpineWithEngine(engine, 'spineboy')
    expect(getSpineProjection(engine).characters.spineboy).toBeUndefined()
  })

  it('plays animations with wait=true and promotes queued tracks upon ANIMATION_ENDED', async () => {
    const engine = createEngine()
    engine.use(new SpinePlugin())
    await engine.init()

    await showSpineWithEngine(engine, 'hero', 'spine/hero/hero.json')

    let settled = false
    const playPromise = playSpineAnimationWithEngine(engine, 'hero', 'jump', {
      trackIndex: 0,
      wait: true,
    }).then((entry) => {
      settled = true
      return entry
    })
    await playSpineAnimationWithEngine(engine, 'hero', 'idle', {
      trackIndex: 0,
      queue: true,
      loop: true,
    })

    await Promise.resolve()
    expect(settled).toBe(false)

    const track = getSpineProjection(engine).instances.hero.tracks[0]
    expect(track.animation).toBe('jump')

    await emitSpineRenderToLogic(engine.getPipeline(), SpineRenderToLogicEvents.ANIMATION_ENDED, {
      targetKind: 'instance',
      targetId: 'hero',
      playbackId: track.playbackId,
      trackIndex: 0,
      animation: 'jump',
    })

    const finished = await playPromise
    expect(finished.playbackId).toBe(track.playbackId)
    expect(getSpineProjection(engine).instances.hero.tracks[0]).toEqual(expect.objectContaining({
      trackIndex: 0,
      animation: 'idle',
      loop: true,
    }))
  })

  it('supports save, load, and rollback of Spine projections', async () => {
    const engine = createEngine()
    engine.use(new SpinePlugin())
    await engine.init()

    await engine.dialogue([
      {
        uuid: 'step-before',
        run: async (ctx) => {
          await showSpineWithEngine(ctx.engine, 'pet', 'spine/pet/pet.json', { x: 250, y: 780, skin: 'blue' })
          await ctx.engine.createRollbackAnchor('developer')
        },
      },
      {
        uuid: 'step-after',
        run: async (ctx) => {
          await updateSpineWithEngine(ctx.engine, 'pet', { x: 880, skin: 'red' })
          await bindCharacterSpineWithEngine(ctx.engine, 'mara', 'spine/mara/mara.skel')
        },
      },
    ])

    await engine.rollback('step-before')
    expect(getSpineProjection(engine).instances.pet).toEqual(expect.objectContaining({ x: 250, skin: 'blue' }))
    expect(getSpineProjection(engine).characters.mara).toBeUndefined()

    await engine.saveToSlot('slot-spine')
    await clearSpineWithEngine(engine)
    expect(engine.getPluginProjection(SPINE_PLUGIN_ID)).toBeUndefined()

    await engine.loadFromSlot('slot-spine', { force: true })
    expect(getSpineProjection(engine).instances.pet).toEqual(expect.objectContaining({
      id: 'pet',
      x: 250,
      skin: 'blue',
    }))
  })

  it('tracks runtime QPK provenance and enforces guarded unload and force eviction', async () => {
    const runtimeManifest = createRuntimeBundleManifest({
      id: 'runtime.spine',
      version: '1.0.0',
    })
    const engine = createEngine({
      'https://cdn.example.com/spine.qpk': createQpkBundle(runtimeManifest, new Map()),
    })
    engine.use(new SpinePlugin())
    await engine.init()
    await engine.loadRuntimePackage('spine.qpk')

    await bindCharacterSpineWithEngine(engine, 'baseChar', 'spine/base/base.skel')
    await engine.setStoryPoint({ stepId: 'runtime-step', contentPackageId: 'runtime.spine' })
    await showSpineWithEngine(engine, 'guest', 'spine/guest/guest.skel', { x: 960, y: 540 })
    await engine.setStoryPoint({ stepId: 'base-step' })

    const projection = getSpineProjection(engine)
    expect(projection.instances.guest.contentPackageId).toBe('runtime.spine')
    expect(projection.requiredRuntimePackages).toEqual(['runtime.spine'])
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(['runtime.spine'])

    await expect(engine.unloadRuntimePackage('runtime.spine')).rejects.toThrow('current view projection')

    await engine.unloadRuntimePackage('runtime.spine', { force: true })
    const afterUnload = getSpineProjection(engine)
    expect(afterUnload.instances.guest).toBeUndefined()
    expect(afterUnload.characters.baseChar).toEqual(expect.objectContaining({
      characterId: 'baseChar',
      skeleton: 'spine/base/base.skel',
    }))
    expect(afterUnload.requiredRuntimePackages).toEqual([])
  })

  it('shares plugin options and animation waits with the engine facade a package step receives', async () => {
    const runtimeManifest = createRuntimeBundleManifest({ id: 'runtime.spine', version: '1.0.0' })
    const engine = createEngine({
      'https://cdn.example.com/spine.qpk': createQpkBundle(runtimeManifest, new Map()),
    })
    engine.use(new SpinePlugin({ defaultPremultipliedAlpha: false }))
    await engine.init()
    await engine.loadRuntimePackage('spine.qpk')
    // Every step may get a new facade, so nothing may depend on its identity.
    const stepEngine = () => engine.getRuntimePackageEngine('runtime.spine')

    const shown = await showSpineWithEngine(stepEngine(), 'guest', 'spine/guest/guest.skel')
    expect(shown).toMatchObject({ premultipliedAlpha: false, contentPackageId: 'runtime.spine' })

    const settled: string[] = []
    const first = playSpineAnimationWithEngine(stepEngine(), 'guest', 'wave', { wait: true }).then(() => settled.push('wave'))
    await expect.poll(() => getSpineProjection(engine).instances.guest.tracks[0]?.animation).toBe('wave')
    expect(settled).toEqual([])

    const second = playSpineAnimationWithEngine(stepEngine(), 'guest', 'bow', { wait: true }).then(() => settled.push('bow'))
    await expect.poll(() => settled).toEqual(['wave'])

    const { playbackId } = getSpineProjection(engine).instances.guest.tracks[0]
    await emitSpineRenderToLogic(engine.getPipeline(), SpineRenderToLogicEvents.ANIMATION_ENDED, {
      targetKind: 'instance',
      targetId: 'guest',
      playbackId,
      trackIndex: 0,
      animation: 'bow',
    })
    await expect.poll(() => settled).toEqual(['wave', 'bow'])
    await Promise.all([first, second])
  })

  it('registers animation adapter and projects spineInstance tracks', async () => {
    const engine = createEngine()
    engine.use(new AnimationPlugin())
    engine.use(new SpinePlugin())
    await engine.init()

    await showSpineWithEngine(engine, 'boss', 'spine/boss/boss.skel', { x: 100, y: 200 })

    await playTimelineWithEngine(engine, {
      duration: 1000,
      tracks: [
        {
          target: spineInstanceTarget('boss'),
          property: 'y',
          keyframes: [
            { at: 0, value: 200 },
            { at: 1000, value: 600 },
          ],
        },
      ],
    }, { wait: false })

    const active = engine.getViewState().animations
    const midpoint = projectSpineInstance(
      getSpineProjection(engine).instances.boss,
      active,
      active[0].startedAt + 500,
    )
    expect(midpoint.y).toBeCloseTo(400, 1)
  })

  it('registers optional developer settings scope when SettingsPlugin is installed', async () => {
    const engine = createEngine()
    engine.use(new SettingsPlugin())
    engine.use(new SpinePlugin({ defaultMix: 0.35, defaultPremultipliedAlpha: false }))
    await engine.init()

    const settingsPlugin = engine.getPlugin('@quajs/plugin-settings') as SettingsPlugin
    expect(settingsPlugin.getDeveloperValues(SPINE_SETTINGS_SCOPE)).toEqual(expect.objectContaining({
      defaultMix: 0.35,
      defaultTimeScale: 1,
      defaultPremultipliedAlpha: false,
      defaultLipSync: true,
    }))
  })

  it('infers atlas paths, parses Spine 3/4 atlas pages, and validates relative paths', () => {
    expect(inferSpineAtlasPath('spine/hero/hero-pro.skel')).toBe('spine/hero/hero-pro.atlas')
    expect(inferSpineAtlasPath('spine/hero/hero.json')).toBe('spine/hero/hero.atlas')

    const atlasText = [
      '',
      'hero.png',
      'size: 2048, 1024',
      'format: RGBA8888',
      'filter: Linear, Linear',
      'repeat: none',
      'head',
      '  bounds: 10, 10, 128, 128',
      '',
      'pages/hero_2.png',
      'size: 1024, 1024',
      'pma: true',
      'sword',
      '  rotate: 90',
    ].join('\n')

    expect(parseSpineAtlasPages(atlasText)).toEqual(['hero.png', 'pages/hero_2.png'])
    expect(resolveSpineRelativeAssetPath('spine/hero/hero.atlas', 'pages/hero_2.png'))
      .toBe('spine/hero/pages/hero_2.png')
    expect(() => resolveSpineRelativeAssetPath('spine/hero/hero.atlas', '../../../outside.png'))
      .toThrow('escapes base directory')
  })

  it('lowers Spine QuaScript decorators with speaker fallback and asset hints', () => {
    const compiler = createSpineDecoratorCompiler()

    const showResult = compiler.compile({
      decorator: { name: 'ShowSpine', args: ['boss', 'spine/boss/boss.skel'] },
      context: { stepType: 'action' },
      mapping: spineDecoratorMappings.ShowSpine,
    })
    expect(showResult?.runtimeHelpers).toEqual(['showSpineWithEngine'])
    expect(showResult?.assetHints).toEqual([
      { type: 'characters', name: 'spine/boss/boss.skel' },
      { type: 'characters', name: 'spine/boss/boss.atlas' },
    ])

    const dialoguePlay = compiler.compile({
      decorator: { name: 'PlaySpineAnimation', args: ['wave'] },
      context: { stepType: 'dialogue', characterName: 'spineboy' },
      mapping: spineDecoratorMappings.PlaySpineAnimation,
    })
    expect(dialoguePlay?.runtimeHelpers).toEqual(['playSpineAnimationWithEngine'])
    expect(dialoguePlay?.call?.arguments).toHaveLength(3)

    const clearSpeakerTrack = compiler.compile({
      decorator: { name: 'ClearSpineTrack', args: [1] },
      context: { stepType: 'dialogue', characterName: 'spineboy' },
      mapping: spineDecoratorMappings.ClearSpineTrack,
    })
    expect(clearSpeakerTrack?.runtimeHelpers).toEqual(['clearSpineTrackWithEngine'])
    expect(clearSpeakerTrack?.call?.arguments).toHaveLength(3)

    expect(() => compiler.compile({
      decorator: { name: 'SetSpineSkin', args: ['summer'] },
      context: { stepType: 'action' },
      mapping: spineDecoratorMappings.SetSpineSkin,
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
    name: 'spine-plugin-test-memory',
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
  setUint64(view, 16, headerSize + dataSection.byteLength)
  setUint64(view, 24, manifestBytes.byteLength)
  bytes.set(dataSection, headerSize)
  bytes.set(manifestBytes, headerSize + dataSection.byteLength)
  return bytes
}

function setUint64(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true)
  view.setUint32(offset + 4, Math.floor(value / 0x100000000), true)
}
