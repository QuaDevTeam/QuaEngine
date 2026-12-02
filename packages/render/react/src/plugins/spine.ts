import type { SpineWebRendererPluginOptions } from '@quajs/renderer-web/plugins/spine'
import type { QuaReactRendererPlugin } from './core'
import { createSpineWebRendererPlugin } from '@quajs/renderer-web/plugins/spine'
import { defineReactRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/spine'

export type SpineReactRendererPluginOptions = SpineWebRendererPluginOptions

export function createSpineRendererPlugin(options: SpineReactRendererPluginOptions = {}): QuaReactRendererPlugin {
  const plugin = createSpineWebRendererPlugin(options)
  return defineReactRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-react/spine',
  })
}

export const createSpineReactRendererPlugin = createSpineRendererPlugin
export const spineRendererPlugin = createSpineRendererPlugin()
export const spineReactRendererPlugin = spineRendererPlugin
