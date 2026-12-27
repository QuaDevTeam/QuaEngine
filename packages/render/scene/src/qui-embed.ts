import type { AssetType } from '@quajs/assets'
import type { Live2DLookAtConfig, Live2DMotionProjection, Live2DParameterOverride } from '@quajs/plugin-live2d/contracts'
import type { NativeUiSurfaceEmbedProjection, NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import type {
  SceneHostEmbedHandle,
  SceneHostEmbedMountOptions,
  SceneHostLive2DHandle,
  SceneHostLive2DModelOptions,
  SceneHostNode,
  SceneHostSpineHandle,
  SceneHostSpineSkeletonOptions,
} from '@quajs/scene-host'
import type { SceneRendererHostContext } from './types'
import { sceneMediaBox } from '@quajs/quaui/scene'
import { RenderToLogicEvents } from '@quajs/render-core'
import { loadLive2DBundle } from './plugins/live2d'
import { loadSpineBundle } from './plugins/spine'

interface MountedQuiEmbedEntry {
  node: SceneHostNode
  parent?: SceneHostNode
  type?: string
  src?: string
  backendKind: 'embed' | 'live2d' | 'spine' | 'none'
  sourceSig?: string
  embedHandle?: SceneHostEmbedHandle
  live2dHandle?: SceneHostLive2DHandle
  spineHandle?: SceneHostSpineHandle
  disposeEvent?: () => void
}

/** Embedded QUI renderers outlive individual projection tree rebuilds by stable node key. */
export function createSceneSurfaceEmbed(host: SceneRendererHostContext) {
  const entries = new Map<string, MountedQuiEmbedEntry>()
  const seen = new Set<string>()
  const nodes = host.host.nodes
  const warnedTargets = new Set<string>()
  let disposed = false

  async function disposeEntry(key: string, entry: MountedQuiEmbedEntry) {
    entries.delete(key)
    entry.disposeEvent?.()
    try {
      await entry.embedHandle?.dispose()
      await entry.live2dHandle?.dispose()
      await entry.spineHandle?.dispose()
    }
    finally {
      nodes.destroyNode(entry.node)
    }
  }

  return {
    begin() {
      seen.clear()
      for (const entry of entries.values()) {
        if (entry.parent)
          nodes.removeChild(entry.parent, entry.node)
        entry.parent = undefined
      }
    },
    async present(
      scene: SceneRendererHostContext,
      overlayId: string,
      embed: NativeUiSurfaceEmbedProjection,
      node: Node,
      parent: SceneHostNode,
      provenance: Node['provenance'],
    ) {
      const key = JSON.stringify([overlayId, node.id, embed.type ?? '', embed.src ?? ''])
      const content = sceneMediaBox(node, {}).clip
      const clip = nodes.createNode('clip', { parent, name: `${node.id}:embed-clip` })
      nodes.setNodeTransform(clip, {
        x: content.x,
        y: content.y,
        width: content.width,
        height: content.height,
        clip: { x: 0, y: 0, width: content.width, height: content.height },
      })

      seen.add(key)
      const props = embed.props || {}
      const extraPackages = provenance?.requiredRuntimePackages || []
      const live2dModel = typeof props.model === 'string' && props.model ? props.model : embed.src
      const spineSkeleton = typeof props.skeleton === 'string' && props.skeleton ? props.skeleton : embed.src
      const desiredBackend: MountedQuiEmbedEntry['backendKind']
        = embed.type === 'live2d' && scene.host.live2d?.mountModel && typeof live2dModel === 'string' && scene.assets
          ? 'live2d'
          : embed.type === 'spine' && scene.host.spine?.mountSkeleton && typeof spineSkeleton === 'string' && scene.assets
            ? 'spine'
            : scene.host.embed?.mountEmbed
              ? 'embed'
              : 'none'

      let existing = entries.get(key)
      if (existing && (existing.type !== embed.type || existing.src !== embed.src || existing.backendKind !== desiredBackend)) {
        await disposeEntry(key, existing)
        existing = undefined
      }

      if (desiredBackend === 'live2d' && scene.assets && scene.host.live2d?.mountModel && live2dModel) {
        const source = {
          model: live2dModel,
          assetType: typeof props.assetType === 'string' ? props.assetType as AssetType : undefined,
          contentPackageId: provenance?.contentPackageId,
          requiredRuntimePackages: extraPackages,
        }
        const sourceSig = JSON.stringify([source, extraPackages])
        if (existing && existing.sourceSig === sourceSig && existing.live2dHandle) {
          nodes.appendChild(clip, existing.node)
          existing.parent = clip
          nodes.setNodeTransform(existing.node, { x: 0, y: 0, width: content.width, height: content.height })
          const bundle = await loadLive2DBundle(scene.assets, source, extraPackages)
          await existing.live2dHandle.update?.(toLive2DOptions(key, bundle, content, props, provenance))
          return
        }
        if (existing)
          await disposeEntry(key, existing)
        const embedNode = nodes.createNode('live2d', { parent: clip, name: `${node.id}:live2d` })
        nodes.setNodeTransform(embedNode, { x: 0, y: 0, width: content.width, height: content.height })
        nodes.setNodeMetadata?.(embedNode, { quiId: node.id, quiEmbedType: 'live2d', quiEmbedSrc: embed.src })
        const bundle = await loadLive2DBundle(scene.assets, source, extraPackages)
        const live2dHandle = await scene.host.live2d.mountModel(embedNode, toLive2DOptions(key, bundle, content, props, provenance))
        if (disposed || !seen.has(key)) {
          await live2dHandle.dispose()
          nodes.destroyNode(embedNode)
          return
        }
        const concurrent = entries.get(key)
        if (concurrent)
          await disposeEntry(key, concurrent)
        entries.set(key, {
          node: embedNode,
          parent: clip,
          type: embed.type,
          src: embed.src,
          backendKind: 'live2d',
          sourceSig,
          live2dHandle,
        })
        return
      }

      if (desiredBackend === 'spine' && scene.assets && scene.host.spine?.mountSkeleton && spineSkeleton) {
        const source = {
          skeleton: spineSkeleton,
          atlas: typeof props.atlas === 'string' ? props.atlas : undefined,
          assetType: typeof props.assetType === 'string' ? props.assetType as AssetType : undefined,
          premultipliedAlpha: typeof props.premultipliedAlpha === 'boolean' ? props.premultipliedAlpha : undefined,
          contentPackageId: provenance?.contentPackageId,
          requiredRuntimePackages: extraPackages,
        }
        const sourceSig = JSON.stringify([source, extraPackages])
        if (existing && existing.sourceSig === sourceSig && existing.spineHandle) {
          nodes.appendChild(clip, existing.node)
          existing.parent = clip
          nodes.setNodeTransform(existing.node, { x: 0, y: 0, width: content.width, height: content.height })
          const bundle = await loadSpineBundle(scene.assets, source, extraPackages)
          await existing.spineHandle.update?.(toSpineOptions(key, bundle, content, props, provenance))
          return
        }
        if (existing)
          await disposeEntry(key, existing)
        const embedNode = nodes.createNode('spine', { parent: clip, name: `${node.id}:spine` })
        nodes.setNodeTransform(embedNode, { x: 0, y: 0, width: content.width, height: content.height })
        nodes.setNodeMetadata?.(embedNode, { quiId: node.id, quiEmbedType: 'spine', quiEmbedSrc: embed.src })
        const bundle = await loadSpineBundle(scene.assets, source, extraPackages)
        const spineHandle = await scene.host.spine.mountSkeleton(embedNode, toSpineOptions(key, bundle, content, props, provenance))
        if (disposed || !seen.has(key)) {
          await spineHandle.dispose()
          nodes.destroyNode(embedNode)
          return
        }
        const concurrent = entries.get(key)
        if (concurrent)
          await disposeEntry(key, concurrent)
        entries.set(key, {
          node: embedNode,
          parent: clip,
          type: embed.type,
          src: embed.src,
          backendKind: 'spine',
          sourceSig,
          spineHandle,
        })
        return
      }

      const mountOptions: SceneHostEmbedMountOptions = {
        id: key,
        nodeId: node.id,
        ...(embed.type ? { type: embed.type } : {}),
        ...(embed.src ? { src: embed.src } : {}),
        width: content.width,
        height: content.height,
        ...(embed.props ? { props: embed.props } : {}),
        ...(provenance?.contentPackageId ? { contentPackageId: provenance.contentPackageId } : {}),
        ...(provenance?.requiredRuntimePackages?.length ? { requiredRuntimePackages: provenance.requiredRuntimePackages } : {}),
      }

      if (existing) {
        nodes.appendChild(clip, existing.node)
        existing.parent = clip
        nodes.setNodeTransform(existing.node, { x: 0, y: 0, width: content.width, height: content.height })
        nodes.setNodeMetadata?.(existing.node, { quiId: node.id, quiEmbedType: embed.type, quiEmbedSrc: embed.src })
        await existing.embedHandle?.update?.(mountOptions)
        return
      }

      const embedNode = nodes.createNode('embed', { parent: clip, name: `${node.id}:${embed.type || embed.src || 'embed'}` })
      nodes.setNodeTransform(embedNode, { x: 0, y: 0, width: content.width, height: content.height })
      nodes.setNodeMetadata?.(embedNode, { quiId: node.id, quiEmbedType: embed.type, quiEmbedSrc: embed.src })

      let embedHandle: SceneHostEmbedHandle | undefined
      let disposeEvent: (() => void) | undefined
      if (scene.host.embed?.mountEmbed) {
        embedHandle = await scene.host.embed.mountEmbed(embedNode, mountOptions)
        if (disposed || !seen.has(key)) {
          await embedHandle?.dispose()
          nodes.destroyNode(embedNode)
          return
        }
        disposeEvent = embedHandle?.onEvent?.((event, payload) => {
          void scene.emitRenderToLogic(RenderToLogicEvents.EMBED_EVENT, {
            mountId: key,
            nodeId: node.id,
            targetKind: 'qui',
            overlayId,
            ...(embed.type ? { type: embed.type } : {}),
            ...(embed.src ? { src: embed.src } : {}),
            event,
            ...(payload !== undefined ? { payload } : {}),
          }).catch(() => {})
        })
      }
      else {
        const warnKey = `${embed.type || ''}:${embed.src || ''}:${node.id}`
        if (!warnedTargets.has(warnKey)) {
          warnedTargets.add(warnKey)
          scene.reportWarning(`Scene host does not provide embed capability for "${embed.type || embed.src || node.id}".`, {
            plugin: 'qui-embed',
            type: embed.type,
            src: embed.src,
            nodeId: node.id,
          })
        }
      }

      const concurrent = entries.get(key)
      if (concurrent)
        await disposeEntry(key, concurrent)
      entries.set(key, {
        node: embedNode,
        parent: clip,
        type: embed.type,
        src: embed.src,
        backendKind: desiredBackend,
        embedHandle,
        disposeEvent,
      })
    },
    async finish() {
      const pending: Array<Promise<void>> = []
      for (const [key, entry] of entries) {
        if (!seen.has(key))
          pending.push(disposeEntry(key, entry))
      }
      await Promise.all(pending)
    },
    async dispose() {
      disposed = true
      seen.clear()
      const pending: Array<Promise<void>> = []
      for (const [key, entry] of entries)
        pending.push(disposeEntry(key, entry))
      await Promise.all(pending)
      entries.clear()
    },
  }
}

function toLive2DOptions(
  id: string,
  bundle: Awaited<ReturnType<typeof loadLive2DBundle>>,
  content: { width: number, height: number },
  props: Record<string, unknown>,
  provenance: Node['provenance'],
): SceneHostLive2DModelOptions {
  return {
    id,
    modelPath: bundle.modelPath,
    manifestJson: bundle.manifestJson,
    mocBytes: bundle.mocBytes,
    textures: bundle.textures,
    ...(bundle.physicsJson !== undefined ? { physicsJson: bundle.physicsJson } : {}),
    ...(bundle.poseJson !== undefined ? { poseJson: bundle.poseJson } : {}),
    expressions: bundle.expressions,
    motions: bundle.motions,
    width: content.width,
    height: content.height,
    expression: typeof props.expression === 'string' ? props.expression : undefined,
    motion: typeof props.motion === 'object' && props.motion !== null ? props.motion as Live2DMotionProjection : undefined,
    params: Array.isArray(props.params) ? props.params as readonly Live2DParameterOverride[] : undefined,
    autoBlink: typeof props.autoBlink === 'boolean' ? props.autoBlink : undefined,
    autoBreath: typeof props.autoBreath === 'boolean' ? props.autoBreath : undefined,
    physics: typeof props.physics === 'boolean' ? props.physics : undefined,
    lookAt: typeof props.lookAt === 'object' && props.lookAt !== null ? props.lookAt as Live2DLookAtConfig : undefined,
    contentPackageId: provenance?.contentPackageId,
  }
}

function toSpineOptions(
  id: string,
  bundle: Awaited<ReturnType<typeof loadSpineBundle>>,
  content: { width: number, height: number },
  props: Record<string, unknown>,
  provenance: Node['provenance'],
): SceneHostSpineSkeletonOptions {
  return {
    id,
    skeletonPath: bundle.skeletonPath,
    atlasPath: bundle.atlasPath,
    format: bundle.format,
    skeletonBytes: bundle.skeletonBytes,
    ...(bundle.skeletonText !== undefined ? { skeletonText: bundle.skeletonText } : {}),
    atlasText: bundle.atlasText,
    pages: bundle.pages,
    premultipliedAlpha: bundle.premultipliedAlpha,
    width: content.width,
    height: content.height,
    skin: typeof props.skin === 'string' ? props.skin : undefined,
    skins: Array.isArray(props.skins) ? props.skins.filter((s): s is string => typeof s === 'string') : undefined,
    defaultMix: typeof props.defaultMix === 'number' ? props.defaultMix : undefined,
    timeScale: typeof props.timeScale === 'number' ? props.timeScale : undefined,
    tracks: Array.isArray(props.tracks) ? props.tracks as SceneHostSpineSkeletonOptions['tracks'] : [],
    contentPackageId: provenance?.contentPackageId,
  }
}
