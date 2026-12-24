import type { RendererPlugin } from '@quajs/render-core'
import type { QuaWebDomRendererLayer } from '@quajs/renderer-web/plugins/core'
import type { QuaVueRendererLayer } from '../core'
import { createVueWebLayerHostComponent } from './web-layer'

const domLayerHosts = new WeakMap<QuaWebDomRendererLayer, QuaVueRendererLayer>()

/**
 * Layers of plugins that runtime packages contributed. A package ships one
 * renderer plugin for every web renderer, so its layers may be Vue components or
 * plain DOM layers.
 */
export function collectRuntimeVueLayers(plugins: readonly RendererPlugin[]): QuaVueRendererLayer[] {
  return plugins.flatMap(plugin => (plugin as { layers?: ReadonlyArray<QuaVueRendererLayer | QuaWebDomRendererLayer> }).layers || [])
    .map(layer => 'component' in layer ? layer : hostDomLayer(layer))
}

function hostDomLayer(layer: QuaWebDomRendererLayer): QuaVueRendererLayer {
  let hosted = domLayerHosts.get(layer)
  if (!hosted) {
    hosted = {
      id: layer.id,
      order: layer.order,
      plane: layer.plane,
      component: createVueWebLayerHostComponent(`QuaRuntimeLayer:${layer.id}`, 'qua-runtime-layer', undefined, {
        ...layer,
        render(context, previous) {
          const node = layer.render(context, previous)
          // The host element ignores pointers, which its content would inherit.
          if (node instanceof HTMLElement && !node.style.pointerEvents)
            node.style.pointerEvents = 'auto'
          return node
        },
      }),
    }
    domLayerHosts.set(layer, hosted)
  }
  return hosted
}
