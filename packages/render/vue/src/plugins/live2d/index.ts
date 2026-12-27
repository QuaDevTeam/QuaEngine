import type { Live2DWebRendererPluginOptions } from '@quajs/renderer-web/plugins/live2d'
import type { QuaVueRendererPlugin } from '../core'
import { createLive2DWebRendererPlugin } from '@quajs/renderer-web/plugins/live2d'
import { defineVueRendererPlugin } from '../core'
import { createVueWebLayerHostComponent } from '../shared/web-layer'

export * from '@quajs/renderer-web/plugins/live2d'

export type Live2DVueRendererPluginOptions = Live2DWebRendererPluginOptions

export const QuaLive2DLayer = createVueWebLayerHostComponent(
  'QuaLive2DLayer',
  'qua-live2d-vue-layer',
  (options?: { plane?: string, driver?: Live2DWebRendererPluginOptions['driver'] }) => {
    const plugin = createLive2DWebRendererPlugin(options?.driver ? { driver: options.driver } : undefined)
    const plane = options?.plane || 'stage'
    return {
      layer: (plugin.layers || []).find(layer => layer.plane === plane) || plugin.layers?.[0],
      destroy: () => plugin.destroy?.(),
    }
  },
)

export function createLive2DVueRendererPlugin(options: Live2DVueRendererPluginOptions = {}): QuaVueRendererPlugin {
  const webPlugin = createLive2DWebRendererPlugin(options)
  return defineVueRendererPlugin({
    name: '@quajs/renderer-vue/live2d',
    setup: webPlugin.setup,
    destroy: webPlugin.destroy,
    layers: (webPlugin.layers || []).map(webLayer => ({
      id: webLayer.id,
      order: webLayer.order,
      plane: webLayer.plane,
      slot: webLayer.id,
      component: createVueWebLayerHostComponent(
        `QuaLive2D${capitalize(webLayer.plane || 'stage')}Layer`,
        `qua-live2d-vue-layer qua-live2d-vue-layer--${webLayer.plane || 'stage'}`,
        () => webLayer,
        webLayer,
      ),
    })),
  })
}

export const createLive2DRendererPlugin = createLive2DVueRendererPlugin
export const live2dVueRendererPlugin = createLive2DVueRendererPlugin()
export const live2dRendererPlugin = live2dVueRendererPlugin

function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value
}
