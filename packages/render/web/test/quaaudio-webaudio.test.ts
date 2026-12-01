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
})
