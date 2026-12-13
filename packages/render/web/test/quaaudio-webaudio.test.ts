import { AudioRenderToLogicEvents } from '@quajs/plugin-audio/contracts'
import {
  buildSolidBankFromWavs,
  createQuaAudioPointer,
  encodeDecodedToWav,
  encodePcmToQuaAudio,
} from '@quajs/quaaudio'
import { QUA_AUDIO_SOLID_BANK_NAME, QUA_AUDIO_SOLID_BANK_RELATIVE_PATH } from '@quajs/quaaudio/quack'
import { describe, expect, it, vi } from 'vitest'
import { WebAudioAudioRuntime } from '../src/audio-runtime'

function installFakeAudioContext() {
  const createdBuffers: AudioBuffer[] = []
  class FakeGainNode {
    gain = {
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    }

    connect = vi.fn()
    disconnect = vi.fn()
  }
  class FakeAnalyserNode {
    fftSize = 2048
    connect = vi.fn()
    disconnect = vi.fn()
    getFloatTimeDomainData = vi.fn()
  }
  class FakeBufferSource {
    buffer: AudioBuffer | null = null
    loop = false
    playbackRate = { value: 1, setValueAtTime: vi.fn() }
    onended: (() => void) | null = null
    connect = vi.fn()
    disconnect = vi.fn()
    start = vi.fn()
    stop = vi.fn()
  }
  class FakeAudioContext {
    state: AudioContextState = 'running'
    sampleRate = 48_000
    currentTime = 0
    destination = {}
    resume = vi.fn(async () => {})
    close = vi.fn(async () => {})
    createGain = () => new FakeGainNode()
    createAnalyser = () => new FakeAnalyserNode()
    createBufferSource = () => new FakeBufferSource()
    decodeAudioData = vi.fn(async () => {
      throw new Error('browser decodeAudioData must not be called for QuaAudio payloads')
    })

    createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
      const chs = Array.from({ length: channels }, () => new Float32Array(length))
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (c: number) => chs[c]!,
        copyToChannel: (src: Float32Array, c: number, off = 0) => chs[c]!.set(src, off),
        copyFromChannel: (dst: Float32Array, c: number, off = 0) => dst.set(chs[c]!.subarray(off, off + dst.length)),
      } as AudioBuffer
      createdBuffers.push(buf)
      return buf
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext)
  return createdBuffers
}

function makeBaseBuses() {
  return {
    master: { id: 'master', gainDb: 0, muted: false },
    bgm: { id: 'bgm', gainDb: 0, muted: false },
    voice: { id: 'voice', gainDb: 0, muted: false },
    sfx: { id: 'sfx', gainDb: 0, muted: false },
    ambient: { id: 'ambient', gainDb: 0, muted: false },
  }
}

describe('webAudioAudioRuntime QuaAudio (.qaa + .qaab solid bank) integration', () => {
  it('decodes standalone .qaa and solid-bank QAAR pointers directly into Float32 AudioBuffers', async () => {
    const createdBuffers = installFakeAudioContext()
    try {
      const sr = 48_000
      const samples = new Int16Array(12_000)
      for (let i = 1000; i < 10_000; i++) {
        samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 12000)
      }
      const standaloneQaa = await encodePcmToQuaAudio(samples, { sampleRate: sr, channels: 1 })

      const wavBytes = encodeDecodedToWav({
        sampleRate: sr,
        channels: 1,
        totalSamples: samples.length,
        durationSeconds: samples.length / sr,
        mode: 'lossless',
        precision: 'int16',
        interleavedF32: Float32Array.from(samples, v => v / 32768),
        channelData: [Float32Array.from(samples, v => v / 32768)],
        exactPcmI32: Int32Array.from(samples),
      })
      const trackKey = 'default:audio/voice/001.ogg'
      const solidBank = await buildSolidBankFromWavs([{ key: trackKey, wavBytes, mode: 'lossless' }])
      const qaarStub = createQuaAudioPointer({
        bankPath: QUA_AUDIO_SOLID_BANK_RELATIVE_PATH,
        trackKey,
        sampleRate: sr,
        channels: 1,
        precision: 'int16',
        totalSamples: samples.length,
      })

      let bankFetchCount = 0
      const fakeAssets = {
        async getAsset(type: string, key: string) {
          if (type === 'audio' && key === 'bgm/theme.qaa') {
            return { data: standaloneQaa }
          }
          if (type === 'audio' && key === 'voice/001.ogg') {
            return { data: qaarStub }
          }
          if (type === 'data' && key === QUA_AUDIO_SOLID_BANK_NAME) {
            bankFetchCount += 1
            return { data: solidBank }
          }
          throw new Error(`unexpected asset lookup: ${type}:${key}`)
        },
      } as any

      const runtime = new WebAudioAudioRuntime(() => fakeAssets, { emit: () => {} })
      await runtime.sync({
        revision: 1,
        unlocked: true,
        buses: {
          master: { id: 'master', gainDb: 0, muted: false },
          bgm: { id: 'bgm', gainDb: 0, muted: false },
          voice: { id: 'voice', gainDb: 0, muted: false },
          sfx: { id: 'sfx', gainDb: 0, muted: false },
          ambient: { id: 'ambient', gainDb: 0, muted: false },
        },
        bgm: {
          id: 'bgm-1',
          kind: 'bgm',
          assetKey: 'bgm/theme.qaa',
          state: 'playing',
          loop: true,
          gainDb: 0,
          playbackRate: 1,
        },
        voices: [
          {
            id: 'voice-1',
            kind: 'voice',
            assetKey: 'voice/001.ogg',
            state: 'playing',
            loop: false,
            gainDb: 0,
            playbackRate: 1,
          },
        ],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)

      expect(createdBuffers).toHaveLength(2)
      expect(createdBuffers[0]!.length).toBe(12_000)
      expect(createdBuffers[1]!.length).toBe(12_000)
      expect(bankFetchCount).toBe(1)
      await runtime.destroy()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('isolates SFX buffer cache from one-shot voice cache churn and caps idle voice buffers to 2', async () => {
    installFakeAudioContext()
    try {
      const sr = 24_000
      const samples = new Int16Array(6_000)
      for (let i = 0; i < samples.length; i++) {
        samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 8_000)
      }
      const qaa = await encodePcmToQuaAudio(samples, { sampleRate: sr, channels: 1 })

      const fetchCounts = new Map<string, number>()
      const fakeAssets = {
        async getAsset(_type: string, key: string) {
          fetchCounts.set(key, (fetchCounts.get(key) ?? 0) + 1)
          return { data: qaa }
        },
      } as any

      const runtime = new WebAudioAudioRuntime(() => fakeAssets, { emit: () => {} })

      // Cache an SFX buffer first, then let it finish
      await runtime.sync({
        revision: 1,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [],
        sfx: [{ id: 'sfx-1', kind: 'sfx', assetKey: 'sfx/click.qaa', state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)
      await runtime.sync({
        revision: 2,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)

      // Play 4 distinct one-shot voices sequentially -> idle voice cache must stay <= 2
      for (let i = 1; i <= 4; i++) {
        await runtime.sync({
          revision: 2 + i,
          unlocked: true,
          buses: makeBaseBuses(),
          voices: [{ id: `v-${i}`, kind: 'voice', assetKey: `voice/line-${i}.qaa`, state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
          sfx: [],
          ambients: [],
          requiredRuntimePackages: [],
        } as any)
      }

      // Replay the cached SFX -> must be a cache hit (fetch count remains 1), unaffected by voice churn!
      await runtime.sync({
        revision: 10,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [],
        sfx: [{ id: 'sfx-2', kind: 'sfx', assetKey: 'sfx/click.qaa', state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)
      expect(fetchCounts.get('sfx/click.qaa')).toBe(1)

      // Replay voice/line-1.qaa -> evicted from 2-entry idle voice cache, so fetched a second time
      await runtime.sync({
        revision: 11,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [{ id: 'v-1-replay', kind: 'voice', assetKey: 'voice/line-1.qaa', state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)
      expect(fetchCounts.get('voice/line-1.qaa')).toBe(2)

      await runtime.destroy()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('streams standalone .qaa tracks >= 15s in 2-second chunks without allocating a full-duration AudioBuffer', async () => {
    const createdBuffers = installFakeAudioContext()
    try {
      const sr = 8_000
      const totalSamples = sr * 16 // 16 seconds (>= 15s threshold)
      const samples = new Int16Array(totalSamples)
      for (let i = 0; i < totalSamples; i += 4) {
        samples[i] = 4_000
      }
      const longQaa = await encodePcmToQuaAudio(samples, { sampleRate: sr, channels: 1 })

      const fakeAssets = {
        async getAsset(_type: string, key: string) {
          if (key === 'bgm/long-theme.qaa') {
            return { data: longQaa }
          }
          throw new Error(`unexpected key: ${key}`)
        },
      } as any

      const runtime = new WebAudioAudioRuntime(() => fakeAssets, { emit: () => {} })
      await runtime.sync({
        revision: 1,
        unlocked: true,
        buses: makeBaseBuses(),
        bgm: {
          id: 'bgm-long',
          kind: 'bgm',
          assetKey: 'bgm/long-theme.qaa',
          state: 'playing',
          loop: true,
          gainDb: 0,
          playbackRate: 1,
        },
        voices: [],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)

      // Must only allocate small 2-second lookahead chunk buffers (16,000 frames), never a 128,000-frame full buffer
      expect(createdBuffers.length).toBeGreaterThanOrEqual(2)
      expect(createdBuffers.every(b => b.length <= sr * 2)).toBe(true)

      const entries = runtime.getPlaybackEntries()
      expect(entries).toHaveLength(1)
      expect(entries[0]!.id).toBe('bgm-long')
      expect(entries[0]!.state).toBe('playing')
      expect(entries[0]!.durationMs).toBeCloseTo(16_000, 1)

      await runtime.destroy()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('interrupts in-flight voice decoding before playback starts and emits trackId on decode error', async () => {
    const createdBuffers = installFakeAudioContext()
    try {
      let notifyFetchStarted!: () => void
      const voiceFetchStarted = new Promise<void>((resolve) => {
        notifyFetchStarted = resolve
      })
      let resolveVoiceBytes!: (value: { data: Uint8Array }) => void
      const fakeAssets = {
        getAsset(_type: string, key: string) {
          if (key === 'voice/slow.qaa') {
            notifyFetchStarted()
            return new Promise<{ data: Uint8Array }>((resolve) => {
              resolveVoiceBytes = resolve
            })
          }
          if (key === 'voice/corrupt.qaa') {
            return Promise.resolve({ data: new Uint8Array([0x51, 0x41, 0x41, 0x31, 0xFF]) })
          }
          return Promise.reject(new Error(`missing ${key}`))
        },
      } as any

      const emitted: Array<{ type: string, payload: any }> = []
      const runtime = new WebAudioAudioRuntime(() => fakeAssets, {
        emit: (type, payload) => {
          emitted.push({ type, payload })
        },
      })

      const syncPromise = runtime.sync({
        revision: 1,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [{ id: 'v-pending', kind: 'voice', assetKey: 'voice/slow.qaa', lineId: 'ch1:9', state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)

      // User advances while getAsset is still pending!
      await voiceFetchStarted
      const interrupted = runtime.interruptVoice('user-advance')
      expect(interrupted).toEqual([
        expect.objectContaining({
          channel: 'voice',
          id: 'v-pending',
          assetKey: 'voice/slow.qaa',
          lineId: 'ch1:9',
          reason: 'user-advance',
        }),
      ])

      const qaa = await encodePcmToQuaAudio(new Int16Array(2_400), { sampleRate: 24_000, channels: 1 })
      resolveVoiceBytes({ data: qaa })
      await syncPromise

      // Interrupted generation must not have started playback
      expect(runtime.getPlaybackEntries()).toEqual([])
      expect(createdBuffers).toHaveLength(0)

      // Corrupt payload must emit ERROR carrying trackId so AudioPlugin evicts it
      await runtime.sync({
        revision: 2,
        unlocked: true,
        buses: makeBaseBuses(),
        voices: [{ id: 'v-corrupt', kind: 'voice', assetKey: 'voice/corrupt.qaa', state: 'playing', loop: false, gainDb: 0, playbackRate: 1 }],
        sfx: [],
        ambients: [],
        requiredRuntimePackages: [],
      } as any)

      expect(emitted).toContainEqual({
        type: AudioRenderToLogicEvents.ERROR,
        payload: expect.objectContaining({
          trackId: 'v-corrupt',
          message: expect.any(String),
        }),
      })

      await runtime.destroy()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })
})
