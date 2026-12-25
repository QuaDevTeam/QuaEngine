import type { QuaAssets } from '@quajs/assets'
import type { AudioSpatialProjection, AudioViewProjection } from '@quajs/plugin-audio/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import { Pipeline } from '@quajs/pipeline'
import { AUDIO_PLUGIN_ID, AUDIO_ROOM_PRESETS, AUDIO_SPATIAL_PRESETS, createInitialAudioProjection } from '@quajs/plugin-audio/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebAudioRendererController } from '../src/audio-controller'
import { getWebAudioPlaybackEntries } from '../src/audio-playback'
import { WebAudioAudioRuntime } from '../src/audio-runtime'

class FakeAudioParam {
  value = 0
  setValueAtTime = vi.fn((value: number) => {
    this.value = value
  })

  linearRampToValueAtTime = vi.fn((value: number) => {
    this.value = value
  })

  cancelScheduledValues = vi.fn()
}

class FakeAudioNode {
  connected: FakeAudioNode[] = []
  connect = vi.fn((target: FakeAudioNode) => {
    this.connected.push(target)
    return target
  })

  disconnect = vi.fn(() => {
    this.connected = []
  })
}

class FakePannerNode extends FakeAudioNode {
  panningModel: PanningModelType = 'equalpower'
  distanceModel: DistanceModelType = 'inverse'
  refDistance = 1
  maxDistance = 10000
  rolloffFactor = 1
  coneInnerAngle = 360
  coneOuterAngle = 360
  coneOuterGain = 0
  positionX = new FakeAudioParam()
  positionY = new FakeAudioParam()
  positionZ = new FakeAudioParam()
  orientationX = new FakeAudioParam()
  orientationY = new FakeAudioParam()
  orientationZ = new FakeAudioParam()
}

class FakeGainNode extends FakeAudioNode {
  gain = new FakeAudioParam()
}

class FakeBiquadFilterNode extends FakeAudioNode {
  type: BiquadFilterType = 'peaking'
  frequency = new FakeAudioParam()
  gain = new FakeAudioParam()
  Q = new FakeAudioParam()
  detune = new FakeAudioParam()
}

class FakeConvolverNode extends FakeAudioNode {
  normalize = true
  /** The browser scales a buffer that arrives while `normalize` is still set. */
  scaled = false
  private response: AudioBuffer | null = null
  get buffer() {
    return this.response
  }

  set buffer(value: AudioBuffer | null) {
    this.scaled = this.normalize
    this.response = value
  }
}

class FakeAnalyserNode extends FakeAudioNode {
  fftSize = 4096
  getFloatTimeDomainData = vi.fn((buf: Float32Array) => buf.fill(0))
}

class FakeBufferSourceNode extends FakeAudioNode {
  buffer: AudioBuffer | null = null
  loop = false
  playbackRate = new FakeAudioParam()
  onended: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
}

class FakeAudioContext {
  state: AudioContextState = 'running'
  currentTime = 0
  sampleRate = 48000
  destination = new FakeAudioNode()
  listener = {
    positionX: new FakeAudioParam(),
    positionY: new FakeAudioParam(),
    positionZ: new FakeAudioParam(),
    forwardX: new FakeAudioParam(),
    forwardY: new FakeAudioParam(),
    forwardZ: new FakeAudioParam(),
    upX: new FakeAudioParam(),
    upY: new FakeAudioParam(),
    upZ: new FakeAudioParam(),
  }

  panners: FakePannerNode[] = []
  convolvers: FakeConvolverNode[] = []
  createConvolver = vi.fn(() => {
    const convolver = new FakeConvolverNode()
    this.convolvers.push(convolver)
    return convolver
  })

  createBuffer = vi.fn((_channels: number, length: number, sampleRate: number) =>
    ({ length, sampleRate, duration: length / sampleRate, copyToChannel: vi.fn() }))

  createGain = vi.fn(() => new FakeGainNode())
  createBiquadFilter = vi.fn(() => new FakeBiquadFilterNode())
  createAnalyser = vi.fn(() => new FakeAnalyserNode())
  createPanner = vi.fn(() => {
    const panner = new FakePannerNode()
    this.panners.push(panner)
    return panner
  })

  createBufferSource = vi.fn(() => new FakeBufferSourceNode())
  decodeAudioData = vi.fn(async () => ({ duration: 2, length: 96000, numberOfChannels: 1, sampleRate: 48000 } as AudioBuffer))
  resume = vi.fn(async () => {})
  close = vi.fn(async () => {})
}

describe('@quajs/renderer-web HRTF spatial audio', () => {
  const originalAudioContext = globalThis.AudioContext

  afterEach(() => {
    globalThis.AudioContext = originalAudioContext
  })

  it('wires WebAudio PannerNode in HRTF mode, syncs listener, resolves character-follow, and exposes spatial playback telemetry', async () => {
    let createdContext: FakeAudioContext | undefined
    globalThis.AudioContext = class extends FakeAudioContext {
      constructor() {
        super()
        // eslint-disable-next-line ts/no-this-alias
        createdContext = this
      }
    } as unknown as typeof AudioContext

    const pipeline = new Pipeline()
    const assets = {
      on: vi.fn(),
      off: vi.fn(),
      getAsset: vi.fn(async () => ({
        id: 'audio:voice/whisper.wav',
        type: 'audio',
        name: 'voice/whisper.wav',
        data: new Uint8Array([82, 73, 70, 70]),
      })),
    } as unknown as QuaAssets

    let audioProjection: AudioViewProjection = {
      ...createInitialAudioProjection(),
      revision: 1,
      listener: { position: { x: 0, y: 1.5, z: 0 }, forward: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 } },
      voices: [{
        id: 'whisper-left',
        kind: 'voice',
        assetKey: 'voice/whisper.wav',
        state: 'playing',
        characterId: 'rin',
        spatial: { ...AUDIO_SPATIAL_PRESETS['whisper-left'] },
      }],
    }

    const viewState = (): QuaViewProjection => ({
      scene: undefined,
      layout: { preset: 'landscape', height: 1080, aspectRatio: 16 / 9, safeAspectRatio: 16 / 9 },
      background: undefined,
      characters: [{ id: 'rin', name: 'Rin', visible: true, position: { x: 1600, y: 540 } } as any],
      dialogue: undefined,
      choices: [],
      effects: [],
      ui: { visible: true, overlays: {} },
      animations: [],
      flowControl: { mode: 'idle', revision: 1 },
      plugins: { [AUDIO_PLUGIN_ID]: audioProjection },
    } as unknown as QuaViewProjection)

    const controller = new WebAudioRendererController({
      getPipeline: () => pipeline,
      getAssets: () => assets,
      getViewState: viewState,
    })
    controller.start()
    await controller.sync()

    expect(createdContext).toBeDefined()
    expect(createdContext!.listener.positionY.value).toBe(1.5)
    expect(createdContext!.panners).toHaveLength(1)
    const panner = createdContext!.panners[0]!
    expect(panner.panningModel).toBe('HRTF')
    expect(panner.positionX.value).toBeLessThan(-0.2)
    expect(panner.refDistance).toBeCloseTo(0.25, 4)

    const entries = getWebAudioPlaybackEntries(pipeline)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.spatial).toMatchObject({
      enabled: true,
      panningModel: 'hrtf',
      azimuthDeg: -85,
      bakedBinaural: false,
    })

    // Character-follow mode tracks Rin at stageX = 1600 (right of center)
    audioProjection = {
      ...audioProjection,
      revision: 2,
      voices: [{
        ...audioProjection.voices[0]!,
        spatial: { ...AUDIO_SPATIAL_PRESETS['follow-speaker'] },
      }],
    }
    await controller.sync()
    expect(panner.panningModel).toBe('HRTF')
    expect(panner.positionX.value).toBeGreaterThan(0.5)

    // Speakers output profile downgrades HRTF to equalpower
    audioProjection = {
      ...audioProjection,
      revision: 3,
      spatialOutputProfile: 'speakers',
    }
    await controller.sync()
    expect(panner.panningModel).toBe('equalpower')

    await controller.destroy()
  })

  it('feeds the room from spatial tracks and lets the old room ring out', async () => {
    let context!: FakeAudioContext
    globalThis.AudioContext = class extends FakeAudioContext {
      constructor() {
        super()
        // eslint-disable-next-line ts/no-this-alias
        context = this
      }
    } as unknown as typeof AudioContext
    const runtime = new WebAudioAudioRuntime(() => ({
      getAsset: async (_type: string, name: string) => ({ id: name, type: 'audio', name, data: new Uint8Array(4) }),
    }) as unknown as QuaAssets, { emit: () => {} })
    const track = (id: string, spatial?: AudioSpatialProjection) =>
      ({ id, kind: 'sfx' as const, assetKey: `${id}.wav`, state: 'playing' as const, spatial })
    const near: AudioSpatialProjection = { mode: 'polar', azimuthDeg: 30, distance: 1 }
    let projection: AudioViewProjection = {
      ...createInitialAudioProjection(),
      room: AUDIO_ROOM_PRESETS.hall,
      sfx: [track('flat'), track('near', near), track('far', { ...near, distance: 4 }), track('phones', { ...near, roomSend: 0 })],
    }
    await runtime.sync(projection)

    const [hall] = context.convolvers
    expect(context.convolvers).toHaveLength(1)
    expect(hall.scaled).toBe(false)
    expect(context.createBuffer).toHaveBeenCalledWith(2, expect.any(Number), 48000)
    const gains = context.createGain.mock.results.map(result => result.value as FakeGainNode)
    const sends = () => gains.filter(node => node.connected.includes(context.convolvers.at(-1)!)).map(node => node.gain.value)
    expect(sends()).toEqual([expect.closeTo(AUDIO_ROOM_PRESETS.hall.level), expect.closeTo(AUDIO_ROOM_PRESETS.hall.level / 2)])
    // The room returns into the bus, where the volume settings of the player apply.
    expect(gains).toContain(hall.connected[0])

    // Air takes treble from the distant source only.
    const shelves = context.createBiquadFilter.mock.results
      .map(result => result.value as FakeBiquadFilterNode)
      .filter(node => node.type === 'highshelf')
    expect(shelves.map(node => node.gain.value)).toEqual([expect.closeTo(0), expect.closeTo(-1.65), expect.closeTo(0)])

    projection = { ...projection, revision: 2, room: AUDIO_ROOM_PRESETS.corridor }
    await runtime.sync(projection)
    expect(context.convolvers).toHaveLength(2)
    expect(sends()).toEqual([expect.closeTo(AUDIO_ROOM_PRESETS.corridor.level), expect.closeTo(AUDIO_ROOM_PRESETS.corridor.level / 2)])
    expect(hall.connected).toHaveLength(1)

    projection = { ...projection, revision: 3, room: undefined }
    await runtime.sync(projection)
    expect(sends()).toEqual([])
    projection = { ...projection, revision: 4, room: AUDIO_ROOM_PRESETS.tunnel }
    await runtime.sync(projection)
    expect(hall.connected).toEqual([])
    await runtime.destroy()
  })
})
