import type { SpineWebRendererPluginOptions } from '@quajs/renderer-web/plugins/spine'
import type { QuaSvelteRendererPlugin } from './core'
import { createSpineWebRendererPlugin } from '@quajs/renderer-web/plugins/spine'
import { defineSvelteRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/spine'

export type SpineSvelteRendererPluginOptions = SpineWebRendererPluginOptions

export function createSpineRendererPlugin(options: SpineSvelteRendererPluginOptions = {}): QuaSvelteRendererPlugin {
  const plugin = createSpineWebRendererPlugin(options)
  return defineSvelteRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-svelte/spine',
  })
}

export const createSpineSvelteRendererPlugin = createSpineRendererPlugin
export const spineRendererPlugin = createSpineRendererPlugin()
export const spineSvelteRendererPlugin = spineRendererPlugin
