import type { EmbedWebRendererPluginOptions } from '@quajs/renderer-web/plugins/embed'
import type { QuaReactRendererPlugin } from './core'
import { createEmbedWebRendererPlugin } from '@quajs/renderer-web/plugins/embed'
import { defineReactRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/embed'

export type EmbedReactRendererPluginOptions = EmbedWebRendererPluginOptions

export function createEmbedRendererPlugin(options: EmbedReactRendererPluginOptions = {}): QuaReactRendererPlugin {
  const plugin = createEmbedWebRendererPlugin(options)
  return defineReactRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-react/embed',
  })
}

export const createEmbedReactRendererPlugin = createEmbedRendererPlugin
export const embedRendererPlugin = createEmbedRendererPlugin()
export const embedReactRendererPlugin = embedRendererPlugin
