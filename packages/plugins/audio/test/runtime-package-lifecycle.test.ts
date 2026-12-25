import type { AssetRuntimeAdapter, BundleManifest } from '@quajs/assets'
import type { EngineContext, QuaEngineInterface } from '@quajs/engine'
import type { AudioPluginOptions } from '../src'
import { MemoryAssetStorage } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { getSettingsPlayerValues, getSettingsProjection, registerSettingsScope, SettingsPlugin, updatePlayerSettingsWithEngine } from '@quajs/plugin-settings'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AudioPlugin,
  defineAudioEffectsWithEngine,
  emitAudioRenderToLogic,
  getAudioProjection,
  playAmbientWithEngine,
  playBGMWithEngine,
  playSFXWithEngine,
  setAudioGainWithEngine,
} from '../src'

const PACKAGE_ID = 'gen.harbor'

/** A package can stop without leaving the game: disabled, quarantined, dormant or replaced. */
describe('audio and settings of a runtime package that stops running', () => {
  const engines: QuaEngine[] = []
  let failingVersion: string | undefined

  afterEach(async () => {
    failingVersion = undefined
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  async function createEngine(options: { settings?: boolean, hostAmbient?: boolean, audio?: AudioPluginOptions } = {}): Promise<QuaEngine> {
    const engine = new QuaEngine({
      assets: { adapter: createAdapter() },
      store: { storage: { backend: MemoryBackend } },
      trustPolicy: { allowUnsignedInDevelopment: true },
      runtimeModuleLoader: {
        loadEnginePluginModule: async record => ({
          default: {
            name: 'harbor',
            init: async (ctx: EngineContext) => {
              if (options.settings !== false)
                registerHarborSettings(ctx.engine)
              defineAudioEffectsWithEngine(ctx.engine, PACKAGE_ID, { foghorn: { steps: [{ type: 'lowpass', frequency: 400 }] } })
              await playBGMWithEngine(ctx.engine, `harbor-${record.version}.ogg`, { id: 'harbor', effect: 'foghorn' })
              if (record.version === failingVersion)
                throw new Error('activation failed')
            },
          },
        }),
      },
    })
    engines.push(engine)
    if (options.settings !== false)
      engine.use(new SettingsPlugin({ builtin: false }))
    engine.use(new AudioPlugin(options.audio))
    await engine.init()
    if (options.hostAmbient !== false)
      await playAmbientWithEngine(engine, 'rain.ogg', { id: 'rain' })
    return engine
  }

  it('stops only the package\'s music when it is quarantined, and recovers with its settings', async () => {
    const engine = await createEngine()
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')
    expect(getAudioProjection(engine).bgm?.assetKey).toBe('harbor-1.0.0.ogg')
    await updatePlayerSettingsWithEngine(engine, 'harbor', { waves: 0.2 })

    await engine.quarantineRuntimePackage(PACKAGE_ID, 'test', new Error('crashed'))
    expect(getAudioProjection(engine).bgm).toBeUndefined()
    expect(getAudioProjection(engine).ambients.map(track => track.id)).toEqual(['rain'])
    expect(getSettingsProjection(engine)?.scopes.harbor).toBeUndefined()

    await engine.recoverFromFaultedPackage(PACKAGE_ID)
    expect(packageState(engine)).toBe('active')
    expect(getSettingsPlayerValues(engine, 'harbor')).toEqual({ waves: 0.2 })
  })

  it('keeps the player\'s gains and unlocked audio when the package whose story is playing is quarantined', async () => {
    const engine = await createEngine({ settings: false, hostAmbient: false })
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')
    await engine.setStoryPoint({ sceneId: 'pier', stepId: 'pier-1', contentPackageId: PACKAGE_ID })
    await emitAudioRenderToLogic(engine.getPipeline(), 'audio/unlocked', {})
    await setAudioGainWithEngine(engine, 'master', -60)

    await engine.quarantineRuntimePackage(PACKAGE_ID, 'test', new Error('crashed'))

    expect(getAudioProjection(engine)).toMatchObject({ unlocked: true, requiredRuntimePackages: [] })
    expect(getAudioProjection(engine).buses.master.gainDb).toBe(-60)
  })

  it('applies the plugin\'s SFX limits to the engine facade a package step receives', async () => {
    const engine = await createEngine({ settings: false, hostAmbient: false, audio: { maxConcurrentSfxPerAsset: 1 } })
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')

    // Every step may get a new facade, so nothing may depend on its identity.
    await playSFXWithEngine(engine.getRuntimePackageEngine(PACKAGE_ID), 'gull.ogg', { id: 'gull-1' })
    await playSFXWithEngine(engine.getRuntimePackageEngine(PACKAGE_ID), 'gull.ogg', { id: 'gull-2' })

    expect(getAudioProjection(engine).sfx).toMatchObject([{ id: 'gull-2', contentPackageId: PACKAGE_ID }])
  })

  it('offers a package\'s live effects to its own content, and only while it runs', async () => {
    const engine = await createEngine({ settings: false })
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')
    expect(getAudioProjection(engine).bgm?.effects?.[0].name).toBe('foghorn')
    const facade = engine.getRuntimePackageEngine(PACKAGE_ID)
    await playSFXWithEngine(facade, 'gull.ogg', { id: 'gull', effect: 'foghorn' })
    await expect(playSFXWithEngine(engine, 'bell.ogg', { effect: 'foghorn' })).rejects.toThrow('Unknown live audio effect "foghorn"')

    await engine.quarantineRuntimePackage(PACKAGE_ID, 'test', new Error('crashed'))
    expect(getAudioProjection(engine).ambients[0]?.effects).toBeUndefined()
    await expect(playSFXWithEngine(facade, 'gull.ogg', { effect: 'foghorn' })).rejects.toThrow()
  })

  it('upgrades a package with settings and keeps the player\'s values', async () => {
    const engine = await createEngine()
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')
    await updatePlayerSettingsWithEngine(engine, 'harbor', { waves: 0.2 })

    await engine.upgradeRuntimePackage(PACKAGE_ID, createPackage('2.0.0', 2))

    expect(engine.getRuntimePackages()[0]).toMatchObject({ state: 'active', version: '2.0.0' })
    expect(getAudioProjection(engine).bgm?.assetKey).toBe('harbor-2.0.0.ogg')
    expect(getSettingsPlayerValues(engine, 'harbor')).toEqual({ waves: 0.2 })
  })

  it('returns to the previous version when an upgrade fails, and can upgrade again', async () => {
    const engine = await createEngine()
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')

    failingVersion = '2.0.0'
    await expect(engine.upgradeRuntimePackage(PACKAGE_ID, createPackage('2.0.0', 2))).rejects.toThrow('activation failed')
    expect(engine.getRuntimePackages()[0]).toMatchObject({ state: 'active', version: '1.0.0' })
    expect(getAudioProjection(engine).bgm?.assetKey).toBe('harbor-1.0.0.ogg')
    expect(getSettingsProjection(engine)?.scopes.harbor).toBeDefined()

    failingVersion = undefined
    await engine.upgradeRuntimePackage(PACKAGE_ID, createPackage('2.0.0', 2))
    expect(engine.getRuntimePackages()[0]).toMatchObject({ state: 'active', version: '2.0.0' })
  })

  it('leaves nothing behind when activation fails, so a retry works', async () => {
    const engine = await createEngine()
    failingVersion = '1.0.0'
    await expect(engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')).rejects.toThrow('activation failed')
    expect(getAudioProjection(engine).bgm).toBeUndefined()
    expect(getSettingsProjection(engine)?.scopes.harbor).toBeUndefined()

    failingVersion = undefined
    await engine.loadRuntimePackageFromBytes(createPackage('1.0.0'), 'harbor.qpk')
    expect(packageState(engine)).toBe('active')
  })
})

function registerHarborSettings(engine: QuaEngineInterface): void {
  registerSettingsScope(engine, {
    scope: 'harbor',
    player: {
      schema: { type: 'object', additionalProperties: false, properties: { waves: { type: 'number', minimum: 0, maximum: 1 } } },
      defaults: { waves: 1 },
    },
  })
}

function packageState(engine: QuaEngine): string | undefined {
  return engine.getRuntimePackages().find(item => item.id === PACKAGE_ID)?.state
}

function createAdapter(): AssetRuntimeAdapter {
  return {
    name: 'audio-runtime-package-test',
    storage: new MemoryAssetStorage(),
    crypto: {
      sha256: async (data) => {
        const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      },
    },
  }
}

function createPackage(version: string, bundleVersion = 1): Uint8Array {
  const manifest = new TextEncoder().encode(JSON.stringify({
    name: PACKAGE_ID,
    version,
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion,
    buildNumber: `b${bundleVersion}`,
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    runtimePackage: { id: PACKAGE_ID, version, plugins: [{ id: 'harbor', version, kind: 'engine', assetName: 'harbor.js' }] },
  } as unknown as BundleManifest))
  const bytes = new Uint8Array(32 + manifest.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x51504B00, false)
  view.setUint32(4, 1, true)
  view.setUint32(12, 32, true)
  view.setBigUint64(16, 32n, true)
  view.setBigUint64(24, BigInt(manifest.length), true)
  bytes.set(manifest, 32)
  return bytes
}
