import type { AssetType } from '@quajs/assets'
import type { NativeUiSurfaceMediaProjection as Media, NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import type { NativeUiColorMatrix } from '@quajs/quaui/scene'
import type { SceneHostNode } from '@quajs/scene-host'
import type { SceneRendererHostContext } from './types'
import { sceneMediaBox } from '@quajs/quaui/scene'
import { runtimePackageCandidatesFromMetadata } from './utils'

/** Media players outlive reconstruction of the surrounding projected nodes. */
export function createSceneSurfaceMedia(host: SceneRendererHostContext) {
  const layer = 'qui-media'
  const videos = new Map<string, { node: SceneHostNode, parent?: SceneHostNode }>()
  const audio = new Set<string>()
  const seen = new Set<string>()
  const nodes = host.host.nodes
  function finish() {
    host.releaseAudioHandles(layer, [...audio])
    for (const [key, entry] of videos) {
      if (seen.has(key))
        continue
      nodes.destroyNode(entry.node)
      host.setLayerResource(layer, key, undefined)
      videos.delete(key)
    }
  }
  return {
    begin() {
      seen.clear()
      audio.clear()
      // The UI plugin clears its transient hierarchy on an updated projection.
      for (const entry of videos.values()) {
        if (entry.parent)
          nodes.removeChild(entry.parent, entry.node)
        entry.parent = undefined
      }
    },
    /** Returns how to draw a video with another color filter. */
    async present(scene: SceneRendererHostContext, overlayId: string, kind: 'audio' | 'video', media: Media, node: Node, parent: SceneHostNode, overlay: Parameters<typeof runtimePackageCandidatesFromMetadata>[0], filter: readonly NativeUiColorMatrix[] = []) {
      const key = JSON.stringify([overlayId, node.id])
      const candidates = runtimePackageCandidatesFromMetadata(overlay)
      let resource
      for (const targetPackageId of candidates || []) {
        resource = await scene.resolveAsset(media.assetType as AssetType, media.assetName, { targetPackageId })
        if (resource)
          break
      }
      resource ||= await scene.resolveAsset(media.assetType as AssetType, media.assetName)
      if (!resource)
        return
      if (kind === 'audio') {
        audio.add(key)
        await scene.syncAudioHandle(layer, key, resource, {
          loop: media.looped,
          volume: media.muted ? 0 : media.volume ?? 1,
          playbackRate: media.playbackRate,
          playing: !!media.autoplay,
        })
        return
      }
      const box = sceneMediaBox(node, resource)
      const mask = nodes.createNode('clip', { parent })
      nodes.setNodeTransform(mask, { ...box.clip, clip: { ...box.clip, x: 0, y: 0 } })
      seen.add(key)
      let player = videos.get(key)
      if (!player) {
        player = { node: nodes.createNode('video', { parent: mask }) }
        videos.set(key, player)
      }
      else { nodes.appendChild(mask, player.node) }
      player.parent = mask
      nodes.setNodeTransform(player.node, { ...box.rect, x: box.rect.x - box.clip.x, y: box.rect.y - box.clip.y })
      const { node: playerNode } = player
      const draw = (color: readonly NativeUiColorMatrix[]) => nodes.setNodeSprite(playerNode, resource, { mode: 'video', ...(color.length ? { filter: { color } } : {}), video: {
        paused: !media.autoplay,
        loop: media.looped ?? false,
        muted: media.muted ?? false,
        volume: media.volume,
        playbackRate: media.playbackRate,
      } })
      draw(filter)
      scene.setLayerResource(layer, key, resource)
      return draw
    },
    finish,
    dispose() {
      seen.clear()
      audio.clear()
      finish()
      host.releaseLayerResources(layer)
    },
  }
}
