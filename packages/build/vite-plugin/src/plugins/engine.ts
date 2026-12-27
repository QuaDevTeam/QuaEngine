import type { Plugin } from 'vite'
import type { QuaEngineVitePluginOptions, VirtualPluginRegistryEntry } from '../core/types'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { discoverPlugins } from '@quajs/plugin-discovery'
import { generatePluginModuleId, logPluginMessage } from '../core/utils'

/**
 * Vite plugin for QuaJS engine plugin discovery and bundling
 *
 * This plugin:
 * 1. Discovers plugins from package.json dependencies
 * 2. Generates virtual modules for static imports
 * 3. Ensures plugins are bundled correctly
 */
export function quaEnginePlugin(options: QuaEngineVitePluginOptions['pluginDiscovery'] = {}): Plugin {
  const {
    enabled = true,
    generateVirtualRegistry = true,
    autoBundlePlugins = true,
  } = options

  if (!enabled) {
    return {
      name: 'qua-engine-disabled',
      apply: () => false,
    }
  }

  const VIRTUAL_PLUGIN_REGISTRY_ID = 'virtual:qua-plugins'
  const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_PLUGIN_REGISTRY_ID}`

  let discoveredPlugins: VirtualPluginRegistryEntry[] = []
  let projectRoot: string | undefined

  return {
    name: 'qua-engine',
    configResolved(config) {
      projectRoot = config.root
      logPluginMessage('QuaEngine plugin initialized', 'info')
      if (config.command === 'build') {
        logPluginMessage('Production build mode - plugins will be statically bundled', 'info')
      }
    },

    async buildStart() {
      if (!autoBundlePlugins)
        return

      try {
        const plugins = await discoverPlugins(projectRoot)

        discoveredPlugins = plugins.map(plugin => ({
          name: plugin.name,
          entry: plugin.entry || plugin.main || plugin.name,
          decorators: Object.fromEntries(
            Object.entries(plugin.decorators || {}).map(([name, decorator]) => [
              name,
              {
                function: decorator.function,
                module: decorator.module,
                transform: decorator.transform,
              },
            ]),
          ),
          apis: plugin.apis || [],
        }))

        logPluginMessage(`Discovered ${discoveredPlugins.length} plugins for bundling`, 'info')

        for (const plugin of plugins) {
          if (plugin.packageJsonPath && existsSync(plugin.packageJsonPath)) {
            this.addWatchFile(plugin.packageJsonPath)
          }
        }
        if (projectRoot) {
          for (const configFile of ['package.json', 'qua.plugins.json', 'plugins/qua.plugins.json']) {
            const candidate = resolve(projectRoot, configFile)
            if (existsSync(candidate)) {
              this.addWatchFile(candidate)
            }
          }
        }
      }
      catch (error) {
        logPluginMessage(`Plugin discovery failed: ${error}`, 'warn')
        discoveredPlugins = []
      }
    },

    resolveId(id) {
      if (generateVirtualRegistry && id === VIRTUAL_PLUGIN_REGISTRY_ID) {
        return RESOLVED_VIRTUAL_ID
      }
    },

    load(id) {
      if (generateVirtualRegistry && id === RESOLVED_VIRTUAL_ID) {
        return generateVirtualPluginRegistry(discoveredPlugins)
      }
    },

    generateBundle() {
      if (discoveredPlugins.length > 0) {
        logPluginMessage(`Bundled ${discoveredPlugins.length} QuaJS plugins`, 'info')
      }
    },
  }
}

/**
 * Generate virtual plugin registry module code
 */
function generateVirtualPluginRegistry(plugins: VirtualPluginRegistryEntry[]): string {
  if (plugins.length === 0) {
    return `
export const plugins = {}
export const pluginMeta = []
export const hasPlugins = false
`
  }

  const entryToIdentifier = new Map<string, string>()
  const usedIdentifiers = new Set<string>()
  const importLines: string[] = []

  for (const plugin of plugins) {
    let moduleId = entryToIdentifier.get(plugin.entry)
    if (!moduleId) {
      const baseId = generatePluginModuleId(plugin.name)
      moduleId = baseId
      let suffix = 2
      while (usedIdentifiers.has(moduleId)) {
        moduleId = `${baseId}_${suffix++}`
      }
      usedIdentifiers.add(moduleId)
      entryToIdentifier.set(plugin.entry, moduleId)
      importLines.push(`import * as ${moduleId} from ${JSON.stringify(plugin.entry)}`)
    }
  }

  const imports = importLines.join('\n')

  const pluginExports = plugins
    .map((plugin) => {
      const moduleId = entryToIdentifier.get(plugin.entry)!
      return `  ${JSON.stringify(plugin.name)}: ${moduleId}`
    })
    .join(',\n')

  const metadata = JSON.stringify(
    plugins.map(plugin => ({
      name: plugin.name,
      decorators: plugin.decorators,
      apis: plugin.apis,
    })),
    null,
    2,
  )

  return `${imports}

export const plugins = {
${pluginExports}
}

export const pluginMeta = ${metadata}

export const hasPlugins = true

/**
 * Get a plugin by name
 */
export function getPlugin(name: string) {
  return plugins[name]
}

/**
 * Get all plugin names
 */
export function getPluginNames(): string[] {
  return Object.keys(plugins)
}

/**
 * Check if a plugin is available
 */
export function hasPlugin(name: string): boolean {
  return name in plugins
}
`
}
