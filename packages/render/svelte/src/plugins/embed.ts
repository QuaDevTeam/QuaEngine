import type { EmbedWebRendererPluginOptions } from '@quajs/renderer-web/plugins/embed'
import type { QuaSvelteRendererPlugin } from './core'
import { createEmbedWebRendererPlugin } from '@quajs/renderer-web/plugins/embed'
import { defineSvelteRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/embed'

export type EmbedSvelteRendererPluginOptions = EmbedWebRendererPluginOptions

export function createEmbedRendererPlugin(options: EmbedSvelteRendererPluginOptions = {}): QuaSvelteRendererPlugin {
  const plugin = createEmbedWebRendererPlugin(options)
  return defineSvelteRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-svelte/embed',
  })
}

export const createEmbedSvelteRendererPlugin = createEmbedRendererPlugin
export const embedRendererPlugin = createEmbedRendererPlugin()
export const embedSvelteRendererPlugin = embedRendererPlugin
