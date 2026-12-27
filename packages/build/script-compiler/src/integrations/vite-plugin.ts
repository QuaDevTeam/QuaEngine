import type { Plugin, ViteDevServer } from 'vite'
import type { QuaScriptTransformResult } from '../core/transformer'
import type { DecoratorMapping } from '../core/types'
import { relative } from 'node:path'
import process from 'node:process'
import { loadQuaScriptToolingConfig } from '../core/config'
import { getHotReloadManager } from '../core/hot-reload'
import { createHotReloadAwareTransformer } from './hot-reload-transformer'

export interface QuaScriptPluginOptions {
  autoCollectDecorators?: boolean
  include?: string | RegExp | (string | RegExp)[]
  exclude?: string | RegExp | (string | RegExp)[]
  decoratorMappings?: DecoratorMapping
  /** Project root for plugin discovery */
  projectRoot?: string
  /** Enable hot-reload (default: true in development) */
  hotReload?: boolean
}

/**
 * Vite plugin for QuaScript compilation with hot-reload support
 */
export function quaScriptPlugin(options: QuaScriptPluginOptions = {}): Plugin {
  const {
    autoCollectDecorators,
    include = /\.(qs|ts|tsx|js|jsx)$/,
    exclude = /node_modules/,
    decoratorMappings,
    projectRoot,
    hotReload = process.env.NODE_ENV !== 'production',
  } = options

  let transformer: ReturnType<typeof createHotReloadAwareTransformer>
  let server: ViteDevServer | undefined
  let unsubscribeHotReload: (() => void) | undefined
  const hotReloadManager = getHotReloadManager(projectRoot)
  const inFlightWatchedChanges = new Map<string, Promise<void>>()
  const recentWatchedChanges = new Map<string, number>()
  let resolvedProjectRoot = projectRoot || process.cwd()
  let editorPreview = false

  async function processWatchedFileChange(filePath: string): Promise<void> {
    const normalized = stripQuery(filePath).replace(/\\/g, '/')
    const existing = inFlightWatchedChanges.get(normalized)
    if (existing) {
      await existing
      return
    }
    const lastProcessedAt = recentWatchedChanges.get(normalized)
    if (lastProcessedAt !== undefined && Date.now() - lastProcessedAt < 50) {
      return
    }
    const task = (async () => {
      await refreshTransformerConfig(resolvedProjectRoot)
      hotReloadManager.handleFileChange(filePath)
      recentWatchedChanges.set(normalized, Date.now())
    })().finally(() => {
      inFlightWatchedChanges.delete(normalized)
    })
    inFlightWatchedChanges.set(normalized, task)
    await task
  }

  async function refreshTransformerConfig(root: string): Promise<void> {
    const toolingConfig = loadQuaScriptToolingConfig(root)
    const resolvedDecoratorMappings: DecoratorMapping = {
      ...(toolingConfig.decorators?.mappings || {}),
      ...(decoratorMappings || {}),
    }
    const resolvedAutoCollectDecorators = autoCollectDecorators
      ?? toolingConfig.decorators?.autoCollect
      ?? true

    if (!transformer) {
      transformer = createHotReloadAwareTransformer(resolvedDecoratorMappings, {
        autoCollectDecorators: resolvedAutoCollectDecorators,
        projectRoot: root,
        editorPreview,
        moduleId: filePath => relative(root, stripQuery(filePath)).replaceAll('\\', '/'),
      })
      await transformer.updateDecoratorMappings({
        autoCollectDecorators: resolvedAutoCollectDecorators,
        decoratorMappings: resolvedDecoratorMappings,
      })
      return
    }

    await transformer.updateDecoratorMappings({
      autoCollectDecorators: resolvedAutoCollectDecorators,
      decoratorMappings: resolvedDecoratorMappings,
    })
  }

  return {
    name: 'qua-script',

    async configResolved(config) {
      editorPreview = config.command === 'serve' && (config.env?.VITE_QUA_EDITOR_PREVIEW === '1' || process.env.VITE_QUA_EDITOR_PREVIEW === '1')
      resolvedProjectRoot = projectRoot || config.root
      await refreshTransformerConfig(resolvedProjectRoot)

      // Enable hot-reload in development
      if (hotReload && config.command === 'serve') {
        hotReloadManager.enable()
      }
    },

    configureServer(devServer) {
      server = devServer

      if (!hotReload)
        return

      // Set up hot-reload callbacks
      unsubscribeHotReload?.()
      unsubscribeHotReload = hotReloadManager.onHotReload(async (event) => {
        if (!server)
          return

        // Notify connected clients about QuaScript changes
        server.ws.send({
          type: 'custom',
          event: 'qua-script:reload',
          data: {
            type: event.type,
            file: event.file,
            timestamp: event.timestamp,
          },
        })

        // For plugin changes, reload affected modules
        if (event.type === 'plugin-change' || event.type === 'config-change') {
          // Find and reload all QuaScript files that might be affected
          const moduleGraph = server.moduleGraph
          const quaScriptModules = Array.from(moduleGraph.urlToModuleMap.values())
            .filter(mod => mod.file && shouldTransform(mod.file, include, exclude))

          for (const mod of quaScriptModules) {
            if (mod.file) {
              // Invalidate transformer cache
              transformer.invalidateFile(mod.file)

              // Trigger HMR update
              moduleGraph.invalidateModule(mod)
              server.reloadModule(mod)
            }
          }
        }
      })

      // Watch plugin-related files
      const chokidar = devServer.watcher

      // Watch plugin files
      chokidar.add([
        '**/qua.plugins.json',
        '**/quascript.config.json',
        '**/qua.config.json',
        '**/plugins/**/*.{js,ts}',
        '**/*plugin*.{js,ts}',
        '**/package.json', // For dependency changes
      ])

      // Handle file changes
      chokidar.on('change', (filePath) => {
        if (shouldWatchFile(filePath)) {
          void processWatchedFileChange(filePath).catch(console.error)
        }
      })
    },

    async transform(code: string, id: string) {
      // Check if file should be processed
      if (!shouldTransform(id, include, exclude)) {
        return null
      }

      const isStandaloneFile = isStandaloneQuaScriptFile(id)

      // Standalone .qs files are raw QuaScript and compile to importable modules.
      if (isStandaloneFile) {
        try {
          const transformedCode = await transformQuaScriptTypeScriptForVite(
            transformer.transformModuleSourceWithMap(code, id),
            id,
          )

          if (hotReload && server) {
            return {
              code: transformedCode.code + generateHMRCode(id),
              map: transformedCode.map as any,
            }
          }

          return {
            code: transformedCode.code,
            map: transformedCode.map as any,
          }
        }
        catch (error) {
          this.error(`QuaScript module transformation failed in ${id}: ${error}`)
        }
      }

      // Check if code contains qs template literals
      if (!/\bqs\s*`/.test(code)) {
        return null
      }

      try {
        // Use hot-reload aware transformer
        const transformedCode = transformer.transformSourceWithMap(code, id)

        // In development with HMR, add hot-reload client code
        if (hotReload && server) {
          const hmrCode = generateHMRCode(id)
          return {
            code: transformedCode.code + hmrCode,
            map: transformedCode.map as any,
          }
        }

        return {
          code: transformedCode.code,
          map: transformedCode.map as any,
        }
      }
      catch (error) {
        this.error(`QuaScript transformation failed in ${id}: ${error}`)
      }
    },

    async handleHotUpdate(ctx) {
      if (!hotReload)
        return

      const { file, read } = ctx

      // Handle plugin-related file changes before generic .ts/.js transforms.
      if (shouldWatchFile(file)) {
        await processWatchedFileChange(file)

        // Return empty array to prevent default HMR
        return []
      }

      // Handle QuaScript file changes
      if (shouldTransform(file, include, exclude)) {
        try {
          const content = await Promise.resolve(read())
          hotReloadManager.handleFileChange(file, content)
        }
        catch (error) {
          console.error(error)
        }

        // Return undefined to let Vite handle the update normally
        return undefined
      }
    },

    buildEnd() {
      unsubscribeHotReload?.()
      unsubscribeHotReload = undefined
      // Cleanup in production builds
      if (!hotReload) {
        transformer?.dispose()
      }
    },
  }
}

async function transformQuaScriptTypeScriptForVite(result: QuaScriptTransformResult, id: string) {
  const vite = await import('vite')
  const filename = `${stripQuery(id)}.ts`
  return vite.transformWithOxc(
    result.code,
    filename,
    {
      lang: 'ts',
      sourcemap: true,
    },
    result.map || undefined,
  )
}

/**
 * Check if a file should be transformed
 */
function shouldTransform(
  id: string,
  include: string | RegExp | (string | RegExp)[],
  exclude: string | RegExp | (string | RegExp)[],
): boolean {
  const cleanId = stripQuery(id)
  const includePatterns = Array.isArray(include) ? include : [include]
  const excludePatterns = Array.isArray(exclude) ? exclude : [exclude]

  // Check exclude patterns first
  for (const pattern of excludePatterns) {
    if (typeof pattern === 'string') {
      if (cleanId.includes(pattern))
        return false
    }
    else if (pattern instanceof RegExp) {
      if (pattern.test(cleanId))
        return false
    }
  }

  // Check include patterns
  for (const pattern of includePatterns) {
    if (typeof pattern === 'string') {
      if (cleanId.includes(pattern))
        return true
    }
    else if (pattern instanceof RegExp) {
      if (pattern.test(cleanId))
        return true
    }
  }

  return false
}

function isStandaloneQuaScriptFile(id: string): boolean {
  return !id.includes('?raw') && stripQuery(id).endsWith('.qs')
}

function stripQuery(id: string): string {
  return id.split('?', 1)[0]
}

/**
 * Check if a file should be watched for plugin changes
 */
function shouldWatchFile(filePath: string): boolean {
  const normalized = stripQuery(filePath).replace(/\\/g, '/')
  return (
    normalized.endsWith('/qua.plugins.json')
    || normalized === 'qua.plugins.json'
    || normalized.endsWith('/quascript.config.json')
    || normalized === 'quascript.config.json'
    || normalized.endsWith('/qua.config.json')
    || normalized === 'qua.config.json'
    || normalized.endsWith('/package.json')
    || normalized === 'package.json'
    || /(?:^|\/)plugins\/.*\.[jt]s$/i.test(normalized)
    || /(?:^|\/)[^/]*plugin[^/]*\.[jt]s$/i.test(normalized)
  )
}

/**
 * Generate HMR client code for QuaScript files
 */
function generateHMRCode(_id: string): string {
  return `
// QuaScript HMR support
if (import.meta.hot) {
  import.meta.hot.on('qua-script:reload', (data) => {
    if (data.type === 'plugin-change' || data.type === 'config-change') {
      // Force reload when decorator/plugin configuration changes
      import.meta.hot.invalidate()
    }
  })

  // Accept HMR updates for this module
  import.meta.hot.accept()
}
`
}
