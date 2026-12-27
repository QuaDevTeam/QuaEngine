import type { EmbedWebRendererPluginOptions } from '@quajs/renderer-web/plugins/embed'
import type { QuaVueRendererPlugin } from '../core'
import { createEmbedWebRendererPlugin } from '@quajs/renderer-web/plugins/embed'
import { defineVueRendererPlugin } from '../core'
import { createVueWebLayerHostComponent } from '../shared/web-layer'

export * from '@quajs/renderer-web/plugins/embed'

export type EmbedVueRendererPluginOptions = EmbedWebRendererPluginOptions

export const QuaEmbedLayer = createVueWebLayerHostComponent(
  'QuaEmbedLayer',
  'qua-embed-vue-layer',
  (options?: { plane?: string } & EmbedVueRendererPluginOptions) => {
    const plugin = createEmbedWebRendererPlugin(options)
    const plane = options?.plane || 'stage'
    return {
      layer: (plugin.layers || []).find(layer => layer.plane === plane) || plugin.layers?.[0],
      destroy: () => plugin.destroy?.(),
    }
  },
)

export function createEmbedVueRendererPlugin(options: EmbedVueRendererPluginOptions = {}): QuaVueRendererPlugin {
  const webPlugin = createEmbedWebRendererPlugin(options)
  return defineVueRendererPlugin({
    name: '@quajs/renderer-vue/embed',
    setup: webPlugin.setup,
    destroy: webPlugin.destroy,
    layers: (webPlugin.layers || []).map(webLayer => ({
      id: webLayer.id,
      order: webLayer.order,
      plane: webLayer.plane,
      slot: webLayer.id,
      component: createVueWebLayerHostComponent(
        `QuaEmbed${capitalize(webLayer.plane || 'stage')}Layer`,
        `qua-embed-vue-layer qua-embed-vue-layer--${webLayer.plane || 'stage'}`,
        () => webLayer,
        webLayer,
      ),
    })),
  })
}

export const createEmbedRendererPlugin = createEmbedVueRendererPlugin
export const embedVueRendererPlugin = createEmbedVueRendererPlugin()
export const embedRendererPlugin = embedVueRendererPlugin

function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value
}
