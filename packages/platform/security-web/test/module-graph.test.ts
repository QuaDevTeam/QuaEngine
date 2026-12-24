import type { DynamicBundleRecord, QuaAssets } from '@quajs/assets'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWebRuntimeModuleLoader, createWebRuntimeRendererPluginLoader } from '../src/index'

/** Node cannot import blob URLs, so object URLs become data URLs that stay distinct, as real blob URLs do. */
describe('runtime module graph', () => {
  const live = new Set<string>()
  let created = 0

  beforeEach(() => {
    live.clear()
    created = 0
    vi.stubGlobal('Blob', class {
      readonly code: string
      constructor(parts: string[]) { this.code = parts.join('') }
    })
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      const url = `data:text/javascript;base64,${Buffer.from((blob as unknown as { code: string }).code).toString('base64')}#${++created}`
      live.add(url)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => void live.delete(url))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const createPackage = (files: Record<string, string>, id = 'gen.shop', version = '1.0.0') => {
    const runtimePackage = { id, version }
    const assets = {
      getAsset: async (_type: string, name: string) => {
        if (files[name] === undefined)
          throw new Error(`Missing ${name}`)
        return { data: new TextEncoder().encode(files[name]) }
      },
      getBundleManifest: async () => ({ bundleVersion: 1, buildNumber: version, runtimePackage }),
    } as unknown as QuaAssets
    return { assets, bundle: { bundleName: id } as DynamicBundleRecord, package: runtimePackage }
  }

  const sharedState = {
    'lib/state.js': 'export const state = { gold: 0 };',
    'plugins/shop.js': 'import { state } from "../lib/state.js"; export default state;',
    'ui/shop.js': 'import { state } from "../lib/state.js"; export default () => state;',
  }

  for (const moduleUrlMode of ['blob-only', 'data-url'] as const) {
    it(`shares one instance of a common module between plugins and surfaces (${moduleUrlMode})`, async () => {
      const loader = createWebRuntimeModuleLoader({ moduleUrlMode })
      const load = async (ctx: ReturnType<typeof createPackage>) => ({
        plugin: (await loader.loadEnginePluginModule!({ id: 'shop', kind: 'engine', assetName: 'plugins/shop.js' }, ctx)).default as unknown as { gold: number },
        surface: (await loader.loadUiSurfaceModule!({ id: 'shop', assetName: 'ui/shop.js' }, ctx)).default as () => { gold: number },
      })

      const first = await load(createPackage(sharedState))
      first.plugin.gold = 500
      expect(first.surface()).toBe(first.plugin)

      const other = await load(createPackage(sharedState, 'gen.other'))
      expect(other.plugin.gold).toBe(0)
      const upgraded = await load(createPackage(sharedState, 'gen.shop', '1.1.0'))
      expect(upgraded.plugin.gold).toBe(0)
      loader.dispose()
    })
  }

  it('runs a module again after a failed import and keeps modules that already loaded', async () => {
    const loader = createWebRuntimeModuleLoader({ moduleUrlMode: 'blob-only' })
    const ctx = createPackage({
      ...sharedState,
      'ui/late.js': 'import { state } from "../lib/state.js"; if (!globalThis.quaTestReady) throw new Error("not ready"); export default () => state;',
    })
    const plugin = await loader.loadEnginePluginModule!({ id: 'shop', kind: 'engine', assetName: 'plugins/shop.js' }, ctx)
    const loadLate = () => loader.loadUiSurfaceModule!({ id: 'late', assetName: 'ui/late.js' }, ctx)

    await expect(loadLate()).rejects.toThrow('not ready')
    vi.stubGlobal('quaTestReady', true)
    expect(((await loadLate()).default as () => unknown)()).toBe(plugin.default)
    loader.dispose()
    expect(live.size).toBe(0)
  })

  it('releases object URLs once a bundle is unmounted', async () => {
    setFlagsFromString('--expose-gc')
    const collectGarbage = runInNewContext('gc') as () => void
    const loader = createWebRuntimeModuleLoader({ moduleUrlMode: 'blob-only' })
    const files = {
      'lazy.js': 'export const lazy = 1;',
      'main.js': 'export default () => import("./lazy.js");',
    }
    const mounted = createPackage(files, 'gen.kept')
    await loader.loadScriptModule!({ id: 'main', packageId: 'gen.kept', bundleName: 'gen.kept', assetName: 'main.js' }, mounted)
    const kept = live.size
    await (async () => {
      for (let version = 0; version < 3; version++)
        await loader.loadScriptModule!({ id: 'main', packageId: 'gen.shop', bundleName: 'gen.shop', assetName: 'main.js' }, createPackage(files, 'gen.shop', `1.${version}.0`))
    })()
    expect(live.size).toBe(kept * 4)

    await vi.waitFor(async () => {
      collectGarbage()
      await new Promise(resolve => setTimeout(resolve, 5))
      expect(live.size).toBe(kept)
    })
    expect(mounted.package.id).toBe('gen.kept')
    loader.dispose()
    expect(live.size).toBe(0)
  })

  it('releases the previous build of a renderer plugin package', async () => {
    const files = { 'plugins/view.js': 'export default { name: "view", lazy: () => import("./part.js") };', 'plugins/part.js': 'export {};' }
    let current = createPackage(files)
    const loader = createWebRuntimeRendererPluginLoader({
      moduleUrlMode: 'blob-only',
      assets: {
        getAsset: (...args: Parameters<QuaAssets['getAsset']>) => current.assets.getAsset(...args),
        getBundleManifest: (name: string) => current.assets.getBundleManifest(name),
      } as QuaAssets,
    })
    const load = () => loader({ id: 'view', kind: 'renderer', assetName: 'plugins/view.js' }, { packageId: 'gen.shop' })

    expect((await load())?.name).toBe('view')
    const size = live.size
    for (const version of ['1.1.0', '1.2.0']) {
      current = createPackage(files, 'gen.shop', version)
      await load()
      expect(live.size).toBe(size)
    }
    loader.dispose()
    expect(live.size).toBe(0)
  })
})
