import type { SpineWebRendererPluginOptions } from '@quajs/renderer-web/plugins/spine'
import type { QuaVueRendererPlugin } from '../core'
import { createSpineWebRendererPlugin } from '@quajs/renderer-web/plugins/spine'
import { defineVueRendererPlugin } from '../core'
import { createVueWebLayerHostComponent } from '../shared/web-layer'

export * from '@quajs/renderer-web/plugins/spine'

export type SpineVueRendererPluginOptions = SpineWebRendererPluginOptions

export const QuaSpineLayer = createVueWebLayerHostComponent(
  'QuaSpineLayer',
  'qua-spine-vue-layer',
  (options?: { plane?: string, driver?: SpineWebRendererPluginOptions['driver'] }) => {
    const plugin = createSpineWebRendererPlugin(options?.driver ? { driver: options.driver } : undefined)
    const plane = options?.plane || 'stage'
    return {
      layer: (plugin.layers || []).find(layer => layer.plane === plane) || plugin.layers?.[0],
      destroy: () => plugin.destroy?.(),
    }
  },
)

export function createSpineVueRendererPlugin(options: SpineVueRendererPluginOptions = {}): QuaVueRendererPlugin {
  const webPlugin = createSpineWebRendererPlugin(options)
  return defineVueRendererPlugin({
    name: '@quajs/renderer-vue/spine',
    setup: webPlugin.setup,
    destroy: webPlugin.destroy,
    layers: (webPlugin.layers || []).map(webLayer => ({
      id: webLayer.id,
      order: webLayer.order,
      plane: webLayer.plane,
      slot: webLayer.id,
      component: createVueWebLayerHostComponent(
        `QuaSpine${capitalize(webLayer.plane || 'stage')}Layer`,
        `qua-spine-vue-layer qua-spine-vue-layer--${webLayer.plane || 'stage'}`,
        () => webLayer,
        webLayer,
      ),
    })),
  })
}

export const createSpineRendererPlugin = createSpineVueRendererPlugin
export const spineVueRendererPlugin = createSpineVueRendererPlugin()
export const spineRendererPlugin = spineVueRendererPlugin

function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value
}
