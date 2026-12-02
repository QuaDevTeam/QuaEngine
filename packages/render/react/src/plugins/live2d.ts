import type { Live2DWebRendererPluginOptions } from '@quajs/renderer-web/plugins/live2d'
import type { QuaReactRendererPlugin } from './core'
import { createLive2DWebRendererPlugin } from '@quajs/renderer-web/plugins/live2d'
import { defineReactRendererPlugin } from './core'

export * from '@quajs/renderer-web/plugins/live2d'

export type Live2DReactRendererPluginOptions = Live2DWebRendererPluginOptions

export function createLive2DRendererPlugin(options: Live2DReactRendererPluginOptions = {}): QuaReactRendererPlugin {
  const plugin = createLive2DWebRendererPlugin(options)
  return defineReactRendererPlugin({
    ...plugin,
    name: '@quajs/renderer-react/live2d',
  })
}

export const createLive2DReactRendererPlugin = createLive2DRendererPlugin
export const live2dRendererPlugin = createLive2DRendererPlugin()
export const live2dReactRendererPlugin = live2dRendererPlugin
