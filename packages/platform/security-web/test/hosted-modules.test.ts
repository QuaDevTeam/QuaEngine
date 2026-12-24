import type { DynamicBundleRecord, QuaAssets } from '@quajs/assets'
import { registerHooks } from 'node:module'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWebRuntimeModuleLoader, createWebRuntimeRendererPluginLoader } from '../src/index'

describe('modules served by the site of the game', () => {
  const origin = 'https://game.test'
  let site: Record<string, string> = {}
  let requests: string[] = []
  let scenario = 0

  // Node imports no https URLs on its own, so this plays the browser asking the site.
  const hooks = registerHooks({
    resolve: (specifier, context, next) => {
      const url = context.parentURL?.startsWith(origin) || specifier.startsWith(origin) ? new URL(specifier, context.parentURL).href : undefined
      return url ? { url, format: 'module', shortCircuit: true } : next(specifier, context)
    },
    load: (url, context, next) => url.startsWith(origin)
      ? { format: 'module', source: site[new URL(url).pathname]!, shortCircuit: true }
      : next(url, context),
  })

  let folder: string
  beforeEach(() => {
    folder = `/packs/${++scenario}`
    site = {}
    requests = []
    vi.stubGlobal('location', new URL(`${origin}/play/`))
    vi.stubGlobal('fetch', async (url: string) => {
      requests.push(new URL(url).pathname)
      const body = site[new URL(url).pathname]
      return body === undefined ? new Response('', { status: 404 }) : new Response(body)
    })
  })
  afterEach(() => vi.unstubAllGlobals())
  afterAll(() => hooks.deregister())

  const files = {
    'lib/price.js': 'export const price = 7;',
    'shop.js': 'import { price } from "./lib/price.js"; export default () => [{ uuid: "shop", price }]; export const later = () => import("./lib/later.js");',
    'lib/later.js': 'export const later = true;',
  }
  const publish = (published: Record<string, string>) => {
    for (const [name, code] of Object.entries(published))
      site[`${folder}/${name}`] = code
  }
  const createPackage = (packaged: Record<string, string>, version = '1.0.0') => {
    const runtimePackage = { id: 'shop', version }
    const assets = {
      getAsset: async (_type: string, name: string) => {
        if (packaged[name] === undefined)
          throw new Error(`Missing ${name}`)
        return { data: new TextEncoder().encode(packaged[name]) }
      },
      getBundleManifest: async () => ({ bundleVersion: 1, buildNumber: version, runtimePackage }),
    } as unknown as QuaAssets
    return { assets, bundle: { bundleName: 'shop' } as DynamicBundleRecord, package: runtimePackage }
  }
  const load = async (ctx: ReturnType<typeof createPackage>, record: { assetName?: string } = { assetName: 'shop.js' }, loader = createWebRuntimeModuleLoader()) =>
    await loader.loadUiSurfaceModule!({ id: 'shop', module: `${folder}/shop.js`, ...record } as any, ctx) as any

  it('run when they are the files of the package', async () => {
    publish(files)
    const loader = createWebRuntimeModuleLoader()
    const ctx = createPackage(files)
    const module = await load(ctx, undefined, loader)
    expect(module.default()).toEqual([{ uuid: 'shop', price: 7 }])
    expect(await module.later()).toMatchObject({ later: true })
    expect(requests.sort()).toEqual(['lib/later.js', 'lib/price.js', 'shop.js'].map(name => `${folder}/${name}`))

    await load(ctx, undefined, loader)
    expect(requests).toHaveLength(3)
  })

  it.each([
    ['the module itself', { 'shop.js': 'export default () => [];' }],
    ['a file it imports', { 'lib/price.js': 'export const price = 0;' }],
    ['a file it imports later', { 'lib/later.js': 'export const later = false;' }],
  ])('are refused when the site changed %s', async (_what, changed) => {
    publish({ ...files, ...changed })
    await expect(load(createPackage(files))).rejects.toThrow(`differs from "${Object.keys(changed)[0]}" in package "shop@1.0.0"`)
  })

  it('are refused when the site or the package has no such file', async () => {
    publish({ 'shop.js': files['shop.js'] })
    await expect(load(createPackage(files))).rejects.toThrow('HTTP 404')
    await expect(load(createPackage({}))).rejects.toThrow('Missing shop.js')
    await expect(load(createPackage(files), {})).rejects.toThrow('needs an assetName')
  })

  it('are refused when a new version reuses the URL of code that already ran', async () => {
    publish(files)
    await load(createPackage(files))

    const next = { ...files, 'lib/price.js': 'export const price = 9;' }
    publish(next)
    await expect(load(createPackage(next, '1.1.0'))).rejects.toThrow('already ran with other code')
  })

  it('are checked for renderer plugins too', async () => {
    const plugin = { 'shop.js': 'export default { name: "shop-view" };' }
    publish(plugin)
    const create = (packaged: Record<string, string>) => createWebRuntimeRendererPluginLoader({ assets: createPackage(packaged).assets })
    const record = { id: 'shop-view', kind: 'renderer', assetName: 'shop.js', module: `${folder}/shop.js` }

    await expect(create({ 'shop.js': 'export default { name: "other" };' })(record, { packageId: 'shop' })).rejects.toThrow('differs from')
    expect((await create(plugin)(record, { packageId: 'shop' }))?.name).toBe('shop-view')
  })
})
