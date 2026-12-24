/** A small game that streams generated packages while it runs. `runtime-package-smoke.mjs` plays it. */
import type { RuntimePackageRegistryEntry } from '@quajs/engine'
import { createWebAssetsAdapter, createWebAssetStorage } from '@quajs/assets-web'
import * as characterModule from '@quajs/character'
import * as engineModule from '@quajs/engine'
import { QuaEngine } from '@quajs/engine'
import * as animationModule from '@quajs/plugin-animation'
import { AnimationPlugin } from '@quajs/plugin-animation'
import * as backgroundModule from '@quajs/plugin-background'
import { BackgroundPlugin, setBackgroundWithEngine } from '@quajs/plugin-background'
import { QuaWebDomRenderer } from '@quajs/renderer-web'
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'
import {
  createWebRuntimeModuleLoader,
  createWebRuntimeRendererPluginLoader,
  createWebRuntimeTrustPolicy,
} from '@quajs/security-web'
import { createWebStoreStorage } from '@quajs/store-web'

const sharedModules = {
  '@quajs/character': characterModule,
  '@quajs/engine': engineModule,
  '@quajs/plugin-animation': animationModule,
  '@quajs/plugin-background': backgroundModule,
}
const { publicKey } = await fetch('/stream/trust.json').then(response => response.json())
async function download(file: string) {
  const response = await fetch(`/stream/${file}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Which file the package server offers for a package. */
const catalog: Record<string, string> = {}

const engine = new QuaEngine({
  isolated: true,
  assets: { appVersion: '1.0.0', endpoint: '/stream', adapter: createWebAssetsAdapter({ storage: createWebAssetStorage({ databaseName: 'smoke-assets' }) }) },
  store: { storage: createWebStoreStorage({ dbName: 'smoke-saves' }) },
  saves: { preview: { defaults: { mode: 'disabled' } } },
  trustPolicy: createWebRuntimeTrustPolicy({ keys: [{ id: 'smoke', key: publicKey }], requireSignature: true }),
  runtimeModuleLoader: createWebRuntimeModuleLoader({ allowBlobFallback: true, sharedModules }),
  runtimePackageRegistry: {
    resolvePackage: async (id: string): Promise<RuntimePackageRegistryEntry | undefined> =>
      catalog[id] ? { source: await download(catalog[id]) } as RuntimePackageRegistryEntry : undefined,
  },
})
await engine.use(new AnimationPlugin())
await engine.use(new BackgroundPlugin())
await engine.init()
const assets = engine.getAssets()
await assets.loadBundle('base.qpk')

const errors: string[] = []
engine.getPipeline().on('render/error', context => void errors.push(JSON.stringify(context.event.payload)))
const renderer = new QuaWebDomRenderer({
  container: document.querySelector('#app')!,
  pipeline: engine.getPipeline(),
  assets,
  initialView: engine.getViewState(),
  plugins: createVisualNovelWebRendererPlugins(),
  runtimePluginLoader: createWebRuntimeRendererPluginLoader({ assets, allowBlobFallback: true, sharedModules }),
})
await renderer.mount()

const say = (uuid: string, text: string) => engine.dialogue([{ uuid, run: async ctx => await ctx.engine.showDialogue({ text }) }])
await setBackgroundWithEngine(engine, 'room.png')
await say('home', 'A quiet evening at home.')

const smoke = {
  catalog,
  engine,
  errors,
  say,
  load: async (file: string) => await engine.loadRuntimePackageFromBytes(await download(file), file),
  upgrade: async (id: string, file: string) => await engine.upgradeRuntimePackage(id, await download(file)),
}
Object.assign(globalThis, { smoke })
export type Smoke = typeof smoke
