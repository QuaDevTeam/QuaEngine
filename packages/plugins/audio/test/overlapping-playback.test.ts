import { MemoryAssetStorage } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AudioPlugin,
  clearRuntimePackageAudioWithEngine,
  configureAudioChapterWithEngine,
  getAudioProjection,
  pauseAudioWithEngine,
  playAmbientWithEngine,
  playBGMWithEngine,
  playSFXWithEngine,
  playVoiceWithEngine,
  resumeAudioWithEngine,
  seekAudioWithEngine,
  setAudioGainWithEngine,
  stopAudioWithEngine,
} from '../src'

/** Starting a track waits for its duration, so other audio calls run in between. */
describe('audio calls that overlap', () => {
  const engines: QuaEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  async function createEngine() {
    const engine = new QuaEngine({
      assets: { adapter: { name: 'audio-overlap-test', storage: new MemoryAssetStorage(), crypto: { sha256: async () => '' } } },
      store: { storage: { backend: MemoryBackend } },
    })
    engines.push(engine)
    engine.use(new AudioPlugin())
    await engine.init()
    const lookups = new Map<string, () => void>()
    vi.spyOn(engine, 'getAssetMetadata').mockImplementation((_type, assetName) => new Promise((resolve) => {
      lookups.set(assetName, () => resolve({ duration: 2 }))
    }))
    return { engine, finishLookup: (assetName: string) => lookups.get(assetName)!() }
  }

  it('keeps every track and gain change of overlapping calls', async () => {
    const { engine, finishLookup } = await createEngine()
    const started = Promise.all([
      playBGMWithEngine(engine, 'theme.ogg', { chapterId: 'harbor' }),
      playSFXWithEngine(engine, 'door.ogg'),
      playAmbientWithEngine(engine, 'rain.ogg'),
      playVoiceWithEngine(engine, 'hello.ogg', { lineId: 'line-1' }),
    ])
    await setAudioGainWithEngine(engine, 'master', -40)
    for (const asset of ['rain.ogg', 'hello.ogg', 'door.ogg', 'theme.ogg'])
      finishLookup(asset)
    await started

    const audio = getAudioProjection(engine)
    expect(audio.bgm).toMatchObject({ assetKey: 'theme.ogg', durationMs: 2000 })
    expect(audio.sfx.map(track => track.assetKey)).toEqual(['door.ogg'])
    expect(audio.ambients.map(track => track.assetKey)).toEqual(['rain.ogg'])
    expect(audio.voices.map(track => track.assetKey)).toEqual(['hello.ogg'])
    expect(audio.buses.master.gainDb).toBe(-40)
    expect(audio.chapter?.chapterId).toBe('harbor')
    expect(audio.currentLineId).toBe('line-1')
  })

  it('ends on the BGM requested last, even when its duration is known first', async () => {
    const { engine, finishLookup } = await createEngine()
    const chapter = configureAudioChapterWithEngine(engine, 'harbor', { bgm: 'first.ogg' })
    const second = playBGMWithEngine(engine, 'second.ogg')
    const voice = playVoiceWithEngine(engine, 'hello.ogg')
    finishLookup('second.ogg')
    finishLookup('hello.ogg')
    await voice
    expect(getAudioProjection(engine).voices).toHaveLength(1)
    expect(getAudioProjection(engine).bgm).toBeUndefined()

    finishLookup('first.ogg')
    await Promise.all([chapter, second])
    expect(getAudioProjection(engine).bgm?.assetKey).toBe('second.ogg')
    expect(getAudioProjection(engine).chapter?.chapterId).toBe('harbor')
  })

  it('does not start a track that was stopped, or whose package left, while it was loading', async () => {
    const { engine, finishLookup } = await createEngine()
    const started = Promise.all([
      playBGMWithEngine(engine, 'theme.ogg'),
      playSFXWithEngine(engine, 'spell.ogg', { contentPackageId: 'gen.magic' }),
      playSFXWithEngine(engine, 'door.ogg'),
    ])
    await stopAudioWithEngine(engine, 'bgm')
    await clearRuntimePackageAudioWithEngine(engine, 'gen.magic')
    for (const asset of ['door.ogg', 'spell.ogg', 'theme.ogg'])
      finishLookup(asset)
    await started

    const audio = getAudioProjection(engine)
    expect(audio.bgm).toBeUndefined()
    expect(audio.sfx.map(track => track.assetKey)).toEqual(['door.ogg'])
    expect(audio.requiredRuntimePackages).toEqual([])
  })

  it('lets a listener start a track while another start is still being announced', async () => {
    const { engine } = await createEngine()
    let answered = false
    engine.getPipeline().on('view/update', async () => {
      if (answered || getAudioProjection(engine).sfx.length === 0)
        return
      answered = true
      await playSFXWithEngine(engine, 'echo.ogg', { durationMs: 100 })
    })
    await playSFXWithEngine(engine, 'call.ogg', { durationMs: 100 })
    expect(getAudioProjection(engine).sfx.map(track => track.assetKey)).toEqual(['call.ogg', 'echo.ogg'])
  })

  it('does not bring back tracks that were fading out when the game resumes or seeks', async () => {
    const { engine } = await createEngine()
    await playBGMWithEngine(engine, 'one.ogg', { id: 'one', durationMs: 5000 })
    await playBGMWithEngine(engine, 'two.ogg', { id: 'two', durationMs: 5000, crossfadeMs: 800 })
    await playVoiceWithEngine(engine, 'hello.ogg', { durationMs: 1000 })
    await stopAudioWithEngine(engine, 'voice', { fadeOutMs: 300 })

    await pauseAudioWithEngine(engine, 'master')
    expect(getAudioProjection(engine).bgm?.state).toBe('paused')
    await resumeAudioWithEngine(engine, 'master')
    await seekAudioWithEngine(engine, 'master', 1000)

    const audio = getAudioProjection(engine)
    expect(audio.bgm).toMatchObject({ assetKey: 'two.ogg', state: 'playing', seekMs: 1000 })
    expect(audio.bgmOutgoing?.map(track => [track.assetKey, track.state, track.seekMs])).toEqual([['one.ogg', 'stopping', undefined]])
    expect(audio.voices.map(track => track.state)).toEqual(['stopping'])
  })
})
