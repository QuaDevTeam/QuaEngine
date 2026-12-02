import type { Live2DWebRendererPluginOptions } from '@quajs/renderer-web/plugins/live2d'
import type { QuaSvelteRendererPlugin } from './core'
import { createLive2DWebRendererPlugin } from '@quajs/renderer-web/plugins/live2d'
import { defineSvelteRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/live2d'

export type Live2DSvelteRendererPluginOptions = Live2DWebRendererPluginOptions

export function createLive2DRendererPlugin(options: Live2DSvelteRendererPluginOptions = {}): QuaSvelteRendererPlugin {
  const plugin = createLive2DWebRendererPlugin(options)
  return defineSvelteRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-svelte/live2d',
  })
}

export const createLive2DSvelteRendererPlugin = createLive2DRendererPlugin
export const live2dRendererPlugin = createLive2DRendererPlugin()
export const live2dSvelteRendererPlugin = live2dRendererPlugin
