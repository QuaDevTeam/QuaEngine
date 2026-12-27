import type { QuaWebDomLayerContext, QuaWebDomRendererLayer } from '@quajs/renderer-web/plugins/core'
import type { QuaRendererContext } from '../../context'
import { WebLayerAssets } from '@quajs/renderer-web/plugins/core'
import { defineComponent, h, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useAnimationClock } from '../../composables'
import { QuaRendererContextKey } from '../../context'

function createWebDomLayerContext(renderer: QuaRendererContext, doc: Document, layerAssets: WebLayerAssets): QuaWebDomLayerContext {
  return {
    renderer: undefined as never,
    controller: renderer.web,
    snapshot: renderer.web.getSnapshot(),
    document: doc,
    view: renderer.view.value,
    actions: renderer.actions,
    bindAssetUrl: layerAssets.bindAssetUrl,
    watchAssetUrl: layerAssets.watchAssetUrl,
  }
}

export type ResolvedVueWebLayer = QuaWebDomRendererLayer | {
  layer: QuaWebDomRendererLayer | undefined
  destroy?: () => void | Promise<void>
}

function isDirectWebLayer(value: ResolvedVueWebLayer): value is QuaWebDomRendererLayer {
  return typeof (value as QuaWebDomRendererLayer).render === 'function'
}

export function createVueWebLayerHostComponent(
  name: string,
  className: string,
  resolveWebLayer: ((options?: any) => ResolvedVueWebLayer | undefined) | undefined,
  defaultLayer?: QuaWebDomRendererLayer,
) {
  return defineComponent({
    name,
    props: {
      plane: {
        type: String,
        default: undefined,
      },
      driver: {
        type: Object,
        default: undefined,
      },
      webLayer: {
        type: Object,
        default: undefined,
      },
    },
    setup(props: any) {
      const renderer = inject(QuaRendererContextKey, undefined)
      const animationNow = useAnimationClock()
      const host = ref<HTMLElement>()
      let currentNode: Node | undefined
      let ownedLayer: QuaWebDomRendererLayer | undefined
      let ownedDestroy: (() => void | Promise<void>) | undefined
      const layerAssets = new WebLayerAssets(() => renderer?.assets.value)

      const getWebLayer = (): QuaWebDomRendererLayer | undefined => {
        if (props.webLayer) {
          return props.webLayer as QuaWebDomRendererLayer
        }
        if (defaultLayer) {
          return defaultLayer
        }
        if (!ownedLayer) {
          const resolved = resolveWebLayer?.({ plane: props.plane, driver: props.driver })
          if (resolved) {
            if (isDirectWebLayer(resolved)) {
              ownedLayer = resolved
            }
            else {
              ownedLayer = resolved.layer
              ownedDestroy = resolved.destroy
            }
          }
        }
        return ownedLayer
      }

      const disposeCurrent = () => {
        if (currentNode) {
          getWebLayer()?.dispose?.(currentNode)
          currentNode = undefined
        }
      }

      const sync = () => {
        const el = host.value
        const webLayer = getWebLayer()
        if (!el || !renderer || !webLayer) {
          return
        }
        layerAssets.release()
        const layerContext = createWebDomLayerContext(renderer, el.ownerDocument, layerAssets)
        const previousNode = currentNode
        const nextNode = webLayer.render(layerContext, previousNode) ?? undefined
        if (previousNode && previousNode !== nextNode) {
          webLayer.dispose?.(previousNode)
        }
        currentNode = nextNode
        if (nextNode) {
          if (el.firstChild !== nextNode || el.childNodes.length !== 1) {
            el.replaceChildren(nextNode)
          }
        }
        else if (el.childNodes.length > 0) {
          el.replaceChildren()
        }
      }

      watch(
        [host, () => renderer?.view.value, () => renderer?.assetRevision.value, () => props.plane],
        sync,
        { immediate: true, flush: 'post' },
      )

      watch(
        animationNow,
        () => {
          const el = host.value
          const webLayer = getWebLayer()
          if (!el || !renderer || !webLayer || !currentNode || !webLayer.update) {
            return
          }
          webLayer.update(createWebDomLayerContext(renderer, el.ownerDocument, layerAssets), currentNode)
        },
        { flush: 'post' },
      )

      onBeforeUnmount(() => {
        layerAssets.release()
        disposeCurrent()
        void ownedDestroy?.()
        ownedDestroy = undefined
        ownedLayer = undefined
      })

      return () => h('div', {
        ref: host,
        class: className,
        style: {
          position: 'absolute',
          inset: '0',
          pointerEvents: 'none',
        },
      })
    },
  })
}
