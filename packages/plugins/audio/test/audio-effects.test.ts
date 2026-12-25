import type { AudioLiveEffect, AudioTrackProjection } from '../src'
import { QuaEngine } from '@quajs/engine'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import { AudioPlugin, clearRuntimePackageAudioWithEngine, defineAudioEffectsWithEngine } from '../src'

const engines: QuaEngine[] = []

const WEAK_SIGNAL: AudioLiveEffect = {
  params: { signal: { min: 0, max: 1, default: 1 } },
  steps: [
    { type: 'highpass', frequency: 300 },
    { type: 'lowpass', frequency: { param: 'signal', from: 1200, to: 3400 } },
    { type: 'noise', levelDb: { param: 'signal', from: -30, to: -60 } },
  ],
}

async function createAudio(options: ConstructorParameters<typeof AudioPlugin>[0] = { effects: { 'weak-signal': WEAK_SIGNAL } }) {
  const engine = new QuaEngine({
    assets: {
      adapter: {
        name: 'audio-effects-test-memory',
        storage: {
          async open() {},
          async close() {},
          async getAsset() { return undefined },
          async getAllBundles() { return [] },
          async storeAsset() {},
          async storeAssets() {},
          async findAssets() { return [] },
          async getAssetWithLocaleFallback() { return undefined },
        },
      } as never,
    },
    store: { storage: { backend: MemoryBackend } },
  })
  engines.push(engine)
  await engine.init()
  const audio = new AudioPlugin(options)
  await engine.use(audio)
  const voice = () => audio.getProjection().voices.at(-1) as AudioTrackProjection
  return { engine, audio, voice }
}

describe('live audio effects', () => {
  afterEach(async () => {
    await Promise.all(engines.splice(0).map(engine => engine.destroy()))
    QuaEngine.resetInstance()
  })

  it('starts a track with an effect that is complete without its definition', async () => {
    const { audio, voice } = await createAudio()
    await audio.playVoice('one.wav', { effect: { name: 'weak-signal', params: { signal: 0.9 } } })
    expect(voice().effects).toEqual([{
      name: 'weak-signal',
      steps: [
        { type: 'highpass', frequency: 300, order: 2 },
        { type: 'lowpass', frequency: { param: 'signal', from: 1200, to: 3400 }, order: 2 },
        { type: 'noise', levelDb: { param: 'signal', from: -30, to: -60 }, color: 'white' },
      ],
      ranges: { signal: [0, 1] },
      params: { signal: 0.9, amount: 1 },
      inputDb: 0,
      levelDb: 0,
    }])
    await audio.playSFX('ring.wav', { effect: 'phone' })
    await audio.playAmbient('rain.wav', { effect: 'behind-door' })
    await audio.playBGM('song.wav', { effect: 'radio' })
    const { sfx, ambients, bgm } = audio.getProjection()
    expect([sfx[0], ambients[0], bgm!].map(track => track.effects?.[0].name)).toEqual(['phone', 'behind-door', 'radio'])
  })

  it('moves the named values and keeps the others', async () => {
    const { audio, voice } = await createAudio()
    await audio.playVoice('one.wav')
    const { revision } = audio.getProjection()
    await audio.setEffect('voice', 'weak-signal', { signal: 0.5 })
    expect(audio.getProjection().revision).toBe(revision + 1)
    await audio.setEffect('voice', 'weak-signal', { amount: 0.4 }, { durationMs: 2500 })
    expect(voice().effects).toHaveLength(1)
    expect(voice().effects![0]).toMatchObject({ params: { signal: 0.5, amount: 0.4 }, durationMs: 2500 })
    await audio.setEffect('voice', 'weak-signal', { signal: 7 })
    expect(voice().effects![0].params.signal).toBe(1)
    expect(voice().effects![0]).not.toHaveProperty('durationMs')
    await audio.setEffect('sfx', 'phone')
    expect(voice().effects).toHaveLength(1)
  })

  it('gives a new value precedence over the automation of the same parameter', async () => {
    const { audio, voice } = await createAudio()
    const curve = (from: number, to: number) => ({ points: [{ at: 0, value: from }, { at: 1000, value: to }] })
    await audio.playVoice('one.wav', { effect: 'weak-signal' })
    await audio.setAutomation('voice', 'effects.weak-signal.signal', curve(1, 0))
    await audio.setAutomation('voice', 'effects.weak-signal.amount', curve(0, 1))
    await audio.setAutomation(voice().id, 'gainDb', curve(-20, 0))
    expect(audio.getProjection().buses.voice.automation).toBeUndefined()
    await expect(async () => audio.setAutomation('voice', 'effects.weak-signal.sginal', curve(0, 1))).rejects.toThrow('has no parameter "sginal"')
    await audio.setAutomation('voice', 'effects.phone.amount', curve(0, 1))
    const paths = () => voice().automation?.map(item => item.propertyPath)
    expect(paths()).toHaveLength(3)
    await audio.setAutomation('voice', 'effects.weak-signal.amount', curve(1, 0))
    expect(paths()).toHaveLength(3)
    expect(voice().automation?.at(-1)?.curve).toEqual(curve(1, 0))
    await audio.setEffect('voice', 'weak-signal', { signal: 1 })
    expect(paths()?.sort()).toEqual(['effects.weak-signal.amount', 'gainDb'])
    await audio.clearEffect('voice')
    expect(paths()).toEqual(['gainDb'])
    expect(voice().effects).toBeUndefined()
  })

  it('removes one effect or all of them, and runs four at most', async () => {
    const { audio, voice } = await createAudio()
    await audio.playVoice('one.wav')
    for (const name of ['phone', 'radio', 'tape', 'weak-signal'])
      await audio.setEffect('voice', name)
    await expect(async () => audio.setEffect('voice', 'loudspeaker')).rejects.toThrow('already has 4 live effects')
    await audio.clearEffect('voice', 'radio')
    expect(voice().effects?.map(effect => effect.name)).toEqual(['phone', 'tape', 'weak-signal'])
    await audio.setEffect('voice', 'loudspeaker')
    await audio.clearEffect('voice')
    expect(voice().effects).toBeUndefined()
  })

  it('reports wrong definitions at startup and wrong calls at the call', async () => {
    expect(() => new AudioPlugin({ effects: { robot: { steps: [{ type: 'pitch', semitones: 3 } as never] } } })).toThrow('"pitch" cannot run while the game plays')
    const { audio } = await createAudio()
    await expect(async () => audio.playVoice('one.wav', { effect: 'cellar' })).rejects.toThrow('Unknown live audio effect "cellar". Available: weak-signal, phone')
    expect(audio.getProjection().voices).toHaveLength(0)
    // Nothing plays, so only the check itself can report this.
    await expect(async () => audio.setEffect('voice', 'weak-signal', { sginal: 1 })).rejects.toThrow('has no parameter "sginal". Available: signal, amount')
    await expect(async () => audio.setEffect('voice', 'phone', { amount: Number.NaN })).rejects.toThrow('amount must be a number')
  })

  it('saves and restores the values of an effect, even when the game no longer defines it', async () => {
    const { engine, audio, voice } = await createAudio()
    await audio.playVoice('one.wav', { effect: { name: 'weak-signal', params: { signal: 1 } } })
    await audio.setEffect('voice', 'weak-signal', { signal: 0.2 }, { durationMs: 60_000 })
    const saved = voice().effects
    await engine.saveToSlot('one', {}, { preview: { mode: 'disabled' } })
    await audio.clearEffect('voice')
    await engine.loadFromSlot('one', { force: true })
    expect(voice().effects).toEqual(saved)
    expect(JSON.parse(JSON.stringify(voice().effects))).toEqual(saved)
  })

  it('keeps effects of a runtime package to that package', async () => {
    const { engine, audio } = await createAudio()
    defineAudioEffectsWithEngine(engine, 'gen.harbor', { foghorn: { steps: [{ type: 'lowpass', frequency: 400 }] } })
    await expect(async () => audio.playSFX('horn.wav', { effect: 'foghorn' })).rejects.toThrow('Unknown live audio effect')
    await expect(async () => clearRuntimePackageAudioWithEngine(engine, 'gen.harbor')).not.toThrow()
  })
})
