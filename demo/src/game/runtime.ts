import type { BundleIdentity } from '@quajs/assets'
import type { PreviewCommand, PreviewCommandResult } from '@quajs/editor-core'
import { MemoryAssetStorage } from '@quajs/assets'
import { createViteDevAssetRuntime, createWebAssets, createWebAssetsAdapter, createWebAssetStorage } from '@quajs/assets-web'
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'
import { getWebAssetMemoryEntries, WebAssetUrlHandle } from '@quajs/renderer-web'
import {
  createWebRuntimeModuleLoader,
  createWebRuntimeRendererPluginLoader,
  createWebRuntimeTrustPolicy,
} from '@quajs/security-web'
import { createWebStoreStorage } from '@quajs/store-web'
import { DEMO_OPENING_ENABLED, GAME_TITLE, TITLE_BACKGROUND, TRUSTED_RUNTIME_KEYS } from './config'
import { createDemoEngineRuntime } from './runtime-shared'
import { createDemoSettingsStorage } from './settings-storage'

export async function createDemoRuntime() {
  const loading = new AssetLoadingPlugin()
  const storage = import.meta.env.PROD
    ? createWebAssetStorage({ databaseName: 'call-me-tomorrow-assets' })
    : new MemoryAssetStorage()
  const web = { databaseName: 'call-me-tomorrow-assets', storage }
  const assets = import.meta.env.DEV
    ? await createViteDevAssetRuntime({
        hmr: import.meta.hot,
        manifestUrl: `${import.meta.env.BASE_URL}@qua-assets/manifest.json`,
        assetBaseUrl: `${import.meta.env.BASE_URL}@qua-assets`,
        web,
      })
    : createWebAssets({
        web,
        endpoint: import.meta.env.BASE_URL,
        cacheSize: 256 * 1024 * 1024,
      })
  await assets.initialize()
  const trustPolicy = createWebRuntimeTrustPolicy({
    keys: TRUSTED_RUNTIME_KEYS,
    requireSignature: import.meta.env.PROD,
    allowUnsignedInDevelopment: true,
  })
  const runtimeModuleLoader = createWebRuntimeModuleLoader({
    allowBlobFallback: false,
    assets,
    moduleUrlMode: 'same-origin-with-blob-fallback',
  })
  const runtimePluginLoader = createWebRuntimeRendererPluginLoader({
    allowBlobFallback: false,
    assets,
    moduleUrlMode: 'same-origin-with-blob-fallback',
  })

  const initializing: ReturnType<typeof createDemoEngineRuntime> = createDemoEngineRuntime({
    editorResources: () => getWebAssetMemoryEntries(assets),
    plugins: [loading],
    deferFonts: true,
    onEngineReady: async (engine) => {
      if (import.meta.env.DEV && import.meta.env.VITE_QUA_EDITOR_PREVIEW === '1') {
        const { readPreviewScene } = await import('@quajs/editor-core/runtime')
        const request = async (command: PreviewCommand): Promise<PreviewCommandResult | undefined> => {
          if (command.action === 'status' || (command.action === 'debug' && command.request.kind === 'read'))
            return { message: '正在准备资源', scene: readPreviewScene(engine) }
          return (await initializing).editorPreview?.request(command)
        }
        Object.assign(globalThis, { __QUA_EDITOR_PREVIEW__: request })
        import.meta.hot?.dispose(() => {
          if (Reflect.get(globalThis, '__QUA_EDITOR_PREVIEW__') === request)
            Reflect.deleteProperty(globalThis, '__QUA_EDITOR_PREVIEW__')
        })
      }
    },
    engine: {
      layout: 'landscape',
      assets: {
        adapter: createWebAssetsAdapter({
          databaseName: 'call-me-tomorrow-engine-assets',
          storage,
        }),
        provider: assets.getProvider(),
        locale: 'default',
        enableCache: false,
      },
      store: {
        storage: createWebStoreStorage({
          dbName: 'call-me-tomorrow-saves',
        }),
      },
      flowControl: {
        skipMode: 'read',
        timings: {
          autoAdvanceDelayMs: 2000,
        },
      },
      dialogue: {
        typewriter: {
          enabled: true,
          charactersPerSecond: 36,
          revealOnAdvance: true,
        },
      },
      runtimeModuleLoader,
      trustPolicy,
    },
    settingsStorage: createDemoSettingsStorage(window.localStorage),
    systemLocale: typeof navigator !== 'undefined' ? navigator.language : undefined,
  })

  const runtime = await initializing
  const { engine, editorPreview } = runtime
  if (editorPreview) {
    Object.assign(globalThis, { __QUA_EDITOR_PREVIEW__: editorPreview.request })
    const report = (context: { event: { payload: unknown } }) => {
      const { message } = context.event.payload as { message: string }
      // Reach Chromium's Runtime.exceptionThrown without owning narrative state.
      setTimeout(() => {
        throw new Error(message)
      }, 0)
    }
    engine.getPipeline().on('editor/preview/error', report)
    import.meta.hot?.dispose(() => {
      editorPreview.dispose()
      engine.getPipeline().off('editor/preview/error', report)
      if (Reflect.get(globalThis, '__QUA_EDITOR_PREVIEW__') === editorPreview.request)
        Reflect.deleteProperty(globalThis, '__QUA_EDITOR_PREVIEW__')
    })
  }

  // Development keeps the VFS first-paint image through the handoff.
  let artworkMounted = false
  return {
    assets,
    hasLoadingArtwork: () => artworkMounted,
    ...runtime,
    runtimePluginLoader,
    async start(mount: () => Promise<void | (() => void)>) {
      // Share the decoded title URL with QUI until its own handle takes over.
      const title = DEMO_OPENING_ENABLED || editorPreview
        ? undefined
        : new WebAssetUrlHandle({
            getAssets: () => assets,
            getType: () => 'images',
            getName: () => TITLE_BACKGROUND,
          })
      try {
        await loading.run(GAME_TITLE, async (report) => {
          if (import.meta.env.PROD) {
            const bundle = await loadProductionBundle()
            const controller = new AbortController()
            if (!artworkMounted && bundle.loading) {
              // The optional illustration must never delay the main pack or the retry button.
              void assets.loadBundle(bundle.loading.bundleFile, {
                expected: bundle.loading.bundleIdentity,
                signal: controller.signal,
              }).then(() => {
                artworkMounted = true
                report({}) // Refresh the surface without changing the main pack's progress.
              }).catch((error) => {
                if (!controller.signal.aborted)
                  console.warn('Startup illustration unavailable', error)
              })
            }
            let lastDownload = -Infinity
            await assets.loadBundle(bundle.bundleFile, {
              expected: bundle.bundleIdentity,
              onState(update) {
                // A stream can deliver hundreds of chunks between paints.
                if (update.phase === 'downloading') {
                  const now = performance.now()
                  if (now - lastDownload < 50 && update.loaded !== update.total)
                    return
                  lastDownload = now
                }
                report(update)
              },
            }).finally(() => controller.abort())
          }
          if (title) {
            await title.load()
            const { url, error } = title.getState()
            if (!url)
              throw error ?? new Error('Title image unavailable')
            const image = new Image()
            image.src = url
            await image.decode()
            if (import.meta.env.DEV)
              report({ phase: 'ready', progress: 1 })
          }
        }, async () => {
          // Mount once, outside the retryable task, while loading still owns input.
          await runtime.registerFonts()
          return mount()
        })
      }
      finally {
        title?.dispose()
      }
    },
  }
}

interface BundleEntry {
  bundleFile: string
  bundleIdentity: BundleIdentity
}

function isBundleEntry(entry?: Partial<BundleEntry>): entry is BundleEntry {
  const identity = entry?.bundleIdentity
  return Boolean(entry?.bundleFile && /^[\w.-]+\.(?:qpk|zip)$/.test(entry.bundleFile)
    && identity?.name && identity.buildNumber && Number.isSafeInteger(identity.version) && /^[a-f0-9]{64}$/.test(identity.hash))
}

async function loadProductionBundle(): Promise<BundleEntry & { loading?: BundleEntry }> {
  const response = await fetch(`${import.meta.env.BASE_URL}asset-manifest.json`, { cache: 'no-cache', signal: AbortSignal.timeout(30000) })
  if (!response.ok)
    throw new Error(`Asset manifest request failed: ${response.status}`)
  const manifest = await response.json() as Partial<BundleEntry> & { loading?: Partial<BundleEntry> }
  const { loading } = manifest
  if (!isBundleEntry(manifest))
    throw new Error('Build manifest does not declare a versioned asset identity.')
  return { ...manifest, loading: isBundleEntry(loading) ? loading : undefined }
}
