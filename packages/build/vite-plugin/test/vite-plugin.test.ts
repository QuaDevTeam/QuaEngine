import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectConfigPlugin, quackPlugin, quaEngine, quaEnginePlugin, quaScriptCompilerPlugin, webSecurityPlugin } from '../src/index'

const quackMocks = vi.hoisted(() => ({
  bundle: vi.fn().mockResolvedValue({
    buildNumber: 'test-build',
    totalFiles: 1,
    totalSize: 10,
    assetsByType: {},
    locales: [],
  }),
  defineConfig: vi.fn((config: any) => config),
  constructor: vi.fn(),
}))

const scriptCompilerMocks = vi.hoisted(() => ({
  buildEnd: vi.fn(),
  configResolved: vi.fn(),
  configureServer: vi.fn(),
  handleHotUpdate: vi.fn(),
  transform: vi.fn(),
}))

type MockMiddlewareHandler = (
  request: { url?: string },
  response: ReturnType<typeof createMockResponse>,
  next: () => void,
) => void | Promise<void>

type MockWatcherHandler = (file: string) => void | Promise<void>

// Mock dependencies
vi.mock('@quajs/script-compiler', () => ({
  quaScriptPlugin: vi.fn(() => ({
    buildEnd: scriptCompilerMocks.buildEnd,
    configResolved: scriptCompilerMocks.configResolved,
    configureServer: scriptCompilerMocks.configureServer,
    handleHotUpdate: scriptCompilerMocks.handleHotUpdate,
    name: 'qua-script-mock',
    transform: scriptCompilerMocks.transform,
  })),
}))

vi.mock('@quajs/quack', () => ({
  defineConfig: quackMocks.defineConfig,
  QuackBundler: class {
    constructor(config: any) {
      quackMocks.constructor(config)
    }

    bundle = quackMocks.bundle
  },
}))

vi.mock('@quajs/logger', () => ({
  createLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}))

describe('@quajs/vite-plugin', () => {
  let tempDir: string | undefined

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true })
      tempDir = undefined
    }
  })

  describe('quaEngine main plugin', () => {
    it('should return array of plugins by default', () => {
      const plugins = quaEngine()
      expect(Array.isArray(plugins)).toBe(true)
      expect(plugins.length).toBeGreaterThan(0)
    })

    it('should include script compiler plugin when enabled', () => {
      const plugins = quaEngine({
        scriptCompiler: { enabled: true },
      })

      const scriptPlugin = plugins.find(p => p.name === 'qua-script-compiler')
      expect(scriptPlugin).toBeDefined()
    })

    it('should exclude disabled plugins', () => {
      const plugins = quaEngine({
        scriptCompiler: { enabled: false },
        pluginDiscovery: { enabled: false },
        assetBundling: { enabled: false },
      })

      // Should only have dev server plugin
      expect(plugins.length).toBeLessThan(4)
    })

    it('should configure plugins with options', () => {
      const options = {
        scriptCompiler: {
          enabled: true,
          include: /\.ts$/,
          projectRoot: '/test',
        },
        pluginDiscovery: {
          enabled: true,
          generateVirtualRegistry: true,
        },
        assetBundling: {
          enabled: true,
          source: 'test-assets',
          format: 'qpk' as const,
        },
      }

      const plugins = quaEngine(options)
      expect(plugins.length).toBeGreaterThan(0)
    })
  })

  describe('individual plugins', () => {
    it('should create engine plugin', () => {
      const plugin = quaEnginePlugin()
      expect(plugin.name).toBe('qua-engine')
      expect(typeof plugin.configResolved).toBe('function')
    })

    it('should create quack plugin', () => {
      const plugin = quackPlugin()
      expect(plugin.name).toBe('quack')
      expect(typeof plugin.configResolved).toBe('function')
    })

    it('should create script compiler plugin', () => {
      const plugin = quaScriptCompilerPlugin()
      expect(plugin.name).toBe('qua-script-compiler')
      expect(typeof plugin.transform).toBe('function')
    })

    it('should forward decorator auto-collection settings to the base script compiler plugin', async () => {
      const { quaScriptPlugin } = await import('@quajs/script-compiler')

      quaScriptCompilerPlugin({
        autoCollectDecorators: false,
      })

      expect(vi.mocked(quaScriptPlugin)).toHaveBeenCalledWith(expect.objectContaining({
        autoCollectDecorators: false,
      }))
    })

    it('should forward lifecycle hooks to the base script compiler plugin', async () => {
      const plugin = quaScriptCompilerPlugin()
      const server = {
        ws: { send: vi.fn() },
      }
      const hotUpdateContext = {
        file: '/project/scene.qs',
        server,
      }

      await (plugin.configResolved as any)?.({ root: '/project', command: 'serve' })
      await (plugin.configureServer as any)?.(server)
      await (plugin.handleHotUpdate as any)?.(hotUpdateContext)
      await (plugin.buildEnd as any)?.()

      expect(scriptCompilerMocks.configResolved).toHaveBeenCalled()
      expect(scriptCompilerMocks.configureServer).toHaveBeenCalledWith(server)
      expect(scriptCompilerMocks.handleHotUpdate).toHaveBeenCalledWith(hotUpdateContext)
      expect(scriptCompilerMocks.buildEnd).toHaveBeenCalled()
      expect(server.ws.send).toHaveBeenCalledWith(expect.objectContaining({
        event: 'qua-script-update',
      }))
    })

    it('should return disabled plugin when disabled', () => {
      const enginePlugin = quaEnginePlugin({ enabled: false })
      expect(typeof enginePlugin.apply).toBe('function')
      expect(enginePlugin.apply?.({} as any, {} as any)).toBe(false)

      const quackPlugin_ = quackPlugin({ enabled: false })
      expect(typeof quackPlugin_.apply).toBe('function')
      expect(quackPlugin_.apply?.({} as any, {} as any)).toBe(false)

      const scriptPlugin = quaScriptCompilerPlugin({ enabled: false })
      expect(typeof scriptPlugin.apply).toBe('function')
      expect(scriptPlugin.apply?.({} as any, {} as any)).toBe(false)
    })
  })

  describe('plugin configuration', () => {
    it('should handle empty configuration', () => {
      const plugins = quaEngine({})
      expect(plugins.length).toBeGreaterThan(0)
    })

    it('should handle partial configuration', () => {
      const plugins = quaEngine({
        scriptCompiler: { projectRoot: '/custom' },
      })
      expect(plugins.length).toBeGreaterThan(0)
    })

    it('should compose external vite plugins without centralizing their hooks', () => {
      const featurePlugin = {
        name: 'feature-hot-reload',
        configureServer: vi.fn(),
        handleHotUpdate: vi.fn(),
      }

      const plugins = quaEngine({
        vitePlugins: [
          false as any,
          [featurePlugin],
        ],
      })

      expect(plugins).toContain(featurePlugin)
      expect(plugins.some(plugin => plugin === false || plugin == null)).toBe(false)
    })

    it('should include web security plugin when enabled', () => {
      const plugins = quaEngine({
        webSecurity: { enabled: true },
      })

      expect(plugins.some(plugin => plugin.name === 'qua-web-security')).toBe(true)
    })
  })

  describe('web security', () => {
    it('should inject SRI attributes and emit hash CSP assets', () => {
      const plugin = webSecurityPlugin({
        enabled: true,
        csp: { mode: 'hash' },
        sri: { enabled: true, algorithm: 'sha384' },
      })
      const emitted: any[] = []
      const bundle = {
        'assets/index.js': {
          type: 'chunk',
          code: 'console.log("qua")',
        },
        'assets/index.css': {
          type: 'asset',
          source: '.qua{display:block}',
        },
      }

      const htmlAsset = {
        type: 'asset',
        source: '<html><head><link rel="stylesheet" href="/assets/index.css"></head><body><script type="module" src="/assets/index.js"></script></body></html>',
      }
      Object.assign(bundle, { 'index.html': htmlAsset })
      ;(plugin.generateBundle as any).handler.call({ emitFile: (file: any) => emitted.push(file) }, {}, bundle)

      expect(htmlAsset.source).toContain('integrity="sha384-')
      expect(htmlAsset.source).toContain('crossorigin="anonymous"')
      const csp = emitted.find(file => file.fileName === 'qua-security/csp.txt')?.source
      expect(csp).toContain('script-src')
      expect(csp).toContain('sha384-')
      expect(csp.match(/script-src[^;]+/)?.[0]).not.toContain('blob:')
      expect(csp).not.toContain('wasm-unsafe-eval')
    })

    it('should allow WebAssembly in every emitted policy when a game asks for it', () => {
      const plugin = webSecurityPlugin({ enabled: true, csp: { mode: 'both', allowWebAssembly: true } })
      const emitted: any[] = []
      ;(plugin.generateBundle as any).handler.call({ emitFile: (file: any) => emitted.push(file) }, {}, {})

      const source = (fileName: string) => emitted.find(file => file.fileName === `qua-security/${fileName}`)?.source as string
      for (const fileName of ['csp.txt', 'headers.json', 'nonce-node-middleware.js'])
        expect(source(fileName)).toMatch(/script-src[^;]* 'wasm-unsafe-eval'/)
      expect(source('csp.txt')).not.toContain('\'unsafe-eval\'')
      expect(JSON.parse(source('security-manifest.json')).csp.allowWebAssembly).toBe(true)
    })

    it('should include blob script source only when runtime blob modules are allowed', () => {
      const plugin = webSecurityPlugin({
        enabled: true,
        csp: { mode: 'nonce', allowRuntimeBlobModules: true, trustedTypes: true },
      })
      const emitted: any[] = []
      ;(plugin.generateBundle as any).handler.call({ emitFile: (file: any) => emitted.push(file) }, {}, {})

      const csp = emitted.find(file => file.fileName === 'qua-security/csp.txt')?.source
      expect(csp).toContain('script-src')
      expect(csp).toContain('blob:')
      expect(csp).toContain('require-trusted-types-for')
      expect(csp).toContain('__QUA_CSP_NONCE__')
    })
  })

  describe('qua project config', () => {
    it('exposes the virtual project module and disabled-device runtime payload', async () => {
      tempDir = join(tmpdir(), `qua-project-vite-${Date.now()}`)
      await createProjectFixture(tempDir, {
        pwa: false,
        phone: false,
      })

      const plugin = projectConfigPlugin()
      await plugin.configResolved?.({ root: tempDir, base: '/', command: 'build' } as any)

      expect(plugin.resolveId?.('virtual:qua-project', undefined, {} as any)).toBe('\0virtual:qua-project')
      const code = await (plugin.load as any)?.('\0virtual:qua-project')
      expect(code).toContain('export const quaProject')
      expect(code).toContain('"bundleId": "com.example.vitetest"')
      expect(code).toContain('"phone": false')
    })

    it('injects Web home metadata and emits favicon assets when PWA is disabled', async () => {
      tempDir = join(tmpdir(), `qua-project-vite-${Date.now()}`)
      await createProjectFixture(tempDir, { pwa: false })

      const plugin = projectConfigPlugin()
      const emitted: any[] = []
      await plugin.configResolved?.({ root: tempDir, base: '/game/', command: 'build' } as any)

      const tags = (plugin.transformIndexHtml as any).handler()
      await (plugin.generateBundle as any).call({ emitFile: (file: any) => emitted.push(file) })

      expect(tags).toEqual(expect.arrayContaining([
        expect.objectContaining({ tag: 'title', children: 'Vite Test' }),
        expect.objectContaining({ tag: 'meta', attrs: { name: 'description', content: 'Project config fixture' } }),
        expect.objectContaining({ tag: 'link', attrs: { rel: 'icon', href: '/game/favicon.svg' } }),
      ]))
      expect(emitted).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'asset', fileName: 'favicon.svg' }),
      ]))
    })

    it('links external favicon sources without emitting local assets', async () => {
      tempDir = join(tmpdir(), `qua-project-vite-${Date.now()}`)
      await createProjectFixture(tempDir, { pwa: false, favicon: 'https://cdn.example.test/favicon.svg' })

      const plugin = projectConfigPlugin()
      const emitted: any[] = []
      await plugin.configResolved?.({ root: tempDir, base: '/game/', command: 'build' } as any)

      const tags = (plugin.transformIndexHtml as any).handler()
      await (plugin.generateBundle as any).call({ emitFile: (file: any) => emitted.push(file) })

      expect(tags).toEqual(expect.arrayContaining([
        expect.objectContaining({ tag: 'link', attrs: { rel: 'icon', href: 'https://cdn.example.test/favicon.svg' } }),
      ]))
      expect(emitted).toEqual([])
    })

    it('emits Web manifest, PWA icons, and generated service worker when PWA is enabled', async () => {
      tempDir = join(tmpdir(), `qua-project-vite-${Date.now()}`)
      await createProjectFixture(tempDir, { pwa: true })

      const plugin = projectConfigPlugin()
      const emitted: any[] = []
      await plugin.configResolved?.({ root: tempDir, base: '/novel/', command: 'build' } as any)

      const tags = (plugin.transformIndexHtml as any).handler()
      await (plugin.generateBundle as any).call({ emitFile: (file: any) => emitted.push(file) })
      const manifest = JSON.parse(emitted.find(file => file.fileName === 'manifest.webmanifest')?.source)

      expect(tags).toEqual(expect.arrayContaining([
        expect.objectContaining({ tag: 'link', attrs: { rel: 'manifest', href: '/novel/manifest.webmanifest' } }),
        expect.objectContaining({ tag: 'link', attrs: { rel: 'icon', href: '/novel/favicon.svg' } }),
      ]))
      expect(emitted.map(file => file.fileName)).toEqual(expect.arrayContaining([
        'favicon.svg',
        'icons/icon-192x192-any.png',
        'icons/icon-512x512-any.png',
        'icons/icon-192x192-maskable.png',
        'icons/icon-512x512-maskable.png',
        'manifest.webmanifest',
        'qua-service-worker.js',
      ]))
      expect(manifest).toMatchObject({
        name: 'Vite Test',
        short_name: 'ViteTest',
        start_url: '/',
        icons: expect.arrayContaining([
          expect.objectContaining({ src: '/novel/icons/icon-192x192-any.png', sizes: '192x192' }),
        ]),
      })
    })

    it('keeps data URL PWA icons unprefixed in the Web manifest', async () => {
      tempDir = join(tmpdir(), `qua-project-vite-${Date.now()}`)
      const icon = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E'
      await createProjectFixture(tempDir, {
        pwa: true,
        pwaIcons: [
          { src: icon, sizes: '192x192', purpose: 'any' },
          { src: icon, sizes: '512x512', purpose: 'maskable' },
        ],
      })

      const plugin = projectConfigPlugin()
      const emitted: any[] = []
      await plugin.configResolved?.({ root: tempDir, base: '/novel/', command: 'build' } as any)

      await (plugin.generateBundle as any).call({ emitFile: (file: any) => emitted.push(file) })
      const manifest = JSON.parse(emitted.find(file => file.fileName === 'manifest.webmanifest')?.source)

      expect(emitted.map(file => file.fileName)).not.toContain('icons/icon-192x192-any.svg')
      expect(manifest.icons).toEqual(expect.arrayContaining([
        expect.objectContaining({ src: icon, sizes: '192x192', purpose: 'any', type: 'image/svg+xml' }),
        expect.objectContaining({ src: icon, sizes: '512x512', purpose: 'maskable', type: 'image/svg+xml' }),
      ]))
    })
  })

  describe('development asset VFS', () => {
    it('should skip bundling in serve mode when dev VFS is enabled', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      await mkdir(join(tempDir, 'assets'), { recursive: true })

      const plugin = quackPlugin({ source: 'assets', devVfs: true })

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      await (plugin.buildStart as any)?.call({})

      expect(quackMocks.constructor).not.toHaveBeenCalled()
      expect(quackMocks.bundle).not.toHaveBeenCalled()
    })

    it('should keep bundling in serve mode when dev VFS is disabled', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      await mkdir(join(tempDir, 'assets'), { recursive: true })

      const plugin = quackPlugin({ source: 'assets', devVfs: false, solidAudio: false, ignore: ['**/native-app.mjs'] })

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      await (plugin.buildStart as any)?.call({})

      expect(quackMocks.constructor).toHaveBeenCalledWith(expect.objectContaining({
        source: join(tempDir, 'assets'),
        solidAudio: false,
        ignore: ['**/native-app.mjs'],
      }))
      expect(quackMocks.bundle).toHaveBeenCalled()
    })

    it('should serve a dev VFS manifest and asset files', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      const assetsDir = join(tempDir, 'assets')
      await mkdir(join(assetsDir, 'images'), { recursive: true })
      await writeFile(join(assetsDir, 'images', 'bg.png'), 'image-data')

      const plugin = quackPlugin({ source: 'assets', devVfsBase: '/@qua-assets' })
      const middlewareHandlers: MockMiddlewareHandler[] = []
      const server = {
        middlewares: {
          use: vi.fn(handler => middlewareHandlers.push(handler)),
        },
        watcher: {
          add: vi.fn(),
          on: vi.fn(),
        },
        ws: {
          send: vi.fn(),
        },
      }

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      plugin.configureServer?.(server as any)

      await mkdir(join(assetsDir, 'Rin.qvoice', 'anchors'), { recursive: true })
      await writeFile(join(assetsDir, 'Rin.qvoice', 'anchors', 'ref.qaa'), 'studio-data')
      const cardResponse = createMockResponse()
      await middlewareHandlers[0]({ url: '/@qua-assets/Rin.qvoice/anchors/ref.qaa' }, cardResponse, vi.fn())
      expect(cardResponse.statusCode).toBe(404)
      const manifestResponse = createMockResponse()
      await middlewareHandlers[0](
        { url: '/@qua-assets/manifest.json' },
        manifestResponse,
        vi.fn(),
      )

      const manifest = JSON.parse(manifestResponse.body)
      expect(manifest.provider).toBe('dev-vfs')
      expect(manifest.assets).toHaveLength(1)
      expect(manifest.assets[0]).toMatchObject({
        id: 'dev-vfs:default:images:bg.png',
        name: 'bg.png',
        type: 'images',
        path: 'images/bg.png',
      })

      const assetResponse = createMockResponse()
      await middlewareHandlers[0](
        { url: '/@qua-assets/images/bg.png' },
        assetResponse,
        vi.fn(),
      )

      await assetResponse.finished
      expect(assetResponse.headers['Content-Type']).toBe('image/png')
      expect(assetResponse.body).toBe('image-data')
    })

    it('should classify video and font assets in the dev VFS manifest', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      const assetsDir = join(tempDir, 'assets')
      await mkdir(join(assetsDir, 'video'), { recursive: true })
      await mkdir(join(assetsDir, 'fonts'), { recursive: true })
      await writeFile(join(assetsDir, 'video', 'intro.mp4'), 'video-data')
      await writeFile(join(assetsDir, 'fonts', 'display.woff2'), 'font-data')

      const plugin = quackPlugin({ source: 'assets' })
      const middlewareHandlers: MockMiddlewareHandler[] = []
      const server = {
        middlewares: {
          use: vi.fn(handler => middlewareHandlers.push(handler)),
        },
        watcher: {
          add: vi.fn(),
          on: vi.fn(),
        },
        ws: {
          send: vi.fn(),
        },
      }

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      plugin.configureServer?.(server as any)

      const manifestResponse = createMockResponse()
      await middlewareHandlers[0](
        { url: '/@qua-assets/manifest.json' },
        manifestResponse,
        vi.fn(),
      )

      const manifest = JSON.parse(manifestResponse.body)
      expect(manifest.assets.find((asset: any) => asset.path === 'video/intro.mp4')).toMatchObject({
        id: 'dev-vfs:default:video:intro.mp4',
        name: 'intro.mp4',
        type: 'video',
        path: 'video/intro.mp4',
        mimeType: 'video/mp4',
      })
      expect(manifest.assets.find((asset: any) => asset.path === 'fonts/display.woff2')).toMatchObject({
        id: 'dev-vfs:default:fonts:display.woff2',
        name: 'display.woff2',
        type: 'fonts',
        path: 'fonts/display.woff2',
        mimeType: 'font/woff2',
      })
    })

    it('should reject invalid VFS asset paths without throwing', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      const assetsDir = join(tempDir, 'assets')
      await mkdir(join(assetsDir, 'images'), { recursive: true })

      const plugin = quackPlugin({ source: 'assets' })
      const middlewareHandlers: MockMiddlewareHandler[] = []
      const server = {
        middlewares: {
          use: vi.fn(handler => middlewareHandlers.push(handler)),
        },
        watcher: {
          add: vi.fn(),
          on: vi.fn(),
        },
        ws: {
          send: vi.fn(),
        },
      }

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      plugin.configureServer?.(server as any)

      const badEncodingResponse = createMockResponse()
      await middlewareHandlers[0](
        { url: '/@qua-assets/%E0%A4%A' },
        badEncodingResponse,
        vi.fn(),
      )
      expect(badEncodingResponse.statusCode).toBe(400)

      const directoryResponse = createMockResponse()
      await middlewareHandlers[0](
        { url: '/@qua-assets/images' },
        directoryResponse,
        vi.fn(),
      )
      expect(directoryResponse.statusCode).toBe(404)
    })

    it('should not mount VFS middleware when dev VFS is disabled', () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)

      const plugin = quackPlugin({ source: 'assets', devVfs: false })
      const server = {
        middlewares: {
          use: vi.fn(),
        },
        watcher: {
          add: vi.fn(),
          on: vi.fn(),
        },
        ws: {
          send: vi.fn(),
        },
      }

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      plugin.configureServer?.(server as any)

      expect(server.middlewares.use).not.toHaveBeenCalled()
      expect(server.watcher.add).toHaveBeenCalledWith(join(tempDir, 'assets'))
      expect(server.watcher.on).toHaveBeenCalled()
    })

    it('should emit qua-assets:update when watched assets change', async () => {
      tempDir = join(tmpdir(), `qua-vfs-${Date.now()}`)
      const assetsDir = join(tempDir, 'assets')
      const imagePath = join(assetsDir, 'images', 'bg.png')
      await mkdir(join(assetsDir, 'images'), { recursive: true })
      await writeFile(imagePath, 'image-data')

      const plugin = quackPlugin({ source: 'assets' })
      const watcherHandlers = new Map<string, MockWatcherHandler>()
      const server = {
        middlewares: {
          use: vi.fn(),
        },
        watcher: {
          add: vi.fn(),
          on: vi.fn((event, handler) => watcherHandlers.set(event, handler)),
        },
        ws: {
          send: vi.fn(),
        },
      }

      plugin.configResolved?.({ root: tempDir, command: 'serve' } as any)
      plugin.configureServer?.(server as any)

      await watcherHandlers.get('change')!(imagePath)

      expect(server.ws.send).toHaveBeenCalledWith(expect.objectContaining({
        type: 'custom',
        event: 'qua-assets:update',
        data: expect.objectContaining({
          type: 'changed',
          assetId: 'dev-vfs:default:images:bg.png',
          record: expect.objectContaining({
            path: 'images/bg.png',
          }),
        }),
      }))
    })
  })
})

async function createProjectFixture(
  root: string,
  options: {
    pwa: boolean
    phone?: boolean
    favicon?: string
    pwaIcons?: Array<{ purpose: string, sizes: string, src: string }>
  },
): Promise<void> {
  const pwaIconLines = (options.pwaIcons || []).flatMap(icon => [
    `        - src: "${icon.src}"`,
    `          sizes: ${icon.sizes}`,
    `          purpose: ${icon.purpose}`,
  ])
  await mkdir(join(root, 'assets/app'), { recursive: true })
  await writeFile(join(root, 'assets/app/icon.png'), new Uint8Array([1, 2, 3]))
  await writeFile(join(root, 'assets/app/favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8')
  await writeFile(join(root, 'qua.project.yaml'), [
    'schemaVersion: 1',
    'name: Vite Test',
    'bundleId: com.example.vitetest',
    'version: 1.0.0',
    'home:',
    '  title: Vite Test',
    '  shortName: ViteTest',
    '  description: Project config fixture',
    'icons:',
    '  source: assets/app/icon.png',
    `  favicon: ${options.favicon || 'assets/app/favicon.svg'}`,
    'targets:',
    '  web:',
    '    devices:',
    '      desktop: true',
    '      pad: true',
    `      phone: ${options.phone ?? true}`,
    '    pwa:',
    `      enabled: ${options.pwa}`,
    '      serviceWorker: generated',
    ...(pwaIconLines.length > 0 ? ['      icons:', ...pwaIconLines] : []),
    '',
  ].join('\n'), 'utf8')
}

function createMockResponse() {
  const response = new Writable({
    write(chunk, _encoding, callback) {
      response.body += chunk.toString()
      callback()
    },
  }) as Writable & {
    statusCode: number
    headers: Record<string, string>
    body: string
    finished: Promise<void>
    headersSent: boolean
    setHeader: (name: string, value: string) => void
    destroy: (error?: Error) => void
  }

  response.statusCode = 200
  response.headers = {}
  response.body = ''
  response.headersSent = false
  response.finished = new Promise<void>((resolve) => {
    response.once('finish', resolve)
  })
  response.setHeader = (name: string, value: string) => {
    response.headers[name] = value
  }
  response.destroy = vi.fn()

  return response
}
