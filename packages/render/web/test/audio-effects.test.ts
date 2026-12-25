import type { QuaAssets } from '@quajs/assets'
import type { AudioLiveEffect } from '@quajs/audio-effects'
import type { AudioTrackProjection, AudioViewProjection } from '@quajs/plugin-audio/contracts'
import { AUDIO_LIVE_EFFECT_PRESETS, createAudioLiveEffectState, normalizeAudioLiveEffect } from '@quajs/audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'
import { createInitialAudioProjection } from '@quajs/plugin-audio/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebAudioAudioRuntime } from '../src/audio-runtime'

const RATE = 48000

const WEAK_SIGNAL: AudioLiveEffect = {
  params: { signal: { default: 1 } },
  steps: [
    { type: 'lowpass', frequency: { param: 'signal', from: 1200, to: 3400 } },
    { type: 'noise', levelDb: { param: 'signal', from: -24, to: -60 } },
  ],
}

function effect(params: Record<string, number> = {}, options: { durationMs?: number } = {}, name = 'weak-signal') {
  return createAudioLiveEffectState(name, normalizeAudioLiveEffect(name, WEAK_SIGNAL), params, options)
}

interface Processor {
  port: { onmessage?: (event: { data: unknown }) => void, postMessage: (data: unknown) => void }
  process: (inputs: Float32Array[][], outputs: Float32Array[][], values: Record<string, Float32Array>) => boolean
}

/** The class that the worklet registers, with the globals of its scope. */
async function loadProcessor(): Promise<(options: unknown) => { processor: Processor, replies: any[] }> {
  let Registered: any
  let replies: any[] = []
  vi.stubGlobal('sampleRate', RATE)
  vi.stubGlobal('AudioWorkletProcessor', class {
    port = { postMessage: (data: unknown) => replies.push(data) }
  })
  vi.stubGlobal('registerProcessor', (_name: string, processor: unknown) => {
    Registered = processor
  })
  vi.resetModules()
  await import('../src/worklets/live-effect')
  return (processorOptions) => {
    replies = []
    return { processor: new Registered({ processorOptions }), replies }
  }
}

function run(processor: Processor, input: Float32Array | undefined, values: Record<string, number>) {
  const output = new Float32Array(128)
  const params = Object.fromEntries(['amount', 'playing', 'p0'].map(name => [name, Float32Array.of(values[name] ?? 1)]))
  return { output, alive: processor.process([input ? [input] : []], [[output]], params) }
}

describe('live effect worklet', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('gives the samples of the shared processor and ends after the tail', async () => {
    const create = await loadProcessor()
    const state = effect({ signal: 0.5 })
    const { processor, replies } = create({ state, channels: 1, seed: 7, join: false })
    const chain = createAudioEffectChain(state, { sampleRate: RATE, channels: 1, seed: 7 })
    expect(replies).toEqual([{ type: 'ready', tailSeconds: chain.tailFrames / RATE }])
    const input = Float32Array.from({ length: 128 }, (_, index) => Math.sin(index / 5) / 4)
    for (let block = 0; block < 20; block++) {
      const expected = input.slice()
      chain.process([expected])
      expect(run(processor, input, { p0: 0.5 }).output).toEqual(expected)
    }

    // The source is over, but the processor stays until the playback is.
    for (let block = 0; block < 40; block++)
      expect(run(processor, undefined, { p0: 0.5, playing: 0 }).alive).toBe(true)
    processor.port.onmessage!({ data: { type: 'release', tailSeconds: 0.2 } })
    let blocks = 0
    while (run(processor, undefined, { p0: 0.5, playing: 0 }).alive)
      blocks++
    expect((blocks + 40) * 128 / RATE).toBeCloseTo(0.2, 1)
    expect(replies.at(-1)).toEqual({ type: 'done' })
  })

  it('stays clean until it is part of the graph, and says when it has faded out', async () => {
    const create = await loadProcessor()
    const { processor, replies } = create({ state: effect({ signal: 0 }), channels: 1, seed: 1, join: true })
    const input = new Float32Array(128).fill(0.25)
    expect(run(processor, input, { p0: 0 }).output).toEqual(input)
    processor.port.onmessage!({ data: { type: 'run' } })
    for (let block = 0; block < 20; block++)
      run(processor, input, { p0: 0 })
    expect(run(processor, input, { p0: 0 }).output).not.toEqual(input)
    processor.port.onmessage!({ data: { type: 'leave' } })
    for (let block = 0; block < 20; block++)
      run(processor, input, { p0: 0 })
    expect(replies.filter(reply => reply.type === 'left')).toHaveLength(1)
    expect(run(processor, input, { p0: 0 }).output).toEqual(input)
  })

  it('passes the track through when the page may not compile WebAssembly', async () => {
    const create = await loadProcessor()
    vi.stubGlobal('WebAssembly', { ...WebAssembly, Module: class {
      constructor() {
        throw new Error('blocked by the policy')
      }
    } })
    const { processor, replies } = create({ state: effect(), channels: 1, seed: 1, join: false })
    expect(replies).toEqual([{ type: 'failed', reason: 'blocked by the policy' }])
    const input = new Float32Array(128).fill(0.25)
    expect(run(processor, input, {}).output).toEqual(input)
  })
})

/** Ramps are kept, so that a test can read the course of a value. */
class FakeParam {
  value = 0
  events: [kind: 'set' | 'ramp', value: number, at: number][] = []
  setValueAtTime(value: number, at: number) {
    this.value = value
    this.events.push(['set', value, at])
  }

  linearRampToValueAtTime(value: number, at: number) {
    this.events.push(['ramp', value, at])
  }

  cancelScheduledValues() {
    this.events = []
  }
}

class FakeNode {
  targets: FakeNode[] = []
  gain = new FakeParam()
  frequency = new FakeParam()
  Q = new FakeParam()
  detune = new FakeParam()
  playbackRate = new FakeParam()
  fftSize = 0
  onended?: () => void
  start = vi.fn()
  stop = vi.fn()
  constructor(readonly kind: string) {}
  connect(target: FakeNode) {
    this.targets.push(target)
    return target
  }

  disconnect() {
    this.targets = []
  }

  getFloatTimeDomainData() {}
}

describe('live effects of the Web runtime', () => {
  let context: { currentTime: number, sources: FakeNode[], addModule: ReturnType<typeof vi.fn> }
  let worklets: (FakeNode & { parameters: Map<string, FakeParam>, options: any, messages: any[], reply: (data: unknown) => void })[]
  /** What a new processor answers. */
  let answer: unknown
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    worklets = []
    answer = { type: 'ready', tailSeconds: 0.5 }
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      currentTime = 0
      sampleRate = RATE
      destination = new FakeNode('destination')
      sources: FakeNode[] = []
      addModule = vi.fn(async () => {})
      audioWorklet = { addModule: this.addModule }
      createGain = () => new FakeNode('gain')
      createAnalyser = () => new FakeNode('analyser')
      createBiquadFilter = () => new FakeNode('filter')
      createBufferSource = () => {
        this.sources.push(new FakeNode('source'))
        return this.sources.at(-1)
      }

      decodeAudioData = async () => ({ duration: 2, length: 2 * RATE, numberOfChannels: 1, sampleRate: RATE })
      constructor() {
        // eslint-disable-next-line ts/no-this-alias
        context = this
      }
    })
    vi.stubGlobal('AudioWorkletNode', class extends FakeNode {
      parameters = new Map(['playing', 'amount', 'p0', 'p1'].map(name => [name, new FakeParam()]))
      messages: any[] = []
      port = { postMessage: (data: unknown) => this.messages.push(data), onmessage: undefined as any }
      constructor(_context: unknown, _name: string, readonly options: any) {
        super('effect')
        worklets.push(this as never)
        queueMicrotask(() => answer && this.reply(answer))
      }

      reply(data: unknown) {
        this.port.onmessage({ data })
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function createRuntime(options?: ConstructorParameters<typeof WebAudioAudioRuntime>[2]) {
    const assets = { getAsset: async (_type: string, name: string) => ({ name, type: 'audio', data: Uint8Array.of(82, 73, 70, 70) }) }
    const runtime = new WebAudioAudioRuntime(() => assets as unknown as QuaAssets, { emit: vi.fn() }, options)
    const track = (extra: Partial<AudioTrackProjection> = {}) => ({ id: 'v1', kind: 'voice', assetKey: 'one.wav', state: 'playing', ...extra }) as AudioTrackProjection
    const play = (...voices: AudioTrackProjection[]) => runtime.sync({ ...createInitialAudioProjection(), voices } as AudioViewProjection)
    /** Kinds of the nodes between the last source and the output. */
    const path = () => {
      const kinds: string[] = []
      for (let node: FakeNode | undefined = context.sources.at(-1); node; node = node.targets[0])
        kinds.push(node.kind)
      return kinds.join(' ')
    }
    return { runtime, track, play, path }
  }

  it('starts a track once its effect is ready, between the EQ and the gain', async () => {
    const { runtime, track, play, path } = createRuntime({ effectsWorkletUrl: 'https://game.example/fx.js' })
    await runtime.unlock()
    answer = undefined
    const playing = play(track({ effects: [effect({ signal: 0.9 })], eq: [{ type: 'peaking', frequency: 900, gainDb: 3 }] }))
    await vi.waitFor(() => expect(worklets).toHaveLength(1))
    expect(context.sources).toHaveLength(0)
    worklets[0].reply({ type: 'ready', tailSeconds: 0.5 })
    await playing
    expect(context.addModule).toHaveBeenCalledExactlyOnceWith('https://game.example/fx.js')
    expect(path()).toBe('source gain filter effect gain gain gain gain analyser destination')
    expect(worklets[0].options).toMatchObject({ outputChannelCount: [1], parameterData: { amount: 1, p0: 0.9 }, processorOptions: { channels: 1, join: false } })
    expect(worklets[0].parameters.get('playing')!.events).toEqual([['set', 1, 0], ['set', 0, 2]])
    expect(runtime.getPlaybackEntries()[0].effects).toEqual([{ name: 'weak-signal', params: { signal: 0.9, amount: 1 } }])
  })

  it('moves a value from where it is, and leaves the others alone', async () => {
    const { runtime, track, play } = createRuntime()
    await runtime.unlock()
    await play(track({ effects: [effect({ signal: 1 })] }))
    const signal = worklets[0].parameters.get('p0')!
    const amount = worklets[0].parameters.get('amount')!
    const untouched = amount.events
    await play(track({ effects: [effect({ signal: 0 }, { durationMs: 2000 })] }))
    expect(signal.events).toEqual([['set', 1, 0], ['ramp', 0, 2]])
    context.currentTime = 0.5
    await play(track({ gainDb: -6, effects: [effect({ signal: 0 }, { durationMs: 2000 })] }))
    expect(signal.events).toEqual([['set', 1, 0], ['ramp', 0, 2]])
    expect(runtime.getPlaybackEntries()[0].effects![0].params.signal).toBe(0.75)
    await play(track({ effects: [effect({ signal: 0.25 }, { durationMs: 1000 })] }))
    expect(signal.events).toEqual([['set', 0.75, 0.5], ['ramp', 0.25, 1.5]])
    expect(amount.events).toBe(untouched)
    expect(worklets).toHaveLength(1)
  })

  it('follows a curve, and returns to the value when the curve is gone', async () => {
    const { runtime, track, play } = createRuntime()
    await runtime.unlock()
    const automation = [{ target: 'v1', propertyPath: 'effects.weak-signal.signal', curve: { points: [{ at: 0, value: 1 }, { at: 400, value: 0.2 }] } }]
    await play(track({ effects: [effect()], automation }))
    const signal = worklets[0].parameters.get('p0')!
    context.currentTime = 0.2
    expect(runtime.getPlaybackEntries()[0].effects![0].params.signal).toBeCloseTo(0.6)
    context.currentTime = 1
    expect(runtime.getPlaybackEntries()[0].effects![0].params.signal).toBe(0.2)
    await play(track({ effects: [effect()] }))
    expect(signal.events).toEqual([['set', 1, 1]])
  })

  it('joins and leaves a playing track without starting it again', async () => {
    const { runtime, track, play, path } = createRuntime()
    await runtime.unlock()
    await play(track())
    const clean = path()
    context.currentTime = 1
    await play(track({ effects: [effect({ signal: 0.5 }, { durationMs: 500 })] }))
    await vi.waitFor(() => expect(worklets[0].messages).toEqual([{ type: 'run' }]))
    expect(path()).toContain('effect')
    expect(worklets[0].options.processorOptions.join).toBe(true)
    expect(worklets[0].parameters.get('amount')!.events).toEqual([['set', 0, 1], ['ramp', 1, 1.5]])
    expect(worklets[0].parameters.get('p0')!.events[0]).toEqual(['set', 0.5, 1])

    await play(track())
    expect(worklets[0].messages.at(-1)).toEqual({ type: 'leave' })
    expect(path()).toContain('effect')
    worklets[0].reply({ type: 'left' })
    expect(path()).toBe(clean)
    expect(worklets[0].messages.at(-1)).toEqual({ type: 'release', tailSeconds: 0 })
    expect(context.sources).toHaveLength(1)
  })

  it('lets the echo of a skipped line ring out beside the next line', async () => {
    const { runtime, track, play } = createRuntime()
    await runtime.unlock()
    await play(track({ gainDb: -6, effects: [effect(), effect({}, {}, 'second')] }))
    const gain = worklets[1].targets[0]
    context.currentTime = 1
    await play(track({ id: 'v2' }))
    // Every effect also passes on the echo of the one before it.
    expect(worklets.map(node => node.messages.at(-1))).toEqual([{ type: 'release', tailSeconds: 1 }, { type: 'release', tailSeconds: 1 }])
    expect(worklets[0].parameters.get('playing')!.events).toEqual([['set', 0, 1]])
    expect(gain.gain.value).toBeCloseTo(0.501)
    expect(gain.targets).toHaveLength(1)
    let node: FakeNode | undefined = context.sources[1]
    while (node && node !== gain)
      node = node.targets[0]
    expect(node).toBeUndefined()

    worklets[0].reply({ type: 'done' })
    expect(gain.targets).toHaveLength(1)
    worklets[1].reply({ type: 'done' })
    expect(gain.targets).toHaveLength(0)
  })

  it('keeps the effect of a paused line', async () => {
    const { runtime, track, play } = createRuntime()
    await runtime.unlock()
    await play(track({ effects: [effect()] }))
    context.currentTime = 0.5
    await play(track({ state: 'paused', effects: [effect()] }))
    expect(worklets[0].parameters.get('playing')!.events).toEqual([['set', 0, 0.5]])
    context.currentTime = 4
    await play(track({ effects: [effect()] }))
    expect(worklets).toHaveLength(1)
    expect(worklets[0].parameters.get('playing')!.events).toEqual([['set', 1, 4], ['set', 0, 5.5]])
  })

  it('plays clean and warns once where effects cannot run', async () => {
    const { runtime, track, play, path } = createRuntime()
    await runtime.unlock()
    answer = { type: 'failed', reason: 'blocked by the policy.' }
    await play(track({ effects: [{ ...effect(), steps: AUDIO_LIVE_EFFECT_PRESETS.phone.steps }] }))
    expect(path()).toBe('source gain gain gain gain gain analyser destination')
    await play(track({ id: 'v2', effects: [effect()] }))
    expect(context.sources).toHaveLength(2)
    expect(worklets).toHaveLength(1)
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0][0]).toMatch(/blocked by the policy\. .*allowWebAssembly/)

    vi.stubGlobal('AudioWorkletNode', undefined)
    const insecure = createRuntime()
    await insecure.runtime.unlock()
    await insecure.play(insecure.track({ effects: [effect()] }))
    expect(context.sources).toHaveLength(1)
    expect(warn.mock.calls[1][0]).toContain('HTTPS')
  })
})
