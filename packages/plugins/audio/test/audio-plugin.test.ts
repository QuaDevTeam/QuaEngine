import { emitRenderToLogic, QuaEngine, RenderToLogicEvents } from '@quajs/engine'
import { getSettingsDeveloperValues, getSettingsPlayerValues, getSettingsProjection, SettingsPlugin, updatePlayerSettingsWithEngine } from '@quajs/plugin-settings'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AUDIO_PLUGIN_ID,
  AUDIO_SETTINGS_SCOPE,
  AUDIO_SPATIAL_PRESETS,
  AudioPlugin,
  AudioRenderToLogicEvents,
  cartesianToPolar,
  clearRuntimePackageAudioWithEngine,
  configureAudioChapterWithEngine,
  createInitialAudioProjection,
  emitAudioRenderToLogic,
  pauseAudioWithEngine,
  playAmbientWithEngine,
  playBGMWithEngine,
  playSFXWithEngine,
  playVoiceWithEngine,
  polarToCartesian,
  resolveAudioSpatial,
  resumeAudioWithEngine,
  setAudioAutomationWithEngine,
  setAudioEqWithEngine,
  setAudioGainWithEngine,
  setAudioListenerWithEngine,
  setAudioPlaybackRateWithEngine,
  setAudioSpatialWithEngine,
  stopAudioWithEngine,
} from '../src'

const engines: QuaEngine[] = []

describe('@quajs/plugin-audio', () => {
  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  it('initializes SFX and ambient projection lanes', () => {
    const projection = createInitialAudioProjection()

    expect(projection.buses).toEqual({
      master: { gainDb: 0 },
      bgm: { gainDb: 0 },
      voice: { gainDb: 0 },
      sfx: { gainDb: 0 },
      ambient: { gainDb: 0 },
    })
    expect(projection.bgmOutgoing).toEqual([])
    expect(projection.sfx).toEqual([])
    expect(projection.ambients).toEqual([])
  })

  it('publishes new revisions for processing changes while keeping paused playback intent', async () => {
    const engine = createEngine()
    await engine.init()
    await engine.use(new AudioPlugin())
    await playBGMWithEngine(engine, 'test.wav', { id: 'paused-control' })
    await pauseAudioWithEngine(engine, 'bgm')
    const before = engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)
    await setAudioGainWithEngine(engine, 'bgm', -18)
    const gain = engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)
    expect(gain.revision).toBeGreaterThan(before.revision)
    expect(gain.bgm).toEqual(before.bgm)
    await setAudioEqWithEngine(engine, 'bgm', [{ type: 'lowpass', frequency: 300 }])
    const eq = engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)
    expect(eq.revision).toBeGreaterThan(gain.revision)
    await setAudioAutomationWithEngine(engine, 'bgm', 'gainDb', { points: [{ at: 0, value: -18 }, { at: 200, value: -12 }] })
    expect(engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)!.revision).toBeGreaterThan(eq.revision)
  })

  it('preserves paused identity, provenance and seek while changing typed playback rate', async () => {
    const engine = createEngine()
    await engine.use(new AudioPlugin())
    await engine.init()
    await playBGMWithEngine(engine, 'test.wav', { id: 'rate', contentPackageId: 'chapter', seekMs: 700, playbackRate: 2 })
    await pauseAudioWithEngine(engine, 'bgm')
    const before = engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)
    await setAudioPlaybackRateWithEngine(engine, 'bgm', 0.5)
    const after = engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)
    expect(after.bgm).toEqual({ ...before.bgm, playbackRate: 0.5 })
    expect(after.revision).toBe(before.revision + 1)
    for (const rate of [0, -1, Infinity, Number.NaN, 4.01]) {
      await expect(setAudioPlaybackRateWithEngine(engine, 'bgm', rate)).rejects.toThrow(RangeError)
      await expect(playVoiceWithEngine(engine, 'test.wav', { playbackRate: rate })).rejects.toThrow(RangeError)
    }
    expect(engine.getPluginProjection<any>(AUDIO_PLUGIN_ID)).toEqual(after)
  })

  it('stores chapter, gain, eq, and automation projection state on the engine', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await configureAudioChapterWithEngine(engine, 'chapter-1', {
      voiceMap: {
        'chapter-1:1': 'voice/intro',
      },
      bgm: 'bgm/opening',
    })
    await setAudioGainWithEngine(engine, 'voice', -6)
    await setAudioEqWithEngine(engine, 'voice', [{
      type: 'peaking',
      frequency: 1000,
      gainDb: 3,
      q: 1.2,
    }])
    await setAudioAutomationWithEngine(engine, 'voice', 'gainDb', {
      points: [
        { at: 0, value: -12 },
        { at: 500, value: 0 },
      ],
    })
    await setAudioGainWithEngine(engine, 'sfx', -9)
    await setAudioAutomationWithEngine(engine, 'ambient', 'gainDb', {
      points: [
        { at: 0, value: -18 },
        { at: 1000, value: -6 },
      ],
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter).toEqual(expect.objectContaining({
      chapterId: 'chapter-1',
      voiceMap: { 'chapter-1:1': 'voice/intro' },
      bgm: 'bgm/opening',
    }))
    expect(projection.buses.voice).toEqual(expect.objectContaining({
      gainDb: -6,
      eq: [expect.objectContaining({
        type: 'peaking',
        frequency: 1000,
        gainDb: 3,
      })],
      automation: [expect.objectContaining({
        propertyPath: 'gainDb',
      })],
    }))
    expect(projection.buses.sfx).toEqual(expect.objectContaining({ gainDb: -9 }))
    expect(projection.buses.ambient.automation).toEqual([expect.objectContaining({
      propertyPath: 'gainDb',
    })])
  })

  it('exposes player bus gains and developer defaults through settings', async () => {
    const engine = createEngine()
    engine.use(new SettingsPlugin({ builtin: false }))
    engine.use(new AudioPlugin({
      defaultProjection: {
        buses: {
          master: { gainDb: -3 },
          bgm: { gainDb: -6 },
          voice: { gainDb: -2 },
          sfx: { gainDb: -8 },
          ambient: { gainDb: -12 },
        },
      },
    }))
    await engine.init()

    expect(getSettingsDeveloperValues(engine, AUDIO_SETTINGS_SCOPE)).toEqual({
      defaultMasterGainDb: -3,
      defaultBgmGainDb: -6,
      defaultVoiceGainDb: -2,
      defaultSfxGainDb: -8,
      defaultAmbientGainDb: -12,
      defaultSpatialOutputProfile: 'headphones',
    })
    expect(getSettingsPlayerValues(engine, AUDIO_SETTINGS_SCOPE)).toEqual({
      masterGainDb: -3,
      bgmGainDb: -6,
      voiceGainDb: -2,
      sfxGainDb: -8,
      ambientGainDb: -12,
      spatialOutputProfile: 'headphones',
    })
    expect(getSettingsProjection(engine)?.scopes[AUDIO_SETTINGS_SCOPE]).toEqual(expect.objectContaining({
      title: 'Audio',
      values: {
        masterGainDb: -3,
        bgmGainDb: -6,
        voiceGainDb: -2,
        sfxGainDb: -8,
        ambientGainDb: -12,
        spatialOutputProfile: 'headphones',
      },
    }))

    const result = await updatePlayerSettingsWithEngine(engine, AUDIO_SETTINGS_SCOPE, {
      masterGainDb: -10,
      voiceGainDb: -4,
      spatialOutputProfile: 'speakers',
    })

    expect(result.ok).toBe(true)
    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.buses.master.gainDb).toBe(-10)
    expect(projection.buses.voice.gainDb).toBe(-4)
    expect(projection.buses.bgm.gainDb).toBe(-6)
    expect(projection.spatialOutputProfile).toBe('speakers')
  })

  it('exposes engine-bound plugin instance audio APIs', async () => {
    const engine = createEngine()
    const audio = new AudioPlugin()
    engine.use(audio)
    await engine.init()
    vi.useFakeTimers({ now: 1_000 })

    expect(engine.getPluginById<AudioPlugin>(AUDIO_PLUGIN_ID)).toBe(audio)

    await audio.configureChapter('chapter-js', { bgm: 'bgm/js' })
    await audio.setGain('bgm', -8)
    await audio.playBGM('bgm/js', {
      id: 'js-bgm',
      delayMs: 250,
    })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter).toEqual(expect.objectContaining({
      chapterId: 'chapter-js',
      bgm: 'bgm/js',
    }))
    expect(projection.buses.bgm.gainDb).toBe(-8)
    expect(projection.bgm).toEqual(expect.objectContaining({
      id: 'js-bgm',
      assetKey: 'bgm/js',
      playAt: 1_250,
    }))

    await audio.stopBGM({ fadeOutMs: 300 })

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toEqual(expect.objectContaining({
      id: 'js-bgm',
      state: 'stopping',
      fadeOutMs: 300,
    }))
  })

  it('tracks voice playback and clears it when renderer events arrive', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await configureAudioChapterWithEngine(engine, 'chapter-1', {
      voiceMap: {
        'chapter-1:1': 'voice/intro',
      },
    })
    await playVoiceWithEngine(engine, 'voice/intro', {
      chapterId: 'chapter-1',
      lineId: 'chapter-1:1',
      characterId: 'Jack',
      gainDb: -3,
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toHaveLength(1)
    expect(projection.voices[0]).toMatchObject({
      assetKey: 'voice/intro',
      chapterId: 'chapter-1',
      lineId: 'chapter-1:1',
      gainDb: -3,
      state: 'playing',
    })

    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ENDED, {
      channel: 'voice',
      id: projection.voices[0].id,
      assetKey: 'voice/intro',
      chapterId: 'chapter-1',
      lineId: 'chapter-1:1',
    })

    expect((engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).voices).toEqual([])
  })

  it('projects audio asset duration for voice timing consumers', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()
    vi.spyOn(engine, 'getAssetMetadata').mockResolvedValue({
      format: 'OGG',
      duration: 2.4,
    })

    await playVoiceWithEngine(engine, 'voice/timed', {
      lineId: 'line-1',
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices[0]).toEqual(expect.objectContaining({
      assetKey: 'voice/timed',
      durationMs: 2400,
    }))
  })

  it('normalizes delayed BGM playback onto the audio projection', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()
    vi.useFakeTimers({ now: 1_700_000_000_000 })

    await playBGMWithEngine(engine, 'bgm/delayed', {
      id: 'delayed-bgm',
      delayMs: 750,
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toEqual(expect.objectContaining({
      id: 'delayed-bgm',
      assetKey: 'bgm/delayed',
      state: 'playing',
      delayMs: 750,
      playAt: 1_700_000_000_750,
    }))
  })

  it('keeps outgoing BGM projected while crossfading to the next track', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playBGMWithEngine(engine, 'bgm/old', {
      contentPackageId: 'runtime.audio.old',
    })
    await playBGMWithEngine(engine, 'bgm/new', {
      contentPackageId: 'runtime.audio.new',
      crossfadeMs: 600,
    })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toEqual(expect.objectContaining({
      assetKey: 'bgm/new',
      state: 'playing',
      fadeInMs: 600,
      crossfadeMs: 600,
      contentPackageId: 'runtime.audio.new',
    }))
    expect(projection.bgm.id).not.toBe('bgm')
    expect(projection.bgmOutgoing).toEqual([
      expect.objectContaining({
        id: 'bgm',
        assetKey: 'bgm/old',
        state: 'stopping',
        fadeOutMs: 600,
        crossfadeMs: 600,
        contentPackageId: 'runtime.audio.old',
      }),
    ])
    expect(projection.requiredRuntimePackages).toEqual(['runtime.audio.new', 'runtime.audio.old'])

    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ENDED, {
      channel: 'bgm',
      id: 'bgm',
      assetKey: 'bgm/old',
      reason: 'stopped',
    })

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toEqual(expect.objectContaining({ assetKey: 'bgm/new' }))
    expect(projection.bgmOutgoing).toEqual([])
    expect(projection.requiredRuntimePackages).toEqual(['runtime.audio.new'])
  })

  it('rejects invalid delayed audio playback options', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await expect(playBGMWithEngine(engine, 'bgm/invalid', { delayMs: -1 }))
      .rejects
      .toThrow('Audio delayMs must be a non-negative number.')
    await expect(playBGMWithEngine(engine, 'bgm/invalid', { playAt: Number.NaN }))
      .rejects
      .toThrow('Audio playAt must be a finite timestamp in milliseconds.')
  })

  it('preserves a replacement line when a previous take ends on a reused voice ID', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()
    await playVoiceWithEngine(engine, 'first.mp3', { id: 'voice', lineId: 'a' })
    await playVoiceWithEngine(engine, 'second.mp3', { id: 'voice', lineId: 'b' })
    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ENDED, {
      channel: 'voice',
      id: 'voice',
      assetKey: 'first.mp3',
      lineId: 'a',
    })
    expect((engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).voices).toEqual([
      expect.objectContaining({ assetKey: 'second.mp3', lineId: 'b' }),
    ])
  })

  it('ignores stale renderer audio completion events', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playBGMWithEngine(engine, 'bgm/base', { id: 'base-bgm' })
    const revision = (engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).revision

    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ENDED, {
      channel: 'bgm',
      id: 'stale-bgm',
      assetKey: 'bgm/old',
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.revision).toBe(revision)
    expect(projection.bgm).toEqual(expect.objectContaining({ id: 'base-bgm' }))
  })

  it('tracks concurrent SFX and looping ambient playback', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playVoiceWithEngine(engine, 'voice/current', { lineId: 'chapter-1:voice' })
    await playSFXWithEngine(engine, 'sfx/click', { id: 'click-1', gainDb: -3 })
    await playSFXWithEngine(engine, 'sfx/line-hit', { id: 'line-hit', lineId: 'chapter-1:sfx' })
    await playSFXWithEngine(engine, 'sfx/door', { id: 'door-1' })
    await playAmbientWithEngine(engine, 'ambient/rain', { gainDb: -9 })
    await playAmbientWithEngine(engine, 'ambient/wind', { id: 'wind', lineId: 'chapter-1:ambient', gainDb: -12 })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.currentLineId).toBe('chapter-1:voice')
    expect(projection.sfx).toEqual([
      expect.objectContaining({ id: 'click-1', kind: 'sfx', assetKey: 'sfx/click', loop: false, interruptible: true }),
      expect.objectContaining({ id: 'line-hit', kind: 'sfx', assetKey: 'sfx/line-hit', lineId: 'chapter-1:sfx' }),
      expect.objectContaining({ id: 'door-1', kind: 'sfx', assetKey: 'sfx/door', loop: false, interruptible: true }),
    ])
    expect(projection.ambients).toEqual([
      expect.objectContaining({ id: 'ambient', kind: 'ambient', assetKey: 'ambient/rain', loop: true, interruptible: false }),
      expect.objectContaining({ id: 'wind', kind: 'ambient', assetKey: 'ambient/wind', loop: true, interruptible: false }),
    ])

    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ENDED, {
      channel: 'sfx',
      id: 'click-1',
      assetKey: 'sfx/click',
    })
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.sfx).toEqual([
      expect.objectContaining({ id: 'line-hit', assetKey: 'sfx/line-hit' }),
      expect.objectContaining({ id: 'door-1', assetKey: 'sfx/door' }),
    ])

    await pauseAudioWithEngine(engine, 'ambient')
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.ambients).toEqual([
      expect.objectContaining({ id: 'ambient', state: 'paused' }),
      expect.objectContaining({ id: 'wind', state: 'paused' }),
    ])

    await resumeAudioWithEngine(engine, 'wind')
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.ambients).toEqual([
      expect.objectContaining({ id: 'ambient', state: 'paused' }),
      expect.objectContaining({ id: 'wind', state: 'playing' }),
    ])

    await stopAudioWithEngine(engine, 'master', { fadeOutMs: 100 })
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.sfx).toEqual([
      expect.objectContaining({ id: 'line-hit', state: 'stopping', fadeOutMs: 100 }),
      expect.objectContaining({ id: 'door-1', state: 'stopping', fadeOutMs: 100 }),
    ])
    expect(projection.ambients).toEqual([
      expect.objectContaining({ id: 'ambient', state: 'stopping', fadeOutMs: 100 }),
      expect.objectContaining({ id: 'wind', state: 'stopping', fadeOutMs: 100 }),
    ])
  })

  it('applies audio keep and stop strategies during engine jump transactions', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playVoiceWithEngine(engine, 'voice/checkpoint', { id: 'checkpoint-voice' })
    const checkpoint = await engine.createCheckpoint({
      id: 'audio:checkpoint',
      kind: 'manual',
      point: { stepId: 'audio-checkpoint' },
    })
    await playVoiceWithEngine(engine, 'voice/current', { id: 'current-voice' })

    await engine.jumpTo(checkpoint.id, { audio: 'keep' })
    expect((engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).voices)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'current-voice', assetKey: 'voice/current', state: 'playing' }),
      ]))

    await engine.jumpTo(checkpoint.id, { audio: 'stop' })
    expect((engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).voices)
      .toEqual([expect.objectContaining({ id: 'checkpoint-voice', state: 'stopping' })])
  })

  it('stops tracks owned by an unloaded runtime package', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await engine.setStoryPoint({ stepId: 'runtime-audio-step', contentPackageId: 'runtime.audio' })
    await configureAudioChapterWithEngine(engine, 'runtime-audio', {
      bgm: 'bgm/runtime-chapter',
    })
    await playVoiceWithEngine(engine, 'voice/runtime', { id: 'runtime-voice' })
    await playBGMWithEngine(engine, 'bgm/runtime', { id: 'runtime-bgm' })
    await engine.setStoryPoint({ stepId: 'base-audio-step' })
    await playSFXWithEngine(engine, 'sfx/base', { id: 'base-sfx' })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter.metadata).toEqual({ contentPackageId: 'runtime.audio' })
    expect(projection.voices[0]).toEqual(expect.objectContaining({ contentPackageId: 'runtime.audio' }))
    expect(projection.bgm).toEqual(expect.objectContaining({ contentPackageId: 'runtime.audio' }))
    expect(projection.requiredRuntimePackages).toEqual(['runtime.audio'])
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(['runtime.audio'])

    await engine.notifyRuntimePackageUnload({ id: 'runtime.audio', version: '1.0.0' }, 'runtime.audio')

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter).toBeUndefined()
    expect(projection.voices).toEqual([])
    expect(projection.bgm).toBeUndefined()
    expect(projection.sfx).toEqual([expect.objectContaining({ id: 'base-sfx', state: 'playing' })])
    expect(projection.requiredRuntimePackages).toEqual([])
  })

  it('does not rewrite audio projection when clearing an unrelated runtime package', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await configureAudioChapterWithEngine(engine, 'base-audio', {
      bgm: 'bgm/base-chapter',
    })
    await playBGMWithEngine(engine, 'bgm/base', { id: 'base-bgm' })

    const revision = (engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).revision
    await clearRuntimePackageAudioWithEngine(engine, 'runtime.unrelated')

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.revision).toBe(revision)
    expect(projection.chapter).toEqual(expect.objectContaining({ chapterId: 'base-audio' }))
    expect(projection.bgm).toEqual(expect.objectContaining({ id: 'base-bgm' }))
  })

  it('tracks chapter-only runtime package metadata in active view dependencies', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await engine.setStoryPoint({ stepId: 'runtime-audio-chapter-step', contentPackageId: 'runtime.audio.chapter' })
    await configureAudioChapterWithEngine(engine, 'runtime-audio-chapter')

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter.metadata).toEqual({ contentPackageId: 'runtime.audio.chapter' })
    expect(projection.requiredRuntimePackages).toEqual(['runtime.audio.chapter'])
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(['runtime.audio.chapter'])
  })

  it('merges current runtime package dependencies when audio extends existing package content', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await engine.setStoryPoint({ stepId: 'runtime-audio-delta-step', contentPackageId: 'runtime.audio.delta' })
    await playBGMWithEngine(engine, 'bgm/base-theme', {
      id: 'base-theme',
      metadata: { contentPackageId: 'base.audio' },
    })
    await configureAudioChapterWithEngine(engine, 'base-chapter-delta', {
      metadata: { contentPackageId: 'base.audio' },
    })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toEqual(expect.objectContaining({
      contentPackageId: 'base.audio',
      metadata: {
        contentPackageId: 'base.audio',
        requiredRuntimePackages: ['base.audio', 'runtime.audio.delta'],
      },
    }))
    expect(projection.chapter.metadata).toEqual({
      contentPackageId: 'base.audio',
      requiredRuntimePackages: ['base.audio', 'runtime.audio.delta'],
    })
    expect(projection.requiredRuntimePackages).toEqual(['base.audio', 'runtime.audio.delta'])
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(['base.audio', 'runtime.audio.delta'])

    await engine.notifyRuntimePackageUnload({ id: 'runtime.audio.delta', version: '1.0.0' }, 'runtime.audio.delta')

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.bgm).toBeUndefined()
    expect(projection.chapter).toBeUndefined()
    expect(projection.requiredRuntimePackages).toEqual([])
  })

  it('preserves mixed-package audio projection when engine clears package view state', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await engine.setStoryPoint({ stepId: 'runtime-audio-step', contentPackageId: 'runtime.audio' })
    await playVoiceWithEngine(engine, 'voice/runtime', { id: 'runtime-voice' })
    await engine.setStoryPoint({ stepId: 'base-audio-step' })
    await playSFXWithEngine(engine, 'sfx/base', { id: 'base-sfx' })

    await engine.clearRuntimePackageViewState('runtime.audio')

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection).toBeDefined()
    expect(projection.voices).toEqual([expect.objectContaining({ id: 'runtime-voice', contentPackageId: 'runtime.audio' })])
    expect(projection.sfx).toEqual([expect.objectContaining({ id: 'base-sfx', state: 'playing' })])
  })

  it('stops audio projections that require an unloaded runtime package', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await configureAudioChapterWithEngine(engine, 'dependent-audio', {
      bgm: 'bgm/dependent-chapter',
      metadata: {
        contentPackageId: 'base.audio',
        requiredRuntimePackages: ['runtime.audio-assets'],
      },
    })
    await playBGMWithEngine(engine, 'bgm/dependent', {
      id: 'dependent-bgm',
      contentPackageId: 'base.audio',
      metadata: { requiredRuntimePackages: ['runtime.audio-assets'] },
    })
    await playSFXWithEngine(engine, 'sfx/base', {
      id: 'base-sfx',
      contentPackageId: 'base.audio',
    })

    expect((engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any).requiredRuntimePackages)
      .toEqual(['base.audio', 'runtime.audio-assets'])

    await engine.notifyRuntimePackageUnload({ id: 'runtime.audio-assets', version: '1.0.0' }, 'runtime.audio-assets')

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.chapter).toBeUndefined()
    expect(projection.bgm).toBeUndefined()
    expect(projection.sfx).toEqual([expect.objectContaining({ id: 'base-sfx', state: 'playing' })])
    expect(projection.requiredRuntimePackages).toEqual(['base.audio'])
  })

  it('stores, updates, and resolves HRTF spatial audio and listener state', async () => {
    const engine = createEngine()
    const audio = new AudioPlugin()
    engine.use(audio)
    await engine.init()

    await audio.setListener({
      position: { x: 0, y: 1.6, z: 0 },
      forward: { x: 0, y: 0, z: -1 },
      up: { x: 0, y: 1, z: 0 },
    })
    await audio.playVoice('voice/whisper.wav', {
      id: 'whisper-1',
      characterId: 'rin',
      spatial: AUDIO_SPATIAL_PRESETS['whisper-left'],
    })
    await audio.playSFX('sfx/footstep.wav', {
      id: 'step-1',
      spatial: { mode: 'stage', stageX: 1600, stageY: 540, stageDepth: 1.5 },
    })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.listener).toEqual({
      position: { x: 0, y: 1.6, z: 0 },
      forward: { x: 0, y: 0, z: -1 },
      up: { x: 0, y: 1, z: 0 },
    })
    expect(projection.voices[0].characterId).toBe('rin')
    expect(projection.voices[0].spatial).toMatchObject({
      enabled: true,
      mode: 'polar',
      panningModel: 'hrtf',
      azimuthDeg: -85,
      distance: 0.28,
    })

    const resolvedHeadphones = resolveAudioSpatial(projection.voices[0].spatial, { outputProfile: 'headphones' })!
    expect(resolvedHeadphones.enabled).toBe(true)
    expect(resolvedHeadphones.panningModel).toBe('hrtf')
    expect(resolvedHeadphones.x).toBeLessThan(-0.2)
    expect(resolvedHeadphones.z).toBeLessThan(0)

    const resolvedSpeakers = resolveAudioSpatial(projection.voices[0].spatial, { outputProfile: 'speakers' })!
    expect(resolvedSpeakers.enabled).toBe(true)
    expect(resolvedSpeakers.panningModel).toBe('equalpower')

    const resolvedOff = resolveAudioSpatial(projection.voices[0].spatial, { outputProfile: 'off' })!
    expect(resolvedOff.enabled).toBe(false)

    const baked = resolveAudioSpatial({ ...projection.voices[0].spatial, bakedBinaural: true }, { outputProfile: 'headphones' })!
    expect(baked.enabled).toBe(false)
    expect(baked.bakedBinaural).toBe(true)

    const polarRoundtrip = cartesianToPolar(...Object.values(polarToCartesian(45, 20, 2)) as [number, number, number])
    expect(polarRoundtrip.azimuthDeg).toBeCloseTo(45, 3)
    expect(polarRoundtrip.elevationDeg).toBeCloseTo(20, 3)
    expect(polarRoundtrip.distance).toBeCloseTo(2, 3)

    await setAudioSpatialWithEngine(engine, 'step-1', { mode: 'polar', azimuthDeg: 180, distance: 1.2 })
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.sfx[0].spatial).toMatchObject({ azimuthDeg: 180, distance: 1.2, panningModel: 'hrtf' })

    await expect(setAudioSpatialWithEngine(engine, 'step-1', { distance: -1 })).rejects.toThrow(RangeError)
    await expect(setAudioListenerWithEngine(engine, { position: { x: Number.NaN, y: 0, z: 0 } })).rejects.toThrow(RangeError)
  })

  it('replaces interruptible prior voices on sequential playVoice calls while preserving explicit non-interruptible voices', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playVoiceWithEngine(engine, 'voice/line-1.ogg', {
      id: 'voice-1',
      lineId: 'ch1:1',
      contentPackageId: 'runtime.voice.1',
    })
    await playVoiceWithEngine(engine, 'voice/locked.ogg', {
      id: 'voice-locked',
      lineId: 'ch1:locked',
      interruptible: false,
      contentPackageId: 'runtime.voice.locked',
    })
    await playVoiceWithEngine(engine, 'voice/line-2.ogg', {
      id: 'voice-2',
      lineId: 'ch1:2',
      contentPackageId: 'runtime.voice.2',
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices.map((v: any) => v.id)).toEqual(['voice-locked', 'voice-2'])
    expect(projection.requiredRuntimePackages).toEqual(['runtime.voice.locked', 'runtime.voice.2'])
  })

  it('clears replay and fades only interruptible dialogue when a branch has no take', async () => {
    const engine = createEngine()
    const audio = new AudioPlugin()
    engine.use(audio)
    await engine.init()
    await audio.playVoice('other.ogg', { id: 'locked', interruptible: false })
    await audio.playVoice('prev.ogg', { id: 'line', lineId: 'prev' })
    await audio.playVoice(null, { lineId: 'unvoiced' })
    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toMatchObject([{ id: 'locked', state: 'playing' }, { id: 'line', state: 'stopping' }])
    expect(projection.currentLineId).toBeUndefined()
    expect(projection.currentLineVoice).toBeUndefined()
  })

  it('evicts errored tracks from projection when renderer emits audio/error with trackId', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin())
    await engine.init()

    await playVoiceWithEngine(engine, 'voice/broken.ogg', {
      id: 'broken-voice',
      contentPackageId: 'runtime.broken',
    })
    await playSFXWithEngine(engine, 'sfx/broken.ogg', { id: 'broken-sfx' })

    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ERROR, {
      trackId: 'broken-voice',
      message: 'Decode failed',
    })
    await emitAudioRenderToLogic(engine.getPipeline(), AudioRenderToLogicEvents.ERROR, {
      trackId: 'broken-sfx',
      message: 'Decode failed',
    })

    const projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toEqual([])
    expect(projection.sfx).toEqual([])
    expect(projection.requiredRuntimePackages).toEqual([])
  })

  it('caps concurrent one-shot SFX per asset and globally while preserving looping SFX', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin({
      maxConcurrentSfx: 5,
      maxConcurrentSfxPerAsset: 2,
    }))
    await engine.init()

    await playSFXWithEngine(engine, 'sfx/loop-hum.ogg', { id: 'loop-1', loop: true })
    for (let i = 1; i <= 4; i++) {
      await playSFXWithEngine(engine, 'sfx/gunshot.ogg', { id: `shot-${i}` })
    }

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.sfx.map((t: any) => t.id)).toEqual(['loop-1', 'shot-3', 'shot-4'])

    await playSFXWithEngine(engine, 'sfx/hit-a.ogg', { id: 'hit-a1' })
    await playSFXWithEngine(engine, 'sfx/hit-b.ogg', { id: 'hit-b1' })
    await playSFXWithEngine(engine, 'sfx/hit-c.ogg', { id: 'hit-c1' })

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.sfx).toHaveLength(5)
    expect(projection.sfx.map((t: any) => t.id)).toEqual(['loop-1', 'shot-4', 'hit-a1', 'hit-b1', 'hit-c1'])
  })

  it('fades out interruptible voices smoothly on USER_ADVANCE while preserving non-interruptible voices', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin({ voiceInterruptFadeOutMs: 140 }))
    await engine.init()

    await playVoiceWithEngine(engine, 'voice/narrator-lock.ogg', {
      id: 'voice-locked',
      interruptible: false,
    })
    await playVoiceWithEngine(engine, 'voice/line-1.ogg', {
      id: 'voice-1',
      lineId: 'ch1:1',
    })

    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices.find((v: any) => v.id === 'voice-1')).toMatchObject({
      state: 'playing',
      fadeOutMs: 140,
    })

    await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.USER_ADVANCE, { source: 'click' })

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.currentLineId).toBeUndefined()
    expect(projection.currentLineVoice).toBeUndefined()
    expect(projection.voices.find((v: any) => v.id === 'voice-1')).toMatchObject({
      state: 'stopping',
      fadeOutMs: 140,
    })
    expect(projection.voices.find((v: any) => v.id === 'voice-locked')).toMatchObject({
      state: 'playing',
    })
  })

  it('handles voice playback during fast-forward and read-only skip, resuming on resting lines', async () => {
    const engine = createEngine()
    engine.use(new AudioPlugin({ voiceInterruptFadeOutMs: 120 }))
    await engine.init()

    // 1. Entering fast-forward smoothly fades out an already playing voice
    await engine.setStoryPoint({ chapterId: 'ch1', stepId: 'step-1', lineId: 'ch1:1' })
    await playVoiceWithEngine(engine, 'voice/ch1-1.ogg', { id: 'v1', lineId: 'ch1:1' })
    await engine.showDialogue({ characterName: 'Unit-7', text: 'First voiced line' })

    await engine.startFastForward()
    let projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toEqual([
      expect.objectContaining({ id: 'v1', state: 'stopping', fadeOutMs: 120 }),
    ])

    // 2. Swept lines during fast-forward suppress starting audio tracks while keeping currentLineVoice metadata
    await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.USER_ADVANCE, { source: 'flow-control:fast-forward' })
    await engine.setStoryPoint({ chapterId: 'ch1', stepId: 'step-2', lineId: 'ch1:2' })
    await playVoiceWithEngine(engine, 'voice/ch1-2.ogg', { id: 'v2', lineId: 'ch1:2', characterId: 'unit7' })
    await engine.showDialogue({ characterName: 'Unit-7', text: 'Resting line after stopping fast-forward' })

    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toEqual([])
    expect(projection.currentLineVoice).toEqual({
      assetKey: 'voice/ch1-2.ogg',
      lineId: 'ch1:2',
      characterId: 'unit7',
    })

    // 3. Releasing fast-forward while resting on step-2 plays step-2's voice
    await engine.stopFastForward()
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toEqual([
      expect.objectContaining({
        id: 'v2',
        assetKey: 'voice/ch1-2.ogg',
        state: 'playing',
        fadeOutMs: 120,
      }),
    ])

    // Mark step-2 as read by advancing, then test skipMode: 'read' on read step-2 vs unread step-3
    await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.USER_ADVANCE, { source: 'click' })
    await engine.setFlowControlOptions({ skipMode: 'read' })
    await engine.startSkip()

    // step-2 was already read, so read-skip suppresses starting its voice
    await engine.setStoryPoint({ chapterId: 'ch1', stepId: 'step-2', lineId: 'ch1:2' })
    await playVoiceWithEngine(engine, 'voice/ch1-2.ogg', { id: 'v2-replay', lineId: 'ch1:2' })
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(projection.voices).toEqual([])

    // step-3 is unread, so read-skip stops on it and plays its voice normally
    await engine.setStoryPoint({ chapterId: 'ch1', stepId: 'step-3', lineId: 'ch1:3' })
    await playVoiceWithEngine(engine, 'voice/ch1-3.ogg', { id: 'v3', lineId: 'ch1:3' })
    await engine.showDialogue({ characterName: 'Unit-7', text: 'First unread line' })
    projection = engine.getViewState().plugins[AUDIO_PLUGIN_ID] as any
    expect(engine.getFlowControlState().mode).toBe('normal')
    expect(projection.voices).toEqual([
      expect.objectContaining({
        id: 'v3',
        assetKey: 'voice/ch1-3.ogg',
        state: 'playing',
        fadeOutMs: 120,
      }),
    ])
  })
})

function createEngine(): QuaEngine {
  const engine = new QuaEngine({
    assets: {
      adapter: createMemoryAdapter(),
    },
    store: {
      storage: {
        backend: MemoryBackend,
      },
    },
  })
  engines.push(engine)
  return engine
}

function createMemoryAdapter() {
  return {
    name: 'audio-plugin-test-memory',
    storage: {
      async open() {},
      async close() {},
      async getAsset() { return undefined },
      async storeAsset() {},
      async storeAssets() {},
      async findAssets() { return [] },
      async getAssetWithLocaleFallback() { return undefined },
      async deleteAssetsByBundle() { return 0 },
      async storeBundle() {},
      async getBundle() { return undefined },
      async getAllBundles() { return [] },
      async deleteBundle() {},
      async clearAll() {},
      async getDatabaseSize() { return 0 },
      async cleanupAssets() { return 0 },
      async getCacheStats() {
        return {
          totalAssets: 0,
          totalBundles: 0,
          totalSize: 0,
          oldestAsset: null,
          newestAsset: null,
        }
      },
    },
    fetcher: {
      async fetchBytes(url) {
        throw new Error(`No test asset file registered: ${url}`)
      },
    },
    crypto: {
      async sha256() {
        return ''
      },
    },
  }
}
