/// <reference types="@quajs/script-compiler" />

import type { PluginOption } from 'vite'
import type { QuaEngineVitePluginOptions } from './core/types'

import process from 'node:process'
import { flattenPluginOptions, logPluginMessage } from './core/utils'
import { quaEnginePlugin } from './plugins/engine'
import { projectConfigPlugin } from './plugins/project-config'
import { quackPlugin } from './plugins/quack'
import { quaScriptCompilerPlugin } from './plugins/script-compiler'
import { webSecurityPlugin } from './plugins/web-security'

/**
 * Main QuaEngine Vite plugin that integrates all QuaEngine build pipeline components
 *
 * This plugin provides:
 * - QuaScript compilation with plugin support
 * - Automatic plugin discovery and bundling
 * - Asset bundling with Quack
 * - Development server enhancements
 * - Feature-plugin composition for pluggable dev HMR modules
 * - Hot module replacement for game assets and scripts
 */
export function quaEngine(options: QuaEngineVitePluginOptions = {}): PluginOption[] {
  const {
    projectConfig = { enabled: true },
    scriptCompiler = { enabled: true },
    pluginDiscovery = { enabled: true },
    assetBundling = { enabled: true },
    vitePlugins = [],
    webSecurity = { enabled: false },
    devServer,
  } = options
  const resolvedDevServer = {
    hotReloadScripts: true,
    watchAssets: true,
    ...devServer,
  }

  logPluginMessage('Initializing QuaEngine build pipeline', 'info')

  const plugins: PluginOption[] = []

  if (projectConfig !== false && (typeof projectConfig === 'boolean' || projectConfig.enabled !== false)) {
    plugins.push(projectConfigPlugin(projectConfig))
  }

  // Script compiler plugin (always first to transform qs`` literals)
  if (scriptCompiler.enabled !== false) {
    plugins.push(quaScriptCompilerPlugin(scriptCompiler))
  }

  // Engine plugin for plugin discovery and bundling
  if (pluginDiscovery.enabled !== false) {
    plugins.push(quaEnginePlugin(pluginDiscovery))
  }

  // Quack asset bundling plugin
  if (assetBundling.enabled !== false) {
    plugins.push(quackPlugin(assetBundling))
  }

  if (webSecurity.enabled === true) {
    plugins.push(webSecurityPlugin(webSecurity))
  }

  // Development server enhancements
  if (resolvedDevServer.hotReloadScripts || resolvedDevServer.watchAssets) {
    plugins.push(createDevServerPlugin(resolvedDevServer))
  }

  const composedPlugins = flattenPluginOptions([...plugins, ...vitePlugins])

  logPluginMessage(`Enabled ${composedPlugins.length} QuaEngine plugins`, 'info')

  return composedPlugins
}

/**
 * Development server enhancement plugin
 */
function createDevServerPlugin(devOptions: NonNullable<QuaEngineVitePluginOptions['devServer']>): PluginOption {
  return {
    name: 'qua-dev-server',
    configureServer(server) {
      if (process.env.NODE_ENV === 'production')
        return

      // Enhanced HMR for QuaEngine
      server.ws.on('connection', (ws) => {
        ws.send(
          JSON.stringify({
            type: 'custom',
            event: 'qua-engine-connected',
            data: {
              timestamp: Date.now(),
              features: {
                hotReloadScripts: devOptions.hotReloadScripts,
                watchAssets: devOptions.watchAssets,
              },
            },
          }),
        )
      })

      logPluginMessage('Development server enhanced for QuaEngine', 'info')
    },
  }
}

// Re-export individual plugins for advanced users
export { projectConfigPlugin, quackPlugin, quaEnginePlugin, quaScriptCompilerPlugin, webSecurityPlugin }

// Re-export types
export type { AssetBundleManifest, QuaEngineVitePluginOptions, VirtualPluginRegistryEntry } from './core/types'
export { flattenPluginOptions } from './core/utils'

// Default export
export default quaEngine
