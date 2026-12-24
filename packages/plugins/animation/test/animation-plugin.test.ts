import type { QuaEngineInterface } from '@quajs/engine'
import type { QuaViewProjection } from '@quajs/render-core'
import { getSettingsDeveloperValues, getSettingsProjection, SettingsPlugin } from '@quajs/plugin-settings'
import { createFlowControlProjection, createViewLayoutProjection, projectBackground, projectLayerShaders } from '@quajs/render-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANIMATION_SETTINGS_SCOPE,
  animationDecoratorMappings,
  AnimationPlugin,
  characterEnter,
  choicesStagger,
  defineLayerShaderAnimation,
  pauseAnimationWithEngine,
  playAnimationWithEngine,
  playTimelineWithEngine,
  registerAnimationWithEngine,
  resumeAnimationWithEngine,
  seekAnimationWithEngine,
  stageShake,
  stopAnimationWithEngine,
  waitAnimationWithEngine,
} from '../src'

describe('@quajs/plugin-animation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('samples shader progress on the ordinary timeline and releases a retained effect on stop', async () => {
    const engine = createEngine()
    const target = { kind: 'node', id: 'card', overlay: 'menu' } as const
    const timeline = defineLayerShaderAnimation({ target, wgsl: 'fn effect(uv: vec2<f32>)->vec4<f32>{return sampleLayer(uv);}' }, { duration: 200, delay: 40, playbackRate: 2, direction: 'alternate', loop: 2, fill: 'forwards' })
    const playback = await playTimelineWithEngine(engine, timeline, { strictAdapters: true })
    const sample = () => projectLayerShaders(engine.getViewState().animations, Date.now())
    expect(sample()).toEqual([])
    await vi.advanceTimersByTimeAsync(70)
    expect(sample()).toMatchObject([{ id: playback.id, target, progress: 0.5 }])
    await pauseAnimationWithEngine(engine, playback.id)
    await vi.advanceTimersByTimeAsync(250)
    expect(sample()[0]?.progress).toBe(0.5)
    await seekAnimationWithEngine(engine, playback.id, 150)
    expect(sample()[0]?.progress).toBe(0.75)
    await resumeAnimationWithEngine(engine, playback.id)
    await vi.advanceTimersByTimeAsync(125)
    expect(sample()[0]?.progress).toBe(0)
    expect(await stopAnimationWithEngine(engine, playback.id)).toBe(1)
    expect(sample()).toEqual([])
  })

  it('registers APIs and QuaScript decorators', () => {
    const plugin = new AnimationPlugin()
    const registration = plugin.registerAPIs()

    expect(registration.pluginName).toBe('@quajs/plugin-animation')
    expect(registration.apis.map(api => api.name)).toEqual(expect.arrayContaining([
      'registerAnimation',
      'playAnimation',
      'playTimeline',
      'pause',
      'resume',
      'stop',
      'seek',
      'wait',
    ]))
    expect(registration.decorators).toEqual(animationDecoratorMappings)
  })

  it('exposes strict adapter mode as developer settings only', async () => {
    const engine = createEngine()
    const settings = new SettingsPlugin({ builtin: false })
    await settings.init(createPluginContext(engine, [settings]))
    const plugin = new AnimationPlugin({ strictAdapters: true })
    await plugin.init(createPluginContext(engine, [settings, plugin]))

    expect(getSettingsDeveloperValues(engine, ANIMATION_SETTINGS_SCOPE)).toEqual({
      strictAdapters: true,
    })
    expect(getSettingsProjection(engine)?.scopes[ANIMATION_SETTINGS_SCOPE]).toBeUndefined()

    await plugin.destroy?.()
    await settings.destroy?.()
  })

  it('plays named timelines, projects resolved tracks, waits, and commits final values', async () => {
    const engine = createEngine({
      characters: [{
        id: 'Alice',
        name: 'Alice',
        visible: true,
        position: { x: 0 },
      }],
    })

    await registerAnimationWithEngine(engine, {
      id: 'character.enter-left',
      duration: 100,
      tracks: [{
        target: 'actor',
        property: 'position.x',
        keyframes: [
          { at: 0, value: -180 },
          { at: 100, value: 40 },
        ],
      }],
    })

    const played = playAnimationWithEngine(engine, 'character.enter-left', {
      bindings: ['actor=character:Alice'],
      wait: true,
    })

    expect(engine.getViewState().animations).toEqual([
      expect.objectContaining({
        definitionId: 'character.enter-left',
        bindings: { actor: 'character:Alice' },
        resolvedTracks: [
          expect.objectContaining({
            target: 'character:Alice',
            property: 'position.x',
          }),
        ],
      }),
    ])

    await vi.advanceTimersByTimeAsync(100)
    await played

    expect(engine.getViewState().animations).toEqual([])
    expect(engine.getViewState().characters[0].position?.x).toBe(40)
    expect(engine.moveCharacter).toHaveBeenLastCalledWith('Alice', { x: 40 })
  })

  it('supports pause, resume, seek, stop, and wait controls', async () => {
    const engine = createEngine({
      background: { mode: 'image', assetName: 'room.png', x: 0 },
    })

    const playback = await playTimelineWithEngine(engine, {
      duration: 1000,
      tracks: [{
        target: 'background:main',
        property: 'x',
        keyframes: [
          { at: 0, value: 0 },
          { at: 1000, value: 100 },
        ],
      }],
    })

    await vi.advanceTimersByTimeAsync(250)
    await pauseAnimationWithEngine(engine, playback.id)
    expect(engine.getViewState().animations[0].state).toBe('paused')

    await vi.advanceTimersByTimeAsync(1000)
    expect(engine.getViewState().animations).toHaveLength(1)

    await seekAnimationWithEngine(engine, playback.id, 500)
    await resumeAnimationWithEngine(engine, playback.id)
    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      state: 'running',
      pausedAt: undefined,
    }))

    const wait = waitAnimationWithEngine(engine, playback.id)
    await stopAnimationWithEngine(engine, playback.id)
    await expect(wait).resolves.toBeUndefined()
    expect(engine.getViewState().animations).toEqual([])
  })

  it('removes runtime package animation definitions and playbacks on package unload', async () => {
    const engine = createEngine()
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))
    vi.mocked(engine.getStoryPoint).mockReturnValue({ stepId: 'runtime-animation-step', contentPackageId: 'runtime.animation' })

    await registerAnimationWithEngine(engine, {
      id: 'runtime.flash',
      duration: 1000,
      tracks: [{
        target: 'stage:main',
        property: 'opacity',
        keyframes: [
          { at: 0, value: 0 },
          { at: 1000, value: 1 },
        ],
      }],
    })
    await playAnimationWithEngine(engine, 'runtime.flash')

    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      definitionId: 'runtime.flash',
      contentPackageId: 'runtime.animation',
    }))

    await plugin.onRuntimePackageUnload?.({
      ...createPluginContext(engine),
      runtimePackage: {
        package: { id: 'runtime.animation', version: '1.0.0' },
        bundleName: 'runtime.animation',
      },
    })

    expect(engine.getViewState().animations).toEqual([])
    await expect(playAnimationWithEngine(engine, 'runtime.flash')).rejects.toThrow('Animation definition "runtime.flash" is not registered.')
  })

  it('shares animation definitions across package-scoped engine facades', async () => {
    const engine = createEngine()
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))

    await withRuntimePackageContext(engine, 'runtime.animation', async (runtimeEngine) => {
      await registerAnimationWithEngine(runtimeEngine, {
        id: 'runtime.flash',
        duration: 1000,
        tracks: [{
          target: 'stage:main',
          property: 'opacity',
          keyframes: [
            { at: 0, value: 0 },
            { at: 1000, value: 1 },
          ],
        }],
      })
    })

    await playAnimationWithEngine(engine, 'runtime.flash')

    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      definitionId: 'runtime.flash',
      contentPackageId: 'runtime.animation',
    }))

    await plugin.onRuntimePackageUnload?.({
      ...createPluginContext(engine),
      runtimePackage: {
        package: { id: 'runtime.animation', version: '1.0.0' },
        bundleName: 'runtime.animation',
      },
    })

    expect(engine.getViewState().animations).toEqual([])
    await expect(playAnimationWithEngine(engine, 'runtime.flash')).rejects.toThrow('Animation definition "runtime.flash" is not registered.')
  })

  it('keeps definitions apart when the host and two packages use the same id', async () => {
    const engine = createEngine()
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))
    const shake = (duration: number) => ({
      id: 'shake',
      duration,
      tracks: [{ target: 'stage:main', property: 'x', keyframes: [{ at: 0, value: 0 }, { at: duration, value: 1 }] }],
    })
    const playedDuration = async (packageId?: string) => await withRuntimePackageContext(engine, packageId as string, async scoped =>
      (await playAnimationWithEngine(scoped, 'shake')).duration)
    for (const [packageId, duration] of [['gen-a', 200], ['gen-b', 300]] as const)
      await withRuntimePackageContext(engine, packageId, async scoped => await registerAnimationWithEngine(scoped, shake(duration)))

    expect(await playedDuration()).toBe(300)
    await registerAnimationWithEngine(engine, shake(100))
    expect(await playedDuration('gen-a')).toBe(200)
    expect(await playedDuration('gen-b')).toBe(300)
    expect(await playedDuration('gen-c')).toBe(100)
    expect(await playedDuration()).toBe(100)

    await plugin.onRuntimePackageUnload?.({
      ...createPluginContext(engine),
      runtimePackage: { package: { id: 'gen-b', version: '1.0.0' }, bundleName: 'gen-b' },
    })
    expect(await playedDuration('gen-a')).toBe(200)
    expect(await playedDuration('gen-b')).toBe(100)
  })

  it('leaves the audio state with the host when a package animates a bus gain', async () => {
    const engine = createEngine({ plugins: { audio: { unlocked: true, buses: { bgm: { gainDb: 0 } } } } })
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))
    await withRuntimePackageContext(engine, 'gen-a', async (scoped) => {
      await playTimelineWithEngine(scoped, {
        duration: 100,
        tracks: [{ target: 'audioBus:bgm', property: 'gainDb', keyframes: [{ at: 0, value: 0 }, { at: 100, value: -12 }] }],
      })
    })
    await vi.advanceTimersByTimeAsync(200)

    expect(engine.getViewState().plugins?.audio).toEqual({ unlocked: true, buses: { bgm: { gainDb: -12 } } })
  })

  it('merges current runtime package dependencies for metadata-owned animation definitions', async () => {
    const engine = createEngine()
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))

    await withRuntimePackageContext(engine, 'runtime.animation-delta', async (runtimeEngine) => {
      await registerAnimationWithEngine(runtimeEngine, {
        id: 'base.flash-delta',
        metadata: { contentPackageId: 'base.animation' },
        duration: 1000,
        tracks: [{
          target: 'stage:main',
          property: 'opacity',
          keyframes: [
            { at: 0, value: 0 },
            { at: 1000, value: 1 },
          ],
        }],
      })
    })

    await playAnimationWithEngine(engine, 'base.flash-delta')

    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      definitionId: 'base.flash-delta',
      contentPackageId: 'base.animation',
      requiredRuntimePackages: ['base.animation', 'runtime.animation-delta'],
    }))

    await plugin.onRuntimePackageUnload?.({
      ...createPluginContext(engine),
      runtimePackage: {
        package: { id: 'runtime.animation-delta', version: '1.0.0' },
        bundleName: 'runtime.animation-delta',
      },
    })

    expect(engine.getViewState().animations).toEqual([])
    await expect(playAnimationWithEngine(engine, 'base.flash-delta')).rejects.toThrow('Animation definition "base.flash-delta" is not registered.')
  })

  it('projects delay, direction, fill, and commit metadata and keeps filled projections when requested', async () => {
    const engine = createEngine()
    const played = playTimelineWithEngine(engine, {
      duration: 100,
      delay: 50,
      direction: 'reverse',
      fill: 'forwards',
      commit: 'none',
      tracks: [{
        target: 'stage:main',
        property: 'opacity',
        keyframes: [
          { at: 0, value: 0 },
          { at: 100, value: 1 },
        ],
      }],
    }, { wait: true })

    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      delay: 50,
      direction: 'reverse',
      fill: 'forwards',
      commit: 'none',
    }))

    await vi.advanceTimersByTimeAsync(150)
    await played

    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      state: 'stopped',
      endedAt: expect.any(Number),
    }))
  })

  it('removes filled stopped runtime package projections on package unload', async () => {
    const engine = createEngine()
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))
    const played = playTimelineWithEngine(engine, {
      contentPackageId: 'runtime.animation',
      duration: 100,
      fill: 'forwards',
      commit: 'none',
      tracks: [{
        target: 'stage:main',
        property: 'opacity',
        keyframes: [
          { at: 0, value: 0 },
          { at: 100, value: 1 },
        ],
      }],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played
    expect(engine.getViewState().animations[0]).toEqual(expect.objectContaining({
      state: 'stopped',
      contentPackageId: 'runtime.animation',
    }))

    await plugin.onRuntimePackageUnload?.({
      ...createPluginContext(engine),
      runtimePackage: {
        package: { id: 'runtime.animation', version: '1.0.0' },
        bundleName: 'runtime.animation',
      },
    })

    expect(engine.getViewState().animations).toEqual([])
  })

  it('commits terminal values according to playback direction', async () => {
    const engine = createEngine({
      characters: [{
        id: 'Alice',
        name: 'Alice',
        visible: true,
        position: { x: 10 },
      }],
    })

    const played = playTimelineWithEngine(engine, {
      duration: 100,
      direction: 'reverse',
      tracks: [{
        target: 'character:Alice',
        property: 'position.x',
        keyframes: [
          { at: 0, value: 10 },
          { at: 100, value: 60 },
        ],
      }],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played

    expect(engine.getViewState().characters[0].position?.x).toBe(10)
  })

  it('commits final values under the animation runtime package context', async () => {
    const engine = createEngine({
      background: {
        mode: 'layered',
        layers: [{
          id: 'fog',
          assetName: 'fog.png',
          opacity: 0,
          metadata: { contentPackageId: 'runtime.background-base' },
        }],
      },
      characters: [{
        id: 'Alice',
        name: 'Alice',
        visible: true,
        position: { x: 0 },
        metadata: { contentPackageId: 'runtime.character-base' },
      }],
      plugins: {
        stage: {
          contentPackageId: 'runtime.stage-base',
          x: 0,
        },
      },
    })

    const played = playTimelineWithEngine(engine, {
      contentPackageId: 'runtime.animation-delta',
      duration: 100,
      tracks: [{
        target: 'character:Alice',
        property: 'position.x',
        keyframes: [
          { at: 0, value: 0 },
          { at: 100, value: 80 },
        ],
      }, {
        target: 'backgroundLayer:fog',
        property: 'opacity',
        keyframes: [
          { at: 0, value: 0 },
          { at: 100, value: 0.8 },
        ],
      }, {
        target: 'stage:main',
        property: 'x',
        keyframes: [
          { at: 0, value: 0 },
          { at: 100, value: 24 },
        ],
      }],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played

    expect(engine.getViewState().characters[0]).toEqual(expect.objectContaining({
      position: { x: 80 },
      metadata: {
        contentPackageId: 'runtime.character-base',
        requiredRuntimePackages: ['runtime.character-base', 'runtime.animation-delta'],
      },
    }))
    expect(engine.getViewState().background?.layers?.[0]).toEqual(expect.objectContaining({
      id: 'fog',
      opacity: 0.8,
      metadata: {
        contentPackageId: 'runtime.background-base',
        requiredRuntimePackages: ['runtime.background-base', 'runtime.animation-delta'],
      },
    }))
    expect(engine.getViewState().plugins.stage).toEqual({
      contentPackageId: 'runtime.stage-base',
      requiredRuntimePackages: ['runtime.stage-base', 'runtime.animation-delta'],
      x: 24,
    })
  })

  it('commits dialogue and choice motion state into plugin projections', async () => {
    const engine = createEngine({
      dialogue: { visible: true, text: 'Line' },
      choices: [{ id: 'yes', text: 'Yes', enabled: true }],
    })

    const played = playTimelineWithEngine(engine, {
      duration: 100,
      tracks: [
        {
          target: 'dialogue:box',
          property: 'opacity',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 1 },
          ],
        },
        {
          target: 'choices:panel',
          property: 'y',
          keyframes: [
            { at: 0, value: 20 },
            { at: 100, value: 0 },
          ],
        },
        {
          target: 'choice:yes',
          property: 'opacity',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 1 },
          ],
        },
      ],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played

    expect(engine.getViewState().plugins.dialogue).toEqual({ opacity: 1 })
    expect(engine.getViewState().plugins.choices).toEqual({
      y: 0,
      choices: {
        yes: { opacity: 1 },
      },
    })
  })

  it('commits rich dialogue typography transitions back into dialogue text projection', async () => {
    const engine = createEngine({
      dialogue: {
        visible: true,
        text: {
          kind: 'rich-text',
          blocks: [{
            id: 'line',
            spans: [
              { text: 'Hello ' },
              { id: 'keyword', text: 'World', color: '#000000', fontSize: 20, fontWeight: 400 },
            ],
          }],
        },
      },
    })

    const played = playTimelineWithEngine(engine, {
      duration: 100,
      tracks: [
        {
          target: 'richText:dialogue',
          property: 'fontFamily',
          keyframes: [
            { at: 0, value: 'Qua Sans' },
            { at: 100, value: 'Qua Serif' },
          ],
        },
        {
          target: 'richTextBlock:dialogue:line',
          property: 'x',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 12 },
          ],
        },
        {
          target: 'richTextSpan:dialogue:keyword',
          property: 'color',
          interpolation: 'color',
          keyframes: [
            { at: 0, value: '#000000' },
            { at: 100, value: '#ffffff' },
          ],
        },
        {
          target: 'richTextSpan:dialogue:keyword',
          property: 'fontSize',
          keyframes: [
            { at: 0, value: 20 },
            { at: 100, value: 40 },
          ],
        },
        {
          target: 'richTextSpan:dialogue:keyword',
          property: 'fontWeight',
          keyframes: [
            { at: 0, value: 400 },
            { at: 100, value: 700 },
          ],
        },
      ],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played

    const text = engine.getViewState().dialogue.text as any
    expect(engine.getViewState().animations).toEqual([])
    expect(text.fontFamily).toBe('Qua Serif')
    expect(text.blocks[0].x).toBe(12)
    expect(text.blocks[0].spans[1]).toEqual(expect.objectContaining({
      color: '#ffffff',
      fontSize: 40,
      fontWeight: 700,
    }))
    expect(engine.showDialogue).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.objectContaining({ kind: 'rich-text' }),
    }))
  })

  it('reconciles restored running projections into completion timers', async () => {
    const engine = createEngine({
      animations: [{
        id: 'restored:animation',
        state: 'running',
        startedAt: 1000,
        duration: 100,
        playbackRate: 1,
        fill: 'none',
        resolvedTracks: [{
          target: 'stage:main',
          property: 'x',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 10 },
          ],
        }],
      }],
    })
    vi.setSystemTime(1050)
    const plugin = new AnimationPlugin()
    await plugin.init(createPluginContext(engine))

    await vi.advanceTimersByTimeAsync(50)

    expect(engine.getViewState().animations).toEqual([])
    await plugin.destroy?.()
  })

  it('commits background and layered background motion tracks', async () => {
    const engine = createEngine({
      background: {
        mode: 'layered',
        x: 0,
        scale: 1,
        layers: [{
          id: 'fog',
          assetName: 'fog.png',
          opacity: 0.2,
          composition: {
            filter: { blur: 0, brightness: 1 },
          },
        }],
      },
    })

    const played = playTimelineWithEngine(engine, {
      duration: 100,
      tracks: [
        {
          target: 'background:main',
          property: 'scale',
          keyframes: [
            { at: 0, value: 1 },
            { at: 100, value: 1.2 },
          ],
        },
        {
          target: 'background:main',
          property: 'x',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 50 },
          ],
        },
        {
          target: 'backgroundLayer:fog',
          property: 'composition.filter.blur',
          keyframes: [
            { at: 0, value: 0 },
            { at: 100, value: 8 },
          ],
        },
        {
          target: 'backgroundLayer:fog',
          property: 'opacity',
          keyframes: [
            { at: 0, value: 0.2 },
            { at: 100, value: 0.8 },
          ],
        },
      ],
    }, { wait: true })

    await vi.advanceTimersByTimeAsync(100)
    await played

    expect(engine.getViewState().background).toEqual(expect.objectContaining({
      x: 50,
      scale: 1.2,
    }))
    expect(engine.getViewState().background?.layers?.[0]).toEqual(expect.objectContaining({
      id: 'fog',
      opacity: 0.8,
      composition: {
        filter: { blur: 8, brightness: 1 },
      },
    }))
  })

  it('detaches nested layer video state during sampling and final commit', async () => {
    const engine = createEngine({ background: {
      mode: 'layered',
      layers: [{ id: 'rain', assetName: 'rain.mp4', assetType: 'video', video: { assetName: 'rain.mp4', volume: 1 } }],
    } })
    const original = engine.getViewState().background!
    await playTimelineWithEngine(engine, {
      duration: 1000,
      tracks: [{ target: 'backgroundLayer:rain', property: 'video.volume', keyframes: [{ at: 0, value: 1 }, { at: 1000, value: 0 }] }],
    })
    const sampled = projectBackground(original, engine.getViewState().animations, 1500)
    expect(sampled?.layers?.[0].video?.volume).toBe(0.5)
    expect(original.layers?.[0].video?.volume).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(engine.getViewState().background?.layers?.[0].video?.volume).toBe(0)
    expect(original.layers?.[0].video?.volume).toBe(1)
  })

  it('warns for missing adapters by default and supports strict adapter mode', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const engine = createEngine()

    await playTimelineWithEngine(engine, {
      duration: 100,
      tracks: [{
        target: 'futureThing:one',
        property: 'x',
        keyframes: [{ at: 0, value: 1 }],
      }],
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No animation target adapter registered'))
    await stopAnimationWithEngine(engine)

    await expect(playTimelineWithEngine(engine, {
      duration: 100,
      tracks: [{
        target: 'futureThing:two',
        property: 'x',
        keyframes: [{ at: 0, value: 1 }],
      }],
    }, { strictAdapters: true })).rejects.toThrow('No animation target adapter registered')
  })

  it('creates visual novel motion preset timelines', () => {
    expect(characterEnter({ target: 'character:Alice' }).tracks.map(track => track.target)).toEqual([
      'character:Alice',
      'character:Alice',
    ])
    expect(stageShake({ intensity: 12 }).tracks.map(track => track.property)).toEqual(['x', 'y'])
    expect(choicesStagger({ choiceIds: ['yes', 'no'], stagger: 50 }).duration).toBe(370)
  })
})

function createPluginContext(engine: QuaEngineInterface, plugins: Array<{ name: string, id?: string }> = []) {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin as any]))
  const byId = new Map(plugins.filter(plugin => plugin.id).map(plugin => [plugin.id!, plugin as any]))
  return {
    engine,
    store: engine.getStore(),
    assets: {},
    pipeline: createPipelineStub(),
    plugins: {
      getPlugin: (name: string) => byName.get(name),
      getPluginById: (id: string) => byId.get(id),
      getAllPlugins: () => byName,
      hasPlugin: (name: string) => byName.has(name),
    },
  } as any
}

function createPipelineStub() {
  const listeners = new Map<string, Set<(context: any) => void | Promise<void>>>()
  return {
    on(type: string, listener: (context: any) => void | Promise<void>) {
      const set = listeners.get(type) || new Set()
      set.add(listener)
      listeners.set(type, set)
    },
    off(type: string, listener: (context: any) => void | Promise<void>) {
      listeners.get(type)?.delete(listener)
    },
    async emit(type: string, payload: unknown) {
      for (const listener of listeners.get(type) || []) {
        await listener({ event: { type, payload } })
      }
    },
  }
}

function createEngine(viewPatch: Partial<QuaViewProjection> = {}) {
  let currentRuntimePackageId: string | undefined
  const view: QuaViewProjection = {
    layout: createViewLayoutProjection(),
    background: undefined,
    characters: [],
    dialogue: { visible: false, text: '' },
    choices: [],
    ui: { visible: true, overlays: {} },
    flowControl: createFlowControlProjection(),
    effects: [],
    animations: [],
    plugins: {},
    ...viewPatch,
  }

  const store = {
    commit: vi.fn((mutation: string, payload: any) => {
      if (mutation === 'setPluginProjection') {
        view.plugins = {
          ...view.plugins,
          [payload.pluginId]: payload.projection,
        }
      }
    }),
  }
  const engine = {
    getStoryPoint: vi.fn(() => undefined),
    getCurrentRuntimePackageId: vi.fn(() => currentRuntimePackageId),
    withRuntimePackageContext: vi.fn(async (packageId: string | undefined, operation: (engine: QuaEngineInterface) => unknown) => {
      const previousPackageId = currentRuntimePackageId
      currentRuntimePackageId = packageId
      try {
        return await operation(engine as unknown as QuaEngineInterface)
      }
      finally {
        currentRuntimePackageId = previousPackageId
      }
    }),
    getViewState: vi.fn(() => ({
      ...view,
      plugins: { ...view.plugins },
      characters: view.characters.map(character => ({
        ...character,
        position: character.position ? { ...character.position } : undefined,
      })),
      animations: view.animations.map(animation => ({
        ...animation,
        resolvedTracks: animation.resolvedTracks.map(track => ({
          ...track,
          keyframes: track.keyframes.map(keyframe => ({ ...keyframe })),
        })),
      })),
    })),
    setAnimationProjection: vi.fn(async (animation) => {
      view.animations = [
        ...view.animations.filter(existing => existing.id !== animation.id),
        animation,
      ]
    }),
    removeAnimationProjection: vi.fn(async (id) => {
      view.animations = view.animations.filter(animation => animation.id !== id)
    }),
    clearAnimationProjections: vi.fn(async () => {
      view.animations = []
    }),
    moveCharacter: vi.fn(async (id: string, position: any) => {
      view.characters = view.characters.map(character =>
        character.id === id
          ? {
              ...character,
              position,
              metadata: currentRuntimePackageId
                ? mergeRuntimePackageMetadata(character.metadata, currentRuntimePackageId)
                : character.metadata,
            }
          : character,
      )
    }),
    setCharacterSprite: vi.fn(async (id: string, sprite: string | undefined) => {
      view.characters = view.characters.map(character =>
        character.id === id ? { ...character, sprite } : character,
      )
    }),
    setCharacterExpression: vi.fn(async (id: string, expression: string | undefined) => {
      view.characters = view.characters.map(character =>
        character.id === id ? { ...character, expression } : character,
      )
    }),
    showCharacter: vi.fn(async (character: any) => {
      view.characters = [
        ...view.characters.filter(existing => existing.id !== character.id),
        character,
      ]
    }),
    hideCharacter: vi.fn(async (id: string) => {
      view.characters = view.characters.map(character =>
        character.id === id ? { ...character, visible: false } : character,
      )
    }),
    setBackgroundProjection: vi.fn(async (background) => {
      view.background = background
    }),
    updateUI: vi.fn(async (elementId: string, config: Record<string, unknown>) => {
      view.ui = {
        ...view.ui,
        overlays: {
          ...(view.ui.overlays || {}),
          [elementId]: config,
        },
      }
    }),
    showDialogue: vi.fn(async (dialogue: any) => {
      view.dialogue = {
        visible: dialogue.visible !== false,
        text: dialogue.text || '',
        characterId: dialogue.characterId,
        characterName: dialogue.characterName,
        mode: dialogue.mode,
      }
    }),
    hideDialogue: vi.fn(async () => {
      view.dialogue = { ...view.dialogue, visible: false }
    }),
    showChoices: vi.fn(async (choices: any[]) => {
      view.choices = choices.map(choice => ({
        id: choice.id,
        text: choice.text,
        enabled: choice.enabled !== false,
        metadata: choice.metadata,
      }))
    }),
    getPluginProjection: vi.fn((pluginId: string) => view.plugins[pluginId]),
    setPluginProjection: vi.fn(async (pluginId: string, projection: unknown) => {
      view.plugins = {
        ...view.plugins,
        [pluginId]: projection,
      }
    }),
    getStore: vi.fn(() => store),
  } as unknown as QuaEngineInterface & {
    moveCharacter: ReturnType<typeof vi.fn>
    setBackgroundProjection: ReturnType<typeof vi.fn>
  }

  return engine
}

async function withRuntimePackageContext<T>(
  engine: QuaEngineInterface,
  packageId: string,
  operation: (engine: QuaEngineInterface) => T | Promise<T>,
): Promise<T> {
  const facade = new Proxy(engine, {
    get(target, property, receiver) {
      if (property === 'getCurrentRuntimePackageId') {
        return () => packageId
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return await operation(facade)
}

function mergeRuntimePackageMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> {
  const next = metadata ? { ...metadata } : {}
  const contentPackageId = typeof next.contentPackageId === 'string' ? next.contentPackageId : undefined
  const requiredRuntimePackages = Array.from(new Set([
    ...(contentPackageId ? [contentPackageId] : []),
    ...(Array.isArray(next.requiredRuntimePackages)
      ? next.requiredRuntimePackages.filter((item): item is string => typeof item === 'string')
      : []),
    packageId,
  ]))

  if (!contentPackageId) {
    next.contentPackageId = packageId
  }
  else if (contentPackageId !== packageId) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  return next
}
