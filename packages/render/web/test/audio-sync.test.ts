import type { AssetChange, QuaAssets } from '@quajs/assets'
import type { AudioTrackProjection, AudioViewProjection } from '@quajs/plugin-audio/contracts'
import { Pipeline } from '@quajs/pipeline'
import { AudioRenderToLogicEvents, createInitialAudioProjection } from '@quajs/plugin-audio/contracts'
import { encodePcmToQuaAudio } from '@quajs/quaaudio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebAudioRendererController } from '../src/audio-controller'
import { WebAudioAudioRuntime } from '../src/audio-runtime'

let contexts: FakeContext[] = []
const context = () => contexts[0]!
const playing = () => contexts.flatMap(item => item.sources).filter(source => source.started && !source.stopped).map(source => source.label)

beforeEach(() => {
  contexts = []
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('webkitAudioContext', undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('overlapping audio views', () => {
  it('plays the newest view when an older one is still loading', async () => {
    const assets = new FakeAssets({ 'a.ogg': 'a', 'b.ogg': 'b' })
    const { runtime } = createRuntime(assets)
    const releaseA = assets.hold('a.ogg')
    const first = runtime.sync(audio({ sfx: [track('a', 'a.ogg', 'sfx')] }))
    await runtime.sync(audio({ sfx: [track('b', 'b.ogg', 'sfx')] }))
    releaseA()
    await first
    expect(playing()).toEqual(['b'])
    await runtime.destroy()
  })

  it('keeps the new BGM of a crossfade that overtakes a slow load', async () => {
    const assets = new FakeAssets({ 'one.ogg': 'one', 'two.ogg': 'two' })
    const { runtime } = createRuntime(assets)
    const release = assets.hold('one.ogg')
    const first = runtime.sync(audio({ bgm: track('one', 'one.ogg', 'bgm') }))
    const second = runtime.sync(audio({ bgm: track('two', 'two.ogg', 'bgm') }))
    release()
    await Promise.all([first, second])
    expect(playing()).toEqual(['two'])
    await runtime.destroy()
  })

  it('never brings back a track that a newer view removed', async () => {
    const assets = new FakeAssets({ 'x.ogg': 'x', 'y.ogg': 'y' })
    const { runtime } = createRuntime(assets)
    const release = assets.hold('x.ogg')
    const first = runtime.sync(audio({ ambients: [track('x', 'x.ogg', 'ambient'), track('y', 'y.ogg', 'ambient')] }))
    await runtime.sync(audio({}))
    release()
    await first
    expect(playing()).toEqual([])
    await runtime.destroy()
  })

  it('starts other tracks without waiting for a slow one', async () => {
    const assets = new FakeAssets({ 'bgm.ogg': 'bgm', 'voice.ogg': 'voice' })
    const { runtime } = createRuntime(assets)
    const release = assets.hold('bgm.ogg')
    const sync = runtime.sync(audio({ bgm: track('bgm', 'bgm.ogg', 'bgm'), voices: [track('voice', 'voice.ogg', 'voice')] }))
    await vi.waitFor(() => expect(playing()).toEqual(['voice']))
    release()
    await sync
    expect(playing().sort()).toEqual(['bgm', 'voice'])
    await runtime.destroy()
  })

  it('does not restart a load for every view, and starts it with the newest effects', async () => {
    const assets = new FakeAssets({ 'bgm.ogg': 'bgm' })
    const { runtime } = createRuntime(assets)
    const release = assets.hold('bgm.ogg')
    const bgm = track('bgm', 'bgm.ogg', 'bgm')
    const syncs = [1, 2, 3, 4].map(rate => runtime.sync(audio({ bgm: { ...bgm, playbackRate: rate } })))
    release()
    await Promise.all(syncs)
    expect(assets.reads).toEqual(['bgm.ogg'])
    expect(context().sources).toHaveLength(1)
    expect(context().sources[0]!.playbackRate.value).toBe(4)
    await runtime.destroy()
  })

  it('honours a pause or stop that arrives during the load', async () => {
    const assets = new FakeAssets({ 'bgm.ogg': 'bgm' })
    const { runtime, events } = createRuntime(assets)
    const bgm = { ...track('bgm', 'bgm.ogg', 'bgm'), seekMs: 2_000, fadeInMs: 500 }
    const release = assets.hold('bgm.ogg')
    const first = runtime.sync(audio({ bgm }))
    await runtime.sync(audio({ bgm: { ...bgm, state: 'paused' } }))
    release()
    await first
    expect(playing()).toEqual([])

    await runtime.sync(audio({ bgm }))
    expect(playing()).toEqual(['bgm'])
    expect(context().sources.at(-1)!.start).toHaveBeenCalledWith(0, 2)
    // It never played before the pause, so its fade-in still belongs to it.
    expect(runtime.getPlaybackEntries()[0]!.gain).toBe(1)
    expect(context().ramps.at(-1)).toEqual({ to: 1, at: 0.5 })

    const releaseStop = assets.hold('stop.ogg', 'stop')
    const stopping = { ...track('stop', 'stop.ogg', 'sfx') }
    const loading = runtime.sync(audio({ bgm, sfx: [stopping] }))
    await runtime.sync(audio({ bgm, sfx: [{ ...stopping, state: 'stopping' }] }))
    releaseStop()
    await loading
    expect(playing()).toEqual(['bgm'])
    expect(events).toEqual([[AudioRenderToLogicEvents.UNLOCKED, undefined], [AudioRenderToLogicEvents.ENDED, 'stop']])
    await runtime.destroy()
  })

  it('resumes a track that was restored as paused from its saved position', async () => {
    const { runtime } = createRuntime(new FakeAssets({ 'bgm.ogg': 'bgm' }))
    const bgm = { ...track('bgm', 'bgm.ogg', 'bgm'), seekMs: 3_000 }
    await runtime.sync(audio({ bgm: { ...bgm, state: 'paused' } }))
    await runtime.sync(audio({ bgm }))
    expect(context().sources[0]!.start).toHaveBeenCalledWith(0, 3)
    await runtime.destroy()
  })
})

describe('finished tracks', () => {
  it('replays an interrupted voice line, but only after the engine dropped it', async () => {
    const { runtime } = createRuntime(new FakeAssets({ 'line.ogg': 'line' }))
    const line = { ...track('line', 'line.ogg', 'voice'), interruptible: true }
    await runtime.sync(audio({ voices: [line] }))
    expect(runtime.interruptVoice()).toHaveLength(1)
    // A view that arrives before the engine handled the interruption still lists the line.
    await runtime.sync(audio({ voices: [line] }))
    expect(playing()).toEqual([])

    await runtime.sync(audio({}))
    await runtime.sync(audio({ voices: [line] }))
    expect(playing()).toEqual(['line'])
    expect(context().sources).toHaveLength(2)
    await runtime.destroy()
  })

  it('does not restart a one-shot that ended while the engine still lists it', async () => {
    const { runtime, events } = createRuntime(new FakeAssets({ 'hit.ogg': 'hit' }))
    const hit = track('hit', 'hit.ogg', 'sfx')
    await runtime.sync(audio({ sfx: [hit] }))
    context().sources[0]!.end()
    await runtime.sync(audio({ sfx: [hit] }))
    expect(context().sources).toHaveLength(1)
    expect(events.filter(([type]) => type === AudioRenderToLogicEvents.ENDED)).toEqual([[AudioRenderToLogicEvents.ENDED, 'hit']])
    await runtime.destroy()
  })

  it('reports the end of a streamed track that stops without a fade', async () => {
    const samples = new Int16Array(8_000 * 16).fill(4_000)
    const assets = new FakeAssets({ 'long.qaa': await encodePcmToQuaAudio(samples, { sampleRate: 8_000, channels: 1 }) })
    const { runtime, events } = createRuntime(assets)
    const bgm = { ...track('long', 'long.qaa', 'bgm'), loop: true }
    await runtime.sync(audio({ bgm }))
    expect(runtime.getPlaybackEntries()[0]!.state).toBe('playing')
    await runtime.sync(audio({ bgm: { ...bgm, state: 'stopping' } }))
    await runtime.sync(audio({ bgm: { ...bgm, state: 'stopping' } }))
    expect(events.filter(([type]) => type === AudioRenderToLogicEvents.ENDED)).toEqual([[AudioRenderToLogicEvents.ENDED, 'long']])
    await runtime.destroy()
  })

  it('smoothly ramps outgoing voice volume to 0 on a detached chain during user interrupt and voice replacement', async () => {
    const { runtime } = createRuntime(new FakeAssets({ 'v1.ogg': 'v1', 'v2.ogg': 'v2' }))
    const v1 = { ...track('v1', 'v1.ogg', 'voice'), fadeOutMs: 120 }
    const v2 = { ...track('v2', 'v2.ogg', 'voice'), fadeOutMs: 120 }

    await runtime.sync(audio({ voices: [v1] }))
    context().currentTime = 0.4
    // Replace v1 directly with v2 (user skips to next voiced line)
    await runtime.sync(audio({ voices: [v2] }))

    // Outgoing v1 scheduled a linear gain ramp to 0 at 0.4 + 0.12 = 0.52s and delayed stop(0.52)
    expect(context().ramps).toContainEqual({ to: 0, at: expect.closeTo(0.52, 5) })
    expect(context().sources[0]!.stop).toHaveBeenCalledWith(expect.closeTo(0.52, 5))
    // Incoming v2 plays immediately at unity gain on a clean gain node
    expect(playing()).toEqual(['v2'])
    expect(runtime.getPlaybackEntries()[0]!.gain).toBe(1)

    // User advances past v2 (interruptVoice)
    context().currentTime = 1.0
    expect(runtime.interruptVoice('user-advance')).toHaveLength(1)
    expect(context().ramps).toContainEqual({ to: 0, at: expect.closeTo(1.12, 5) })
    expect(context().sources[1]!.stop).toHaveBeenCalledWith(expect.closeTo(1.12, 5))
    await runtime.destroy()
  })

  it('emits audio/ended immediately when an unstarted autoplay-locked track enters stopping with fadeOutMs', async () => {
    const { runtime, events } = createRuntime(new FakeAssets({ 'locked.ogg': 'locked' }))
    const sfx = { ...track('locked', 'locked.ogg', 'sfx'), fadeOutMs: 300 }
    // First sync creates context; suspend it before loading the track
    await runtime.sync(audio({}))
    ;(runtime as any).unlocked = false
    context().state = 'suspended'

    await runtime.sync(audio({ sfx: [sfx] }))
    expect(context().sources[0]!.started).toBe(false)

    await runtime.sync(audio({ sfx: [{ ...sfx, state: 'stopping' }] }))
    expect(events.filter(([type]) => type === AudioRenderToLogicEvents.ENDED)).toEqual([
      [AudioRenderToLogicEvents.ENDED, 'locked'],
    ])
    await runtime.destroy()
  })
})

describe('asset changes under playing tracks', () => {
  it('uses the new file for a short name after a package upgrade', async () => {
    const assets = new FakeAssets({ 'sfx/door.ogg': 'v1' })
    const { runtime } = createRuntime(assets)
    await runtime.sync(audio({ sfx: [track('one', 'sfx/door.ogg', 'sfx')] }))
    await runtime.sync(audio({}))
    assets.files['sfx/door.ogg'] = 'v2'
    runtime.handleAssetChange(bundleChange('audio/sfx/door.ogg'))
    await runtime.sync(audio({ sfx: [track('two', 'sfx/door.ogg', 'sfx')] }))
    expect(playing()).toEqual(['v2'])
    await runtime.destroy()
  })

  it('does not cache bytes that were read before the change', async () => {
    const assets = new FakeAssets({ 'door.ogg': 'v1' })
    const { runtime } = createRuntime(assets)
    const release = assets.hold('door.ogg')
    const first = runtime.sync(audio({ sfx: [track('one', 'door.ogg', 'sfx')] }))
    assets.files['door.ogg'] = 'v2'
    runtime.handleAssetChange(bundleChange('audio/door.ogg'))
    release()
    await first
    await runtime.sync(audio({ sfx: [track('two', 'door.ogg', 'sfx')] }))
    expect(playing()).toEqual(['v2'])
    await runtime.destroy()
  })

  it('leaves playback alone unless the content of its own file changed', async () => {
    const assets = new FakeAssets({ 'bgm.ogg': 'theme' })
    const { runtime } = createRuntime(assets)
    const view = audio({ bgm: { ...track('bgm', 'bgm.ogg', 'bgm'), loop: true } })
    await runtime.sync(view)

    runtime.handleAssetChange(bundleChange('audio/other.ogg'))
    await runtime.sync(view)
    expect(assets.reads).toEqual(['bgm.ogg'])

    runtime.handleAssetChange({ type: 'changed', assetId: 'locale:en-us', path: 'locale', timestamp: 0 })
    await runtime.sync(view)
    expect(assets.reads).toEqual(['bgm.ogg', 'bgm.ogg'])
    expect(context().sources).toHaveLength(1)

    assets.files['bgm.ogg'] = 'theme, remastered'
    runtime.handleAssetChange(bundleChange('audio/bgm.ogg'))
    await runtime.sync(view)
    expect(playing()).toEqual(['theme, remastered'])
    await runtime.destroy()
  })
})

describe('authored fades', () => {
  it('survive changes to other effects and follow a new level', async () => {
    const { runtime } = createRuntime(new FakeAssets({ 'voice.ogg': 'voice' }))
    const voice = { ...track('voice', 'voice.ogg', 'voice'), fadeInMs: 1_000, fadeOutMs: 1_000 }
    await runtime.sync(audio({ voices: [voice] }))
    const gain = (runtime as any).singleSlots.voice.gainNode.gain as FakeParam
    const calls = gain.calls.length

    context().currentTime = 0.5
    const moved: AudioTrackProjection = { ...voice, spatial: { enabled: true, mode: 'cartesian', position: { x: 2, y: 0, z: 0 } } }
    await runtime.sync(audio({ voices: [moved] }))
    expect(gain.calls).toHaveLength(calls)

    await runtime.sync(audio({ voices: [{ ...moved, gainDb: -20 }] }))
    expect(gain.calls.slice(calls)).toEqual([['cancel', 0.5], ['set', 0.5, 0.5], ['ramp', expect.closeTo(0.1), 1]])

    context().currentTime = 2
    await runtime.sync(audio({ voices: [{ ...moved, state: 'stopping' }] }))
    const fadeOut = gain.calls.length
    expect(gain.calls.at(-1)).toEqual(['ramp', 0, 3])
    context().currentTime = 2.5
    await runtime.sync(audio({ voices: [{ ...moved, state: 'stopping', gainDb: -3 }] }))
    expect(gain.calls).toHaveLength(fadeOut)
    await runtime.destroy()
  })
})

describe('teardown', () => {
  it('opens no second audio context when destroyed during a load', async () => {
    const assets = new FakeAssets({ 'bgm.ogg': 'bgm' })
    const release = assets.hold('bgm.ogg')
    const pipeline = new Pipeline()
    const controller = new WebAudioRendererController({
      getPipeline: () => pipeline,
      getAssets: () => assets as unknown as QuaAssets,
      getViewState: () => ({ animations: [], plugins: { audio: audio({ bgm: track('bgm', 'bgm.ogg', 'bgm') }) } }) as any,
      document,
    })
    controller.start()
    const sync = controller.sync()
    await controller.destroy()
    release()
    await sync
    expect(contexts.map(item => item.state)).toEqual(['closed'])
  })
})

function createRuntime(assets: FakeAssets) {
  const events: Array<[string, string | undefined]> = []
  const runtime = new WebAudioAudioRuntime(() => assets as unknown as QuaAssets, {
    emit: (type, payload) => { events.push([type, (payload as { id?: string }).id]) },
  })
  return { runtime, events }
}

function track(id: string, assetKey: string, kind: AudioTrackProjection['kind']): AudioTrackProjection {
  return { id, assetKey, kind, state: 'playing' }
}

function audio(patch: Partial<AudioViewProjection>): AudioViewProjection {
  return { ...createInitialAudioProjection(), ...patch }
}

function bundleChange(path: string): AssetChange {
  return { type: 'removed', assetId: 'bundle:pack@1', assets: [{ type: 'audio', name: path.split('/').pop()!, path }], timestamp: 0 }
}

class FakeAssets {
  readonly reads: string[] = []
  private readonly held = new Map<string, Promise<void>>()

  constructor(readonly files: Record<string, string | Uint8Array>) {}

  /** Keep the next read of `name` pending until the returned function runs. */
  hold(name: string, content?: string): () => void {
    if (content)
      this.files[name] = content
    let release!: () => void
    this.held.set(name, new Promise<void>((resolve) => {
      release = resolve
    }))
    return release
  }

  async getAsset(_type: string, name: string) {
    this.reads.push(name)
    const file = this.files[name]!
    const held = this.held.get(name)
    this.held.delete(name)
    await held
    return { data: typeof file === 'string' ? new TextEncoder().encode(file) : file, hash: String(file) }
  }
}

class FakeNode {
  connect(next: unknown) { return next }
  disconnect() {}
}

class FakeParam {
  value = 1
  readonly calls: Array<[string, number, number?]> = []
  constructor(private readonly ramps: Array<{ to: number, at: number }>) {}
  cancelScheduledValues(at: number) { this.calls.push(['cancel', at]) }
  setValueAtTime(value: number, at: number) {
    this.value = value
    this.calls.push(['set', value, at])
  }

  linearRampToValueAtTime(value: number, at: number) {
    this.value = value
    this.ramps.push({ to: value, at })
    this.calls.push(['ramp', value, at])
  }
}

class FakeSource extends FakeNode {
  buffer?: { label?: string }
  loop = false
  started = false
  stopped = false
  onended?: () => void
  playbackRate = new FakeParam([])
  start = vi.fn(() => { this.started = true })
  stop = vi.fn((_when?: number) => { this.stopped = true })
  get label() { return this.buffer?.label ?? '' }
  end() {
    this.stopped = true
    this.onended?.()
  }
}

class FakeContext {
  state = 'running'
  currentTime = 0
  sampleRate = 48_000
  destination = new FakeNode()
  readonly sources: FakeSource[] = []
  readonly ramps: Array<{ to: number, at: number }> = []
  constructor() { contexts.push(this) }
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam(this.ramps) }) }
  createAnalyser() { return Object.assign(new FakeNode(), { fftSize: 0, getFloatTimeDomainData: () => {} }) }
  createBiquadFilter() { return Object.assign(new FakeNode(), { frequency: new FakeParam([]), gain: new FakeParam([]), Q: new FakeParam([]), detune: new FakeParam([]) }) }
  createPanner() { return new FakeNode() }
  createBuffer(channels: number, length: number, rate: number) {
    return { numberOfChannels: channels, length, duration: length / rate, getChannelData: () => new Float32Array(length), copyToChannel: () => {} }
  }

  createBufferSource() {
    const source = new FakeSource()
    this.sources.push(source)
    return source
  }

  async decodeAudioData(bytes: ArrayBuffer) { return { duration: 60, label: new TextDecoder().decode(bytes) } }
  async resume() {}
  async close() { this.state = 'closed' }
}
