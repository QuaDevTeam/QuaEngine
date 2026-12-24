import type { AssetRuntimeAdapter, BundleManifest } from '@quajs/assets'
import type { EngineConfig, EngineContext, EnginePlugin, GameStep, RuntimeModuleLoader } from '../src/index'
import { MemoryAssetStorage } from '@quajs/assets'
import { MemoryBackend } from '@quajs/store'
import { afterEach } from 'vitest'
import { QuaEngine } from '../src/index'

export type RuntimePackage = NonNullable<BundleManifest['runtimePackage']>

/** Creates engines that are destroyed after each test. */
export function useEngines() {
  const engines: QuaEngine[] = []

  afterEach(async () => {
    while (engines.length > 0)
      await engines.pop()?.destroy().catch(() => {})
    QuaEngine.resetInstance()
  })

  return {
    async createEngine(loader: RuntimeModuleLoader = {}, config: Partial<EngineConfig> = {}): Promise<QuaEngine> {
      const engine = new QuaEngine({
        assets: { adapter: createAdapter() },
        store: { storage: { backend: MemoryBackend } },
        saves: { preview: { defaults: { mode: 'disabled' } } },
        trustPolicy: { allowUnsignedInDevelopment: true },
        runtimeModuleLoader: loader,
        ...config,
      })
      engines.push(engine)
      await engine.init()
      return engine
    },
  }
}

export function createGate(): { promise: Promise<void>, open: () => void } {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

export async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition())
      return
    await new Promise(resolve => setTimeout(resolve, 1))
  }
  throw new Error('Condition was not reached.')
}

export function line(id: string, before?: (ctx: Parameters<GameStep['run']>[0]) => Promise<void>, requiredRuntimePackages?: string[]): GameStep {
  return {
    uuid: id,
    ...(requiredRuntimePackages ? { metadata: { requiredRuntimePackages } } : {}),
    run: async (ctx) => {
      await ctx.engine.showDialogue({ text: id })
      await before?.(ctx)
    },
  }
}

export function targets(engine: QuaEngine): string[] {
  return engine.getRollbackTargets().map(target => target.stepId)
}

export function packageState(engine: QuaEngine, packageId: string): string | undefined {
  return engine.getRuntimePackages().find(item => item.id === packageId)?.state
}

export function plugin(name: string, init: (ctx: EngineContext) => void | Promise<void>): { default: EnginePlugin } {
  return { default: { name, init } }
}

export function enginePlugin(id: string, version = '1.0.0'): NonNullable<RuntimePackage['plugins']>[number] {
  return { id, version, kind: 'engine', assetName: `${id}.js` }
}

export function migration(packageId: string): NonNullable<RuntimePackage['storeMigrations']>[number] {
  return { id: `${packageId}.migration`, version: '1', scope: 'runtime', assetName: 'migrate.js' }
}

export function createAdapter(): AssetRuntimeAdapter {
  return {
    name: 'runtime-package-state-test',
    storage: new MemoryAssetStorage(),
    fetcher: {
      fetchBytes: async (url: string) => {
        throw new Error(`Not found: ${url}`)
      },
    },
    crypto: {
      sha256: async (data) => {
        const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      },
    },
  }
}

export function createPackage(id: string, runtimePackage: Partial<RuntimePackage> = {}, bundleVersion = 1): Uint8Array {
  const version = runtimePackage.version || '1.0.0'
  const manifest = new TextEncoder().encode(JSON.stringify({
    name: id,
    version,
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion,
    buildNumber: `b${bundleVersion}`,
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    runtimePackage: { id, version, ...runtimePackage },
  }))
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
