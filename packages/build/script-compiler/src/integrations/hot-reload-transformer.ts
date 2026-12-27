import type { HotReloadEvent } from '../core/hot-reload'
import type { QuaScriptTransformerOptions, QuaScriptTransformResult } from '../core/transformer'
import type { DecoratorMapping } from '../core/types'
import process from 'node:process'
import { getHotReloadManager } from '../core/hot-reload'
import { QuaScriptTransformer } from '../core/transformer'
import {
  loadProjectDecoratorCompilers,
  loadProjectDecoratorCompilersSync,
  loadProjectDecoratorMappings,
  loadProjectDecoratorMappingsSync,
} from '../decorators'

/**
 * Get plugin decorators using the discovery system
 */
async function getPluginDecorators(projectRoot?: string): Promise<DecoratorMapping> {
  return loadProjectDecoratorMappings(projectRoot)
}

/**
 * Hot-reload aware QuaScript transformer
 * Supports incremental compilation, caching, and plugin hot-reload
 */
export class HotReloadAwareTransformer extends QuaScriptTransformer {
  private readonly bypassPreviewCache: boolean
  private projectRoot?: string
  private hotReloadManager: ReturnType<typeof getHotReloadManager>
  private unsubscribeHotReload?: () => void
  private updatingDecorators = false
  private updateQueue: Promise<void> = Promise.resolve()

  constructor(
    decoratorMappings?: DecoratorMapping,
    options?: QuaScriptTransformerOptions & { projectRoot?: string },
  ) {
    const discoveredMappings = loadProjectDecoratorMappingsSync(options?.projectRoot)
    const discoveredCompilers = loadProjectDecoratorCompilersSync(options?.projectRoot)
    super(decoratorMappings || {}, {
      ...options,
      availableDecoratorMappings: discoveredMappings,
      decoratorCompilers: [
        ...discoveredCompilers,
        ...(options?.decoratorCompilers || []),
      ],
    })
    this.projectRoot = options?.projectRoot
    this.hotReloadManager = getHotReloadManager(options?.projectRoot)
    this.bypassPreviewCache = options?.editorPreview === true

    // Enable hot-reload in development
    if (process.env.NODE_ENV !== 'production') {
      this.hotReloadManager.enable()
    }

    // Set up hot-reload callbacks
    this.setupHotReload()
  }

  /**
   * Transform source with hot-reload support
   */
  transformSource(source: string, filePath?: string): string {
    return this.transformSourceWithMap(source, filePath).code
  }

  transformSourceWithMap(source: string, filePath?: string): QuaScriptTransformResult {
    const cacheKey = filePath ? stripFileQuery(filePath) : undefined
    if (this.bypassPreviewCache || !this.hotReloadManager.isHotReloadEnabled() || !cacheKey) {
      return super.transformSourceWithMap(source, filePath)
    }

    // Check cache first
    const cached = this.hotReloadManager.getCached(cacheKey, source)
    if (cached) {
      return cached
    }

    // Transform and cache result
    const result = super.transformSourceWithMap(source, filePath)

    // Extract dependencies (files that this QuaScript depends on)
    const dependencies = this.extractDependencies(source)
    this.hotReloadManager.setCached(cacheKey, source, result, dependencies)

    return result
  }

  /**
   * Transform standalone QuaScript source with hot-reload support.
   */
  transformModuleSource(source: string, filePath?: string): string {
    return this.transformModuleSourceWithMap(source, filePath).code
  }

  transformModuleSourceWithMap(source: string, filePath?: string): QuaScriptTransformResult {
    const cacheKey = filePath ? stripFileQuery(filePath) : undefined
    if (this.bypassPreviewCache || !this.hotReloadManager.isHotReloadEnabled() || !cacheKey) {
      return super.transformModuleSourceWithMap(source, filePath)
    }

    const cached = this.hotReloadManager.getCached(cacheKey, source)
    if (cached) {
      return cached
    }

    const result = super.transformModuleSourceWithMap(source, filePath)
    const dependencies = this.extractDependencies(source)
    this.hotReloadManager.setCached(cacheKey, source, result, dependencies)

    return result
  }

  /**
   * Get current decorator mappings (for hot-reload updates)
   */
  getCurrentDecoratorMappings(): DecoratorMapping {
    return { ...this.getBaseDecoratorMappings() }
  }

  /**
   * Update decorator mappings (triggered by hot-reload)
   */
  async updateDecoratorMappings(options: {
    autoCollectDecorators?: boolean
    decoratorMappings?: DecoratorMapping
  } = {}): Promise<void> {
    const task = this.updateQueue.catch(() => {}).then(async () => {
      this.updatingDecorators = true
      try {
        const pluginDecorators = await getPluginDecorators(this.projectRoot)
        const pluginCompilers = await loadProjectDecoratorCompilers(this.projectRoot)
        this.configureDecoratorResolution({
          autoCollectDecorators: options.autoCollectDecorators,
          availableDecoratorMappings: pluginDecorators,
          decoratorMappings: options.decoratorMappings,
        })
        this.registerDecoratorCompilers(pluginCompilers)

        // Notify hot-reload manager
        this.hotReloadManager.updateDecoratorMappings(this.getBaseDecoratorMappings())
      }
      finally {
        this.updatingDecorators = false
      }
    })
    this.updateQueue = task.then(() => {}, () => {})
    await task
  }

  /**
   * Invalidate cache for a specific file
   */
  invalidateFile(filePath: string): void {
    this.hotReloadManager.invalidateFile(stripFileQuery(filePath))
  }

  /**
   * Get hot-reload statistics
   */
  getHotReloadStats() {
    return this.hotReloadManager.getCacheStats()
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeHotReload?.()
    this.unsubscribeHotReload = undefined
  }

  /**
   * Set up hot-reload event handlers
   */
  private setupHotReload(): void {
    this.unsubscribeHotReload = this.hotReloadManager.onHotReload((event: HotReloadEvent) => {
      switch (event.type) {
        case 'plugin-change':
        case 'config-change':
          if (event.file === 'decorator-mappings' || this.updatingDecorators) {
            break
          }
          // Reload plugins and update decorator mappings
          void this.updateDecoratorMappings().catch((error) => {
            console.warn('Failed to update decorator mappings:', error)
          })
          break

        case 'quascript-change':
          // File-specific invalidation is handled by the hot-reload manager
          break
      }
    })
  }

  /**
   * Extract dependencies from QuaScript source
   * This could include imported modules, plugin references, etc.
   */
  private extractDependencies(source: string): string[] {
    const dependencies: string[] = []

    // Extract import statements - simplified pattern
    const importRegex = /from\s+['"]([^'"]+)['"]/g

    let result = importRegex.exec(source)
    while (result !== null) {
      dependencies.push(result[1])
      result = importRegex.exec(source)
    }

    // Extract require statements
    const requireRegex = /require\(['"]([^'"]+)['"]\)/g
    result = requireRegex.exec(source)
    while (result !== null) {
      dependencies.push(result[1])
      result = requireRegex.exec(source)
    }

    // Could also extract QuaScript-specific dependencies like:
    // - Character references
    // - Asset references
    // - Plugin decorator usage

    return dependencies
  }
}

/**
 * Create a hot-reload aware transformer instance
 */
export function createHotReloadAwareTransformer(
  decoratorMappings?: DecoratorMapping,
  options?: QuaScriptTransformerOptions & { projectRoot?: string },
): HotReloadAwareTransformer {
  return new HotReloadAwareTransformer(decoratorMappings, options)
}

function stripFileQuery(filePath: string): string {
  return filePath.split('?', 1)[0]
}
