import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Pipeline } from '@quajs/pipeline'
import { resolveQuaLixCliBinary } from '@quajs/qualix/quack'
import { RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindWebVideoElementSource, detachWebVideoElementSource, isQuaLixAssetUrl, WebAssetUrlHandle } from '../src/assets'
import { createBackgroundWebRendererPlugin, projectBackgroundVideoTransport, releaseBackgroundVideo } from '../src/plugins/background'

describe('web renderer QuaLix (.qlx) video playback', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('routes QLX asset URLs without native src errors, exposes canvas snapshots, and emits VIDEO_RESULT', async () => {
    const work = await mkdtemp(join(tmpdir(), 'web-qualix-test-'))
    const createdUrls = new Set<string>()
    let serial = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:qualix-test-${++serial}`
      createdUrls.add(url)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      createdUrls.delete(url)
    })

    const putCalls: Array<{ w: number, h: number }> = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((kind: string) => {
      if (kind !== '2d')
        return null
      return {
        createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: (image: ImageData) => {
          putCalls.push({ w: image.width, h: image.height })
        },
      } as unknown as CanvasRenderingContext2D
    })

    try {
      const cli = await resolveQuaLixCliBinary()
      const rawPath = join(work, 'clip.raw')
      const qlxPath = join(work, 'clip.qlx')
      execFileSync(cli, ['synth', rawPath, '16', '12', '4', 'srgb8', 'ui'])
      execFileSync(cli, ['encode-raw', rawPath, qlxPath, '16', '12', '24', 'srgb8', '2', '0', 'compact'])
      const qlxBytes = new Uint8Array(await readFile(qlxPath))

      const fakeAssets = {
        async getAsset(type: string, name: string) {
          if (type === 'video' && name === 'opening/clip.mp4') {
            return {
              id: 'video:opening/clip.mp4',
              type: 'video',
              name: 'opening/clip.mp4',
              mimeType: 'video/x-qualix',
              data: qlxBytes,
            }
          }
          throw new Error(`Unexpected lookup ${type}:${name}`)
        },
      } as any

      const handle = new WebAssetUrlHandle({
        getAssets: () => fakeAssets,
        getType: () => 'video',
        getName: () => 'opening/clip.mp4',
      })
      await handle.load()
      const resolvedUrl = handle.getState().url!
      expect(isQuaLixAssetUrl(resolvedUrl)).toBe(true)

      const pipeline = new Pipeline()
      const results: Array<{ id: string, outcome: string }> = []
      pipeline.on(RenderToLogicEvents.VIDEO_RESULT, ({ event }) => {
        results.push(event.payload as { id: string, outcome: string })
      })

      const video = document.createElement('video')
      document.body.append(video)
      video.autoplay = false
      const projection = { assetName: 'opening/clip.mp4', playbackId: 'vid-qlx-1', loop: false, muted: true }
      projectBackgroundVideoTransport(video, projection, pipeline)

      await bindWebVideoElementSource(video, resolvedUrl)
      expect(video.hasAttribute('src')).toBe(false)
      expect(video.videoWidth).toBe(16)
      expect(video.videoHeight).toBe(12)
      expect(video.readyState).toBe(4)
      expect((video as unknown as { __quaQualixCanvas?: HTMLCanvasElement }).__quaQualixCanvas).toBeInstanceOf(HTMLCanvasElement)
      expect(putCalls.length).toBeGreaterThanOrEqual(1)

      // Rebinding the same URL must keep the existing QLX player & canvas intact.
      const firstCanvas = (video as unknown as { __quaQualixCanvas?: HTMLCanvasElement }).__quaQualixCanvas
      await bindWebVideoElementSource(video, resolvedUrl)
      expect((video as unknown as { __quaQualixCanvas?: HTMLCanvasElement }).__quaQualixCanvas).toBe(firstCanvas)

      video.currentTime = 0.05
      video.dispatchEvent(new Event('ended'))
      await vi.waitFor(() => {
        expect(results).toEqual([{ id: 'vid-qlx-1', outcome: 'ended' }])
      })

      releaseBackgroundVideo(video)
      detachWebVideoElementSource(video)
      video.remove()
      handle.dispose({ defer: false })
      expect(isQuaLixAssetUrl(resolvedUrl)).toBe(false)
      expect(createBackgroundWebRendererPlugin().name).toBe('@quajs/renderer-web/background')
      await writeFile(join(work, 'done.txt'), 'ok')
    }
    finally {
      await rm(work, { recursive: true, force: true })
    }
  }, 60_000)
})
