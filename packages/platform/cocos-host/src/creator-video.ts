import type { QuaLixClipHandle } from '@quajs/qualix'
import type { CocosCreatorVideoBridge } from './creator'
import type { CocosHostSpriteOptions } from './index'
import { openQuaLix } from '@quajs/qualix'
import { createDomVideoPaint } from './creator-dom-video'

export interface CreatorNativeVideoDecoder {
  create: (path: string) => number
  project: (id: number, loop: boolean, muted: boolean, volume: number, rate: number, seekMs: number) => void
  frame: (id: number) => { positionMs: number, durationMs: number, rate: number, ready: number, ended?: number, error: number, pixels?: ArrayBuffer, width?: number, height?: number, frameMs?: number }
  dispose: (id: number) => void
}

/** QuaLix (.qlx) frame player on Sprite textures, SDK VideoPlayer on Web, or AVFoundation on macOS. */
export function createCreatorVideoBridge(cc: Record<string, any>, decoder?: CreatorNativeVideoDecoder, filterMaterial?: (options: CocosHostSpriteOptions) => any): CocosCreatorVideoBridge | undefined {
  if (!decoder && (cc.sys?.isNative || !cc.VideoPlayer) && !(cc.Texture2D && cc.SpriteFrame && cc.Sprite && cc.director))
    return undefined
  const handles = new Map<any, { resource: unknown, playbackId?: string, signature?: string, sprite?: any, dom?: ReturnType<typeof createDomVideoPaint>, material?: any, filter?: string, update: (options: CocosHostSpriteOptions) => void, dispose: () => void }>()
  return {
    project(node, resource, options) {
      let handle = handles.get(node)
      if (handle && (handle.resource !== resource.native || handle.playbackId !== options.video?.playbackId)) {
        handle.dispose()
        handle.material?.destroy()
        handles.delete(node)
        handle = undefined
      }
      if (!handle) {
        let completed = false
        const finish = (outcome: 'ended' | 'error') => {
          if (completed || !options.video?.onResult)
            return
          completed = true
          options.video.onResult(outcome)
        }
        const qualixBytes = (resource.native as { __quaQualixBytes?: Uint8Array } | undefined)?.__quaQualixBytes
        if (qualixBytes) {
          const texture = new cc.Texture2D()
          const spriteFrame = new cc.SpriteFrame()
          const sprite = node.addComponent(cc.Sprite)
          sprite.sizeMode = cc.Sprite.SizeMode.CUSTOM
          const nowMs = () => cc.sys?.now?.() ?? (typeof performance !== 'undefined' ? performance.now() : Date.now())
          let clip: QuaLixClipHandle | undefined
          let rgbaBuffer: Uint8ClampedArray | undefined
          let stopped = false
          let sized = false
          let loop = true
          let paused = false
          let rate = 1
          let anchorPosMs = 0
          let anchorNowMs = nowMs()
          let appliedSeekKey = ''
          let lastFrame = -1

          const positionAt = (now: number) => {
            if (!clip)
              return anchorPosMs
            const durationMs = clip.info.durationMs
            const elapsed = paused ? anchorPosMs : anchorPosMs + Math.max(0, now - anchorNowMs) * rate
            if (!loop)
              return Math.min(durationMs, Math.max(0, elapsed))
            return durationMs > 0 ? ((elapsed % durationMs) + durationMs) % durationMs : 0
          }

          const uploadFrame = (frameIndex: number, posMs: number) => {
            if (!clip)
              return
            const decoded = clip.decode(frameIndex)
            const expectedBytes = decoded.width * decoded.height * 4
            if (!rgbaBuffer || rgbaBuffer.length !== expectedBytes)
              rgbaBuffer = new Uint8ClampedArray(expectedBytes)
            decoded.toRgba8(rgbaBuffer)
            if (!sized) {
              texture.reset({ width: decoded.width, height: decoded.height, format: cc.Texture2D.PixelFormat.RGBA8888 })
              spriteFrame.texture = texture
              sprite.spriteFrame = spriteFrame
              sized = true
            }
            texture.uploadData(rgbaBuffer)
            lastFrame = frameIndex
            node.__quaVideo = {
              positionMs: posMs,
              durationMs: clip.info.durationMs,
              rate: paused ? 0 : rate,
              ready: 1,
              ended: completed ? 1 : 0,
              error: 0,
              width: decoded.width,
              height: decoded.height,
              backend: 'qualix',
              decodedFrames: (node.__quaVideo?.decodedFrames ?? 0) + 1,
            }
          }

          const updateFrame = () => {
            if (stopped || !clip)
              return
            try {
              const durationMs = clip.info.durationMs
              const elapsed = paused ? anchorPosMs : anchorPosMs + Math.max(0, nowMs() - anchorNowMs) * rate
              const finished = !loop && durationMs > 0 && elapsed >= durationMs
              const posMs = finished
                ? durationMs
                : loop && durationMs > 0
                  ? ((elapsed % durationMs) + durationMs) % durationMs
                  : Math.max(0, elapsed)
              const frameCount = clip.info.frames
              const rawIndex = clip.info.fpsNum > 0 && clip.info.fpsDen > 0
                ? Math.floor((posMs * clip.info.fpsNum) / (1000 * clip.info.fpsDen))
                : 0
              const frameIndex = finished
                ? Math.max(0, frameCount - 1)
                : Math.min(Math.max(0, frameCount - 1), Math.max(0, rawIndex))
              if (frameIndex !== lastFrame || (finished && !completed))
                uploadFrame(frameIndex, posMs)
              if (finished && !completed)
                finish('ended')
            }
            catch {
              stopped = true
              finish('error')
            }
          }

          cc.director.on(cc.Director.EVENT_BEFORE_DRAW, updateFrame)
          void openQuaLix(qualixBytes).then((opened) => {
            if (stopped) {
              opened.close()
              return
            }
            clip = opened
            anchorNowMs = nowMs()
            updateFrame()
          }).catch(() => {
            if (!stopped) {
              stopped = true
              finish('error')
            }
          })

          handle = {
            resource: resource.native,
            sprite,
            update: (projection) => {
              const video = projection.video ?? {}
              const now = nowMs()
              anchorPosMs = positionAt(now)
              anchorNowMs = now
              loop = video.loop ?? true
              paused = video.paused === true
              rate = typeof video.playbackRate === 'number' && Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1
              const seekKey = video.seekMs !== undefined ? `seek:${video.seekMs}` : !appliedSeekKey && video.offsetMs !== undefined ? `offset:${video.offsetMs}` : appliedSeekKey
              if (seekKey !== appliedSeekKey) {
                appliedSeekKey = seekKey
                anchorPosMs = Math.max(0, video.seekMs ?? video.offsetMs ?? 0)
                lastFrame = -1
              }
              if (clip)
                updateFrame()
            },
            dispose: () => {
              stopped = true
              cc.director.off(cc.Director.EVENT_BEFORE_DRAW, updateFrame)
              clip?.close()
              clip = undefined
              sprite.spriteFrame = null
              sprite.destroy()
              spriteFrame.destroy()
              texture.destroy()
              delete node.__quaVideo
            },
          }
          handle.update(options)
        }
        else if (decoder) {
          const id = decoder.create((resource.native as any).nativeUrl)
          if (!id)
            throw new Error('Creator native video decoder could not open imported resource.')
          const texture = new cc.Texture2D()
          const spriteFrame = new cc.SpriteFrame()
          const sprite = node.addComponent(cc.Sprite)
          sprite.sizeMode = cc.Sprite.SizeMode.CUSTOM
          let size = ''
          let stopped = false
          const updateFrame = () => {
            if (stopped)
              return
            const frame = decoder.frame(id)
            node.__quaVideo = { ...frame, frameMs: frame.frameMs ?? node.__quaVideo?.frameMs, pixels: undefined, backend: 'avfoundation', decodedFrames: (node.__quaVideo?.decodedFrames ?? 0) + (frame.pixels ? 1 : 0) }
            if (frame.ended)
              finish('ended')
            if (frame.error)
              finish('error')
            if (frame.error) {
              stopped = true
              throw new Error('Creator AVFoundation video decoding failed.')
            }
            if (frame.pixels && frame.width && frame.height) {
              const nextSize = `${frame.width}x${frame.height}`
              if (size !== nextSize) {
                texture.reset({ width: frame.width, height: frame.height, format: cc.Texture2D.PixelFormat.RGBA8888 })
                spriteFrame.texture = texture
                sprite.spriteFrame = spriteFrame
                size = nextSize
              }
              texture.uploadData(new Uint8Array(frame.pixels))
            }
          }
          cc.director.on(cc.Director.EVENT_BEFORE_DRAW, updateFrame)
          handle = { resource: resource.native, sprite, update: (projection) => {
            const video = projection.video ?? {}
            decoder.project(id, video.loop ?? true, video.muted ?? true, video.volume ?? 1, video.paused ? 0 : video.playbackRate ?? 1, video.seekMs ?? video.offsetMs ?? 0)
          }, dispose: () => {
            stopped = true
            cc.director.off(cc.Director.EVENT_BEFORE_DRAW, updateFrame)
            decoder.dispose(id)
            sprite.spriteFrame = null
            sprite.destroy()
            spriteFrame.destroy()
            texture.destroy()
            delete node.__quaVideo
          } }
        }
        else {
          if (cc.sys?.isNative || !cc.VideoPlayer)
            throw new Error('Cocos host requires QuaLix (.qlx), a native videoDecoder, or cc.VideoPlayer.')
          const player = node.addComponent(cc.VideoPlayer)
          player.playOnAwake = false
          player.keepAspectRatio = false
          player.stayOnBottom = true
          player.resourceType = cc.VideoPlayer.ResourceType.LOCAL
          let seekMs = -1
          let paused = false
          let ready = false
          const dom = createDomVideoPaint(() => player.nativeVideo)
          const started = () => {
            ready = true
            dom.paint()
            player.currentTime = Math.max(0, seekMs) / 1000
            if (!paused)
              player.play()
          }
          const ended = () => {
            if (!player.loop)
              finish('ended')
          }
          const failed = () => finish('error')
          node.on(cc.VideoPlayer.EventType.COMPLETED, ended)
          node.on(cc.VideoPlayer.EventType.ERROR, failed)
          node.on(cc.VideoPlayer.EventType.READY_TO_PLAY, started)
          handle = { resource: resource.native, dom, update: (projection) => {
            const video = projection.video ?? {}
            const wasPaused = paused
            paused = video.paused === true
            if (ready && paused !== wasPaused) {
              if (paused)
                player.pause()
              else player.play()
            }
            player.loop = video.loop ?? true
            player.mute = video.muted ?? true
            player.volume = video.volume ?? 1
            player.playbackRate = video.playbackRate ?? 1
            const seek = video.seekMs ?? video.offsetMs ?? 0
            if (seekMs !== seek) {
              seekMs = seek
              if (ready)
                player.currentTime = seek / 1000
            }
          }, dispose: () => {
            node.off(cc.VideoPlayer.EventType.COMPLETED, ended)
            node.off(cc.VideoPlayer.EventType.ERROR, failed)
            node.off(cc.VideoPlayer.EventType.READY_TO_PLAY, started)
            dom.dispose()
            player.stop()
            player.destroy()
          } }
          // Install controls/listeners before an already cached clip becomes ready.
          handle.update(options)
          player.clip = resource.native
        }
        handle.playbackId = options.video?.playbackId
        handles.set(node, handle)
      }
      const signature = JSON.stringify(options.video ?? {})
      if (handle.signature !== signature) {
        handle.update(options)
        handle.signature = signature
      }
      const filter = JSON.stringify(options.filter ?? {})
      if (filter === (handle.filter ?? '{}'))
        return
      handle.filter = filter
      handle.dom?.setFilter(options.filter)
      if (handle.sprite && filterMaterial) {
        const previous = handle.material
        handle.material = handle.sprite.customMaterial = filterMaterial(options)
        previous?.destroy()
      }
    },
    surround(node, opacity, blur) {
      const dom = handles.get(node)?.dom
      dom?.surround(opacity, blur)
      return Boolean(dom)
    },
    dispose(node) {
      const handle = handles.get(node)
      handle?.dispose()
      handle?.material?.destroy()
      handles.delete(node)
    },
  }
}
