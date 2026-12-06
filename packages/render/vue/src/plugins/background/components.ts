import type { ViewBackgroundProjection } from '@quajs/render-core'
import type { WebAssetTargetPackageId } from '@quajs/renderer-web'
import { resolveBackgroundLayers } from '@quajs/render-core'
import {
  backgroundLayerProjectionVars,
  backgroundMaskImageVars,
  backgroundMaskVars,
  backgroundProjectionVars,
  bindWebVideoElementSource,
  detachWebVideoElementSource,
  isQuaLixAssetUrl,
  normalizeBackgroundLayerAssetType,
  projectBackground,
  runtimePackageCandidatesFromMetadata,
} from '@quajs/renderer-web'
import { backgroundLayerVideoKey, crossfadeRootStyle, crossfadeSideStyle, projectBackgroundShaderCanvas, projectBackgroundVideoTransport, releaseBackgroundVideo } from '@quajs/renderer-web/plugins/background'
import { computed, defineComponent, h, onMounted, ref, watchEffect } from 'vue'
import { useProjectionProps } from '../../components/projection'
import { useAnimationClock, useAnimations, useAssetUrl, useBackground, useRendererActions } from '../../composables'
import { useQuaRenderer } from '../../context'

export const QuaBackground = defineComponent({
  name: 'QuaBackground',
  props: {
    assetName: String,
    background: Object,
  },
  setup(props) {
    const asset = useAssetUrl('images', () => props.assetName, () => runtimePackageCandidatesFromMetadata((props.background as any)?.metadata))
    const maskStyle = useBackgroundMaskStyle(
      () => (props.background as any)?.composition?.mask,
      () => runtimePackageCandidatesFromMetadata((props.background as any)?.metadata),
    )
    return () => h('img', {
      'class': 'qua-background',
      'src': asset.url.value,
      'alt': '',
      'style': mergeStyles(backgroundProjectionVars(props.background), maskStyle.value),
      'aria-hidden': 'true',
    })
  },
})

export const QuaVideoBackground = defineComponent({
  name: 'QuaVideoBackground',
  props: {
    video: {
      type: Object,
      required: true,
    },
    background: Object,
  },
  setup(props: any) {
    const targetPackageIds = () => runtimePackageCandidatesFromMetadata(props.video.metadata, props.background?.metadata)
    const { pipeline } = useQuaRenderer()
    const element = ref<HTMLVideoElement>()
    const videoAsset = useAssetUrl('video', () => props.video.assetName, targetPackageIds)
    watchEffect(() => {
      if (videoAsset.error.value)
        element.value?.dispatchEvent(new Event('error'))
    }, { flush: 'post' })
    const posterAsset = useAssetUrl('images', () => props.video.poster, targetPackageIds)
    const maskStyle = useBackgroundMaskStyle(() => props.background?.composition?.mask, () => runtimePackageCandidatesFromMetadata(props.background?.metadata, props.video.metadata))
    return () => {
      const videoUrl = videoAsset.url.value
      return h('video', {
        'key': props.video.playbackId,
        'ref': element,
        'class': 'qua-background qua-background--video',
        'src': isQuaLixAssetUrl(videoUrl) ? undefined : videoUrl,
        'poster': posterAsset.url.value,
        'autoplay': true,
        'playsinline': true,
        'loop': props.video.loop !== false,
        'muted': props.video.muted !== false,
        'volume': props.video.volume,
        'playbackRate': props.video.playbackRate,
        'onVnodeMounted': (vnode: any) => {
          projectBackgroundVideoTransport(vnode.el, props.video, pipeline.value)
          void bindWebVideoElementSource(vnode.el, videoUrl)
        },
        'onVnodeBeforeUnmount': (vnode: any) => {
          detachWebVideoElementSource(vnode.el)
          releaseBackgroundVideo(vnode.el)
        },
        'onVnodeUpdated': (vnode: any) => {
          projectBackgroundVideoTransport(vnode.el, props.video, pipeline.value)
          void bindWebVideoElementSource(vnode.el, videoUrl)
        },
        'style': mergeStyles(backgroundProjectionVars(props.background), maskStyle.value),
        'aria-hidden': 'true',
      })
    }
  },
})

export const QuaBackgroundLayerItem = defineComponent({
  name: 'QuaBackgroundLayerItem',
  props: {
    layer: {
      type: Object,
      required: true,
    },
  },
  setup(props: any) {
    const { pipeline } = useQuaRenderer()
    const assetType = computed(() => normalizeBackgroundLayerAssetType(props.layer.assetType))
    const mediaPackages = () => runtimePackageCandidatesFromMetadata(props.layer.video?.metadata, props.layer.metadata)
    const asset = useAssetUrl(assetType, () => props.layer.assetName, mediaPackages)
    const poster = useAssetUrl('images', () => props.layer.video?.poster, mediaPackages)
    const maskStyle = useBackgroundMaskStyle(() => props.layer.composition?.mask, () => runtimePackageCandidatesFromMetadata(props.layer.metadata))
    return () => {
      const layerUrl = asset.url.value
      return props.layer.assetType === 'video'
        ? h('video', {
            'class': ['qua-background-layer-item', 'qua-background-layer-item--video', props.layer.videoSlot === 'base' && 'qua-background qua-background--video', props.layer.visible === false ? 'is-hidden' : undefined],
            'src': isQuaLixAssetUrl(layerUrl) ? undefined : layerUrl,
            'autoplay': true,
            'playsinline': true,
            'loop': props.layer.video?.loop !== false,
            'muted': props.layer.video?.muted !== false,
            'volume': props.layer.video?.volume,
            'playbackRate': props.layer.video?.playbackRate,
            'onVnodeMounted': (vnode: any) => {
              projectBackgroundVideoTransport(vnode.el, props.layer.video, pipeline.value)
              void bindWebVideoElementSource(vnode.el, layerUrl)
            },
            'onVnodeBeforeUnmount': (vnode: any) => {
              detachWebVideoElementSource(vnode.el)
              releaseBackgroundVideo(vnode.el)
            },
            'onVnodeUpdated': (vnode: any) => {
              projectBackgroundVideoTransport(vnode.el, props.layer.video, pipeline.value)
              void bindWebVideoElementSource(vnode.el, layerUrl)
            },
            'poster': poster.url.value,
            'data-background-video-key': backgroundLayerVideoKey(props.layer),
            'data-background-layer-id': props.layer.id,
            'data-background-layer-type': props.layer.assetType || 'images',
            'style': mergeStyles(backgroundLayerProjectionVars(props.layer), maskStyle.value),
            'aria-hidden': 'true',
          })
        : h('img', {
            'class': ['qua-background-layer-item', props.layer.visible === false ? 'is-hidden' : undefined],
            'src': layerUrl,
            'alt': '',
            'data-background-layer-id': props.layer.id,
            'data-background-layer-type': props.layer.assetType || 'images',
            'style': mergeStyles(backgroundLayerProjectionVars(props.layer), maskStyle.value),
            'aria-hidden': 'true',
          })
    }
  },
})

export const QuaLayeredBackground = defineComponent({
  name: 'QuaLayeredBackground',
  props: {
    layers: {
      type: Array,
      required: true,
    },
    background: Object,
  },
  setup(props: any, { slots }) {
    const maskStyle = useBackgroundMaskStyle(
      () => props.background?.composition?.mask,
      () => runtimePackageCandidatesFromMetadata(props.background?.metadata),
    )
    return () => h('div', { class: 'qua-layered-background', style: mergeStyles(backgroundProjectionVars(props.background), maskStyle.value) }, props.layers.map((layer: any) =>
      slots.layer?.({ layer }) || h(QuaBackgroundLayerItem, { key: layer.assetType === 'video' ? backgroundLayerVideoKey(layer) : layer.id, layer }),
    ))
  },
})

const QuaBackgroundShader = defineComponent({
  props: { background: { type: Object, required: true } },
  setup(props) {
    const { pipeline, view } = useQuaRenderer()
    const root = ref<HTMLElement>()
    const ready = ref(false)
    const sync = () => {
      void view.value
      const canvas = projectBackgroundShaderCanvas(pipeline.value, props.background as any)
      if (canvas && root.value?.firstChild !== canvas)
        root.value?.replaceChildren(canvas)
      ready.value = Boolean(canvas)
    }
    onMounted(sync)
    watchEffect(sync, { flush: 'post' })
    return () => {
      const background = props.background as any
      const from = background.shaderTransition?.pictures?.from
      const incoming = new Set(background.shaderTransition?.incomingLayerIds)
      const layers = from ? resolveBackgroundLayers(from) : background.layers?.filter((layer: any) => !incoming.has(layer.id)) ?? []
      return h('div', { class: 'qua-background-transition' }, [
        ready.value ? null : h(QuaLayeredBackground, { layers, background: from ?? background }),
        h('div', { ref: root, class: 'qua-background-shader' }),
      ])
    }
  },
})

export const QuaBackgroundProjection = defineComponent({
  name: 'QuaBackgroundProjection',
  props: {
    background: {
      type: Object,
      required: true,
    },
  },
  setup(props: any) {
    const { pipeline, view } = useQuaRenderer()
    const videoRoot = ref<HTMLElement>()
    const shaderSlot = ref<HTMLElement>()
    const shaderReady = ref(false)
    let previousScopes = new Map<string, number>()
    let nextScope = 0
    watchEffect(() => {
      void view.value
      const root = videoRoot.value
      const slot = shaderSlot.value
      const background: ViewBackgroundProjection = props.background
      const canvas = root && slot && background.shaderTransition ? projectBackgroundShaderCanvas(pipeline.value, background, root) : undefined
      if (canvas && slot?.firstChild !== canvas)
        slot?.replaceChildren(canvas)
      shaderReady.value = Boolean(canvas)
    }, { flush: 'post' })
    return () => {
      const background: ViewBackgroundProjection = props.background
      const fade = background.crossfade
      const shader = background.shaderTransition?.pictures
      const replacement = fade ?? shader
      const sides = replacement ? [replacement.from, replacement.to] : [background]
      if (sides.some(side => side.video || side.layers?.some(layer => layer.assetType === 'video'))) {
        const used = new Set<number>()
        const scopes = new Map<string, number>()
        const children = sides.map((side, i) => {
          const layers = [...resolveBackgroundLayers(side)]
          const media = layers.filter(layer => layer.assetType === 'video').map(backgroundLayerVideoKey)
          if (!media.length)
            media.push(`image-side:${i}`)
          const existing = media.map(id => previousScopes.get(id)).find(key => key !== undefined && !used.has(key))
          const key = existing ?? nextScope++
          used.add(key)
          for (const id of media)
            scopes.set(id, key)
          const style = fade
            ? crossfadeSideStyle(fade.progress, i === 1)
            : shader ? { position: 'absolute', inset: '0', visibility: i || shaderReady.value ? 'hidden' : 'visible' } : { display: 'contents' }
          return h('div', { key, style }, [h(QuaLayeredBackground, { layers, background: side })])
        })
        previousScopes = scopes
        if (shader)
          children.push(h('div', { key: 'shader', ref: shaderSlot, class: 'qua-background-shader' }))
        // Retain the same video instances when their pixels become inputs to a dissolve or shader.
        return h('div', { ref: videoRoot, class: fade ? 'qua-background-crossfade' : shader ? 'qua-background-video-transition' : undefined, style: replacement ? crossfadeRootStyle : { display: 'contents' } }, children)
      }
      previousScopes.clear()
      if (background.crossfade) {
        const { from, to, progress } = background.crossfade
        return h('div', { key: background.preparationId, class: 'qua-background-crossfade', style: crossfadeRootStyle }, [from, to].map((side, i) => h('div', { key: i, style: crossfadeSideStyle(progress, i === 1) }, [
          h(QuaLayeredBackground, { layers: [...resolveBackgroundLayers(side)], background: side }),
        ])))
      }
      if (background.shaderTransition) {
        return h(QuaBackgroundShader, { key: background.preparationId, background })
      }
      if (background.mode === 'video' && background.video) {
        return h(QuaVideoBackground, { video: background.video, background })
      }
      if (background.mode === 'layered') {
        return h(QuaLayeredBackground, { layers: [...resolveBackgroundLayers(background)], background })
      }
      return background.assetName
        ? h(QuaBackground, { assetName: background.assetName, background })
        : null
    }
  },
})

function useBackgroundMaskStyle(
  getMask: () => { assetName?: string, assetType?: string } | undefined,
  targetPackageId?: () => WebAssetTargetPackageId | undefined,
) {
  const assetType = computed(() => normalizeBackgroundLayerAssetType(getMask()?.assetType))
  const asset = useAssetUrl(assetType, () => getMask()?.assetName, targetPackageId)
  return computed(() => mergeStyles(
    backgroundMaskVars(getMask()),
    backgroundMaskImageVars(asset.url.value),
  ))
}

function mergeStyles(
  ...styles: Array<Record<string, string | number> | undefined>
): Record<string, string | number> | undefined {
  const merged = Object.assign({}, ...styles.filter(Boolean))
  return Object.keys(merged).length > 0 ? merged : undefined
}

export const QuaBackgroundLayer = defineComponent({
  name: 'QuaBackgroundLayer',
  setup(_, { slots }) {
    const background = useBackground()
    const animations = useAnimations()
    const animationNow = useAnimationClock()
    const actions = useRendererActions()
    const projectedBackground = computed(() => projectBackground(background.value, animations.value, animationNow.value))
    return () => h('div', { class: 'qua-background-layer' }, slots.default?.({ ...useProjectionProps(), background: background.value, actions }) || [
      projectedBackground.value ? h(QuaBackgroundProjection, { background: projectedBackground.value }) : null,
    ])
  },
})
