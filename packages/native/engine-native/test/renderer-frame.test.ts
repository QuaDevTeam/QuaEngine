import { describe, expect, it } from 'vitest'
import { createNativeRendererJsonFrameInput, createNativeRendererViewProjection } from '../src'

describe('native renderer frame serialization', () => {
  it('preserves page identity separately from the live overlay and normalizes durations', () => {
    const project = (durationMs: number) => {
      const surface = { key: 'demo/app', pageTransition: { key: 'load', durationMs } }
      const frame = createNativeRendererViewProjection({ ui: { visible: true, overlays: { menu: { visible: true, surface } } } })
      const [overlay] = (frame.ui as { overlays: { elementId: string, surface: Record<string, unknown> }[] }).overlays
      expect(overlay.elementId).toBe('menu')
      expect(overlay.surface.key).toBe('demo/app')
      return overlay.surface.pageTransition
    }
    expect(project(220)).toEqual({ key: 'load', durationMs: 220 })
    expect(project(-1)).toEqual({ key: 'load', durationMs: 0 })
    expect(project(Number.NaN)).toBeUndefined()
  })

  it('projects an optional loading scene without demanding the destination or mutating engine state', () => {
    const preparation = { id: 'startup', images: [{ assetType: 'images', assetName: 'title.webp', provenance: { contentPackageId: 'chapter' } }] }
    const nativeStartup = { revealAfterMs: 0, minVisibleMs: 250, handoffGraceMs: 100, checkId: 1 }
    const view = {
      background: { mode: 'image', assetName: 'room.webp' },
      characters: [{ id: 'alice', visible: true, sprite: 'alice.webp' }],
      ui: { visible: true, overlays: { title: { visible: true, title: 'Title' } } },
      plugins: { 'asset-loading': { visible: true, preparation, nativeStartup } },
    }
    const surface = { pluginId: 'asset-loading', createOverlays: () => ({ elementId: 'asset-loading', visible: true, surface: { key: 'test' } }) }
    const frame = createNativeRendererViewProjection(view, { featureSurfaces: [surface] })
    expect(frame.background).toBeUndefined()
    expect(frame.characters).toBeUndefined()
    expect(frame.ui).toMatchObject({ overlays: [{ elementId: 'asset-loading' }] })
    expect((frame.ui as { overlays: unknown[] }).overlays).toHaveLength(1)
    expect(view.ui.overlays.title.visible).toBe(true)
    expect(createNativeRendererViewProjection(view).background).toBeDefined()
    preparation.images[0].assetName = 'changed.webp'
    nativeStartup.checkId = 2
    expect(frame.plugins).toMatchObject({ 'asset-loading': { nativeStartup: { revealAfterMs: 0, minVisibleMs: 250, handoffGraceMs: 100, checkId: 1 } } })
    expect(frame.plugins).toMatchObject({ 'asset-loading': { preparation: { images: [{ assetName: 'title.webp', provenance: { contentPackageId: 'chapter' } }] } } })
  })
  it('serializes preparation and sampled shader progress without aliasing the stored value', () => {
    const shaderTransition = { shader: { wgsl: 'source', glsl: 'source', params: [1, 2, 3, 4] }, incomingLayerIds: ['new'], progress: 0 }
    const background = { mode: 'layered', preparationId: 'prepare-1', shaderTransition, layers: [{ id: 'old', assetName: 'old.png' }, { id: 'new', assetName: 'new.png' }] }
    const frame = createNativeRendererJsonFrameInput({ background, animations: [{ id: 'transition', startedAt: 1000, state: 'running', duration: 1000, resolvedTracks: [{ target: 'background:main', property: 'shaderTransition.progress', keyframes: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] }] }] }, { now: 1500 })
    expect(frame.view.background).toMatchObject({ preparationId: 'prepare-1', shaderTransition: { progress: 0.5, shader: { params: [1, 2, 3, 4] } } })
    expect(shaderTransition.progress).toBe(0)
    shaderTransition.shader.params[0] = 99
    expect(frame.view.background).toMatchObject({ shaderTransition: { shader: { params: [1, 2, 3, 4] } } })
  })

  it('projects a scene-only frame while preserving the engine UI and image composition', () => {
    const view = {
      background: { mode: 'layered', assetName: 'room.png', layers: [{ id: 'photo', assetName: 'photo.png', x: 370, y: 240, width: 420, height: 280, zIndex: 5 }] },
      characters: [{ id: 'alice', name: 'Alice', visible: true, sprite: 'alice.png' }],
      dialogue: { visible: true, text: 'Keep this line' },
      choices: [{ id: 'a', text: 'A', enabled: true }],
      ui: { visible: false, overlays: { menu: { visible: true, title: 'Menu' } } },
    }
    const frame = createNativeRendererViewProjection(view)
    expect(frame.background).toMatchObject({ layers: [{ assetName: 'room.png' }, { assetName: 'photo.png', x: 370, y: 240, width: 420, height: 280 }] })
    expect(frame.characters).toMatchObject([{ id: 'alice', visible: true }])
    expect(frame.dialogue).toMatchObject({ visible: false })
    expect(frame.choices).toMatchObject({ visible: false, choices: [] })
    expect(frame.ui).toEqual({ visible: false, overlays: [] })
    expect(view.dialogue.visible).toBe(true)
    const restored = createNativeRendererViewProjection({ ...view, ui: { ...view.ui, visible: true } })
    expect(restored.dialogue).toMatchObject({ visible: true })
    expect(restored.choices).toMatchObject({ choices: [{ id: 'a' }] })
  })

  it('samples placed image motion while UI is hidden and retains live native tracks', () => {
    const view = {
      background: { mode: 'layered', assetName: 'room.png', layers: [{ id: 'photo', assetName: 'photo.png', x: 100, y: 110, width: 420, height: 280 }] },
      ui: { visible: false },
      animations: [{ id: 'photo-motion', state: 'running', startedAt: 1000, duration: 1000, playbackRate: 1, resolvedTracks:
        Object.entries({ x: [100, 500], y: [110, 250], width: [420, 480], height: [280, 320], scale: [1, 0.8], rotation: [0, -12], opacity: [1, 0.6] })
          .map(([property, [from, to]]) => ({ target: 'backgroundLayer:photo', property, keyframes: [{ at: 0, value: from }, { at: 1000, value: to }] })) }],
    }
    const sampled = createNativeRendererJsonFrameInput(view, { now: 1500 })
    expect(sampled.view.background).toMatchObject({ layers: [{ assetName: 'room.png' }, { id: 'photo', x: 300, y: 180, width: 450, height: 300, scale: 0.9, rotation: -6, opacity: 0.8 }] })
    expect(sampled.view.ui).toMatchObject({ visible: false })
    const live = createNativeRendererJsonFrameInput(view, { now: 1500, projectAnimations: false })
    expect(live.view.background).toMatchObject({ layers: [{ assetName: 'room.png' }, { id: 'photo', x: 100, width: 420 }] })
    expect(live.view.animations).toMatchObject(view.animations)
    expect(view.background.layers[0].x).toBe(100)
  })

  it('preserves engine-owned flow mode and policy across the native frame boundary', () => {
    const flowControl = { revision: 3, mode: 'skip', skipMode: 'read', policy: { skippable: true }, stopAtChoices: true }
    const frame = createNativeRendererJsonFrameInput({ flowControl })
    expect(frame.view.flowControl).toEqual(flowControl)
    flowControl.mode = 'normal'
    flowControl.policy.skippable = false
    expect(frame.view.flowControl).toMatchObject({ mode: 'skip', policy: { skippable: true } })
    expect(createNativeRendererJsonFrameInput({ flowControl }).view.flowControl).toMatchObject({ mode: 'normal' })
  })
  it('preserves scene lighting without aliasing and clears it on an unlit background', () => {
    const lighting = { ambient: [1.02, 0.98, 0.92], shade: { color: [0.9, 0.94, 1], from: [0.2, 0], to: [0.8, 1] } }
    const view = { background: { mode: 'image', assetName: 'room.png', characterLighting: lighting } }
    const frame = createNativeRendererJsonFrameInput(view)
    expect(frame.view.background).toMatchObject({ characterLighting: lighting })
    lighting.ambient[0] = 0
    lighting.shade.from[0] = 1
    expect(frame.view.background).toMatchObject({ characterLighting: { ambient: [1.02, 0.98, 0.92], shade: { from: [0.2, 0] } } })
    expect(createNativeRendererJsonFrameInput({ background: { mode: 'image', assetName: 'day.png' } }).view.background)
      .not
      .toHaveProperty('characterLighting')
  })

  it('uses the same bounded lighting defaults as the Web material', () => {
    expect(createNativeRendererJsonFrameInput({ background: { mode: 'image', characterLighting: {
      ambient: [-1, 9, Number.NaN],
      shade: { color: [9, -1], from: [-2, 4], to: [Number.NaN] },
    } } }).view.background).toMatchObject({ characterLighting: {
      ambient: [0, 1.5, 1],
      shade: { color: [1, 0, 1], from: [0, 1], to: [1, 1] },
    } })
  })
  it('preserves stage, camera, dialogue, choice and rich-span timeline results', () => {
    const track = (target: string, property: string) => ({ target, property, keyframes: [{ at: 0, value: 0 }, { at: 1000, value: 100 }] })
    const frame = createNativeRendererJsonFrameInput({
      plugins: { camera: { x: 15 } },
      dialogue: { visible: true, text: { kind: 'rich-text', blocks: [{ id: 'line', spans: [{ id: 'word', text: 'Animated' }] }] } },
      choices: [{ id: 'one', text: 'One' }],
      animations: [{ id: 'motion', state: 'running', startedAt: 1000, duration: 1000, resolvedTracks: [track('stage:main', 'x'), track('dialogue:box', 'y'), track('choices:panel', 'y'), track('choice:one', 'x'), track('richTextSpan:dialogue:word', 'fontSize')] }],
    }, { now: 1500 })
    expect(frame.view.stage).toEqual({ x: 50 })
    expect(frame.view.camera).toEqual({ x: 15 })
    expect(frame.view.dialogue).toMatchObject({ y: 50, text: { blocks: [{ id: 'line', spans: [{ id: 'word', style: { fontSize: 50 } }] }] } })
    expect(frame.view.choices).toMatchObject({ y: 50, choices: [{ id: 'one', x: 50 }] })
  })

  it('keeps engine-owned settled motion when Rust projects active timelines', () => {
    const frame = createNativeRendererJsonFrameInput({
      plugins: { dialogue: { x: 25 }, choices: { y: 40, choices: { one: { scale: 0.8 } } } },
      dialogue: { visible: true, text: 'Settled' },
      choices: [{ id: 'one', text: 'One' }],
    }, { projectAnimations: false })
    expect(frame.view.dialogue).toMatchObject({ x: 25 })
    expect(frame.view.choices).toMatchObject({ y: 40, choices: [{ id: 'one', scale: 0.8 }] })
  })

  it('preserves background composition fields across the native frame boundary', () => {
    const frame = createNativeRendererJsonFrameInput({
      background: {
        mode: 'image',
        assetName: 'bg/filtered.png',
        composition: {
          blendMode: 'screen',
          isolation: true,
          filter: { brightness: 1.2, contrast: 1.1, hueRotate: 90, invert: 0.25 },
          mask: { assetName: 'masks/vignette.png', assetType: 'images', mode: 'alpha' },
        },
      },
    })

    expect(frame.view.background).toEqual(expect.objectContaining({
      composition: {
        blendMode: 'screen',
        isolation: true,
        filter: { brightness: 1.2, contrast: 1.1, hueRotate: 90, invert: 0.25 },
        mask: { assetName: 'masks/vignette.png', assetType: 'images', mode: 'alpha' },
      },
    }))
  })

  it('serializes rich text font families as native string arrays', () => {
    const frame = createNativeRendererJsonFrameInput({
      dialogue: {
        visible: true,
        mode: 'say',
        speaker: 'Mira',
        speakerStyle: { fontFamily: 'Noto Sans' },
        text: {
          blocks: [{
            spans: [{
              text: 'High resolution text',
              fontFamily: ['Noto Sans', 'Noto Serif'],
            }],
          }],
        },
      },
    })

    expect(frame.view.dialogue).toEqual(expect.objectContaining({
      speakerStyle: expect.objectContaining({ fontFamily: ['Noto Sans'] }),
      text: {
        blocks: [{
          style: {},
          spans: [{
            text: 'High resolution text',
            style: { fontFamily: ['Noto Sans', 'Noto Serif'] },
          }],
        }],
        style: {},
      },
    }))
  })

  it('preserves CSS metric inheritance through documents, blocks, spans and speaker styles', () => {
    const text = {
      fontSize: '24px',
      lineHeight: 1.5,
      blocks: [{ fontSize: '150%', lineHeight: '120%', textAlign: 'right', spans: [{ text: 'large', fontSize: '2em', lineHeight: 'normal' }, { text: 'tight', lineHeight: 0 }] }],
    }
    const frame = createNativeRendererJsonFrameInput({ dialogue: {
      visible: true,
      mode: 'say',
      text,
      speakerStyle: { lineHeight: 1.1 },
    } })
    expect(frame.view.dialogue).toMatchObject({
      speakerStyle: { lineHeight: '1.1' },
      text: { style: { fontSize: '24px', lineHeight: '1.5' }, blocks: [{
        style: { fontSize: '150%', lineHeight: '120%', textAlign: 'right' },
        spans: [{ text: 'large', style: { fontSize: '2em', lineHeight: 'normal' } }, { text: 'tight', style: { lineHeight: '0' } }],
      }] },
    })
    expect(text.lineHeight).toBe(1.5)
  })

  it('serializes the engine-owned scene transition projection without mutating it', () => {
    const view = {
      layout: { width: 1920, height: 1080 },
      sceneTransition: {
        active: true,
        type: 'wipe',
        fromScene: 'intro',
        toScene: 'chapter-1',
        duration: 320,
        startedAt: 1_000,
        progress: 0.5,
        easedProgress: 0.5,
      },
    }
    const frame = createNativeRendererJsonFrameInput(view)

    expect(frame.view.sceneTransition).toEqual(expect.objectContaining({
      active: true,
      type: 'wipe',
      toScene: 'chapter-1',
      progress: 0.5,
    }))
    expect(view.sceneTransition.progress).toBe(0.5)
  })

  it('merges registered feature surfaces from engine-owned plugin projections', () => {
    const view = {
      layout: {
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        minAspectRatio: 16 / 10,
      },
      ui: {
        visible: true,
        overlays: {
          menu: { visible: true, zIndex: 10 },
        },
      },
      plugins: {
        backlog: {
          visible: true,
          entries: [{ id: 'line-1', text: 'Remember this.' }],
        },
      },
    }
    const frame = createNativeRendererJsonFrameInput(view, {
      featureSurfaces: [{
        pluginId: 'backlog',
        createOverlays: context => ({
          elementId: 'backlog',
          visible: context.projection.visible === true,
          renderMode: 'render-only',
          interactive: true,
          zIndex: 50,
          surface: {
            key: '@quajs/plugin-backlog/surface',
            pageTransition: { key: 'history', durationMs: 200 },
            root: {
              id: 'backlog-root',
              kind: 'Panel',
              visible: true,
              bounds: context.safeArea,
              text: (context.projection.entries as Array<{ text: string }>)[0]?.text,
            },
          },
        }),
      }],
    })

    expect(frame.view.ui).toEqual(expect.objectContaining({
      overlays: [
        expect.objectContaining({ elementId: 'menu', zIndex: 10 }),
        expect.objectContaining({
          elementId: 'backlog',
          renderMode: 'render-only',
          surface: expect.objectContaining({
            key: '@quajs/plugin-backlog/surface',
            pageTransition: { key: 'history', durationMs: 200 },
            root: expect.objectContaining({
              bounds: { x: 96, y: 0, width: 1728, height: 1080 },
              text: 'Remember this.',
            }),
          }),
        }),
      ],
    }))
    expect(view.ui.overlays).toEqual({ menu: { visible: true, zIndex: 10 } })
  })

  it('projects engine-owned animation timelines at a deterministic native frame time', () => {
    const view = {
      background: {
        mode: 'image',
        assetName: 'bg/station.png',
        scale: 1,
      },
      characters: [{
        id: 'mira',
        name: 'Mira',
        visible: true,
        sprite: 'mira/pose.png',
        opacity: 0,
        position: { x: 800, y: 640, scale: 1 },
      }],
      ui: {
        visible: true,
        overlays: {
          settings: {
            visible: true,
            zIndex: 10,
          },
        },
      },
      plugins: {
        audio: {
          buses: {
            master: { gainDb: 0 },
            bgm: { gainDb: -12 },
          },
          bgm: {
            id: 'theme',
            assetKey: 'audio/theme.ogg',
            state: 'playing',
          },
        },
      },
      animations: [{
        id: 'native-mid-frame',
        state: 'running',
        startedAt: 1_000,
        duration: 1_000,
        playbackRate: 1,
        resolvedTracks: [
          {
            target: 'effect:alarm',
            property: 'opacity',
            keyframes: [{ at: 0, value: 0 }, { at: 1_000, value: 0.6, easing: 'linear' }],
          },
          {
            target: 'character:mira',
            property: 'position.x',
            keyframes: [{ at: 0, value: 800 }, { at: 1_000, value: 1_200, easing: 'linear' }],
          },
          {
            target: 'character:mira',
            property: 'opacity',
            keyframes: [{ at: 0, value: 0 }, { at: 1_000, value: 1, easing: 'linear' }],
          },
          {
            target: 'background:main',
            property: 'scale',
            keyframes: [{ at: 0, value: 1 }, { at: 1_000, value: 1.2, easing: 'linear' }],
          },
          {
            target: 'audioBus:bgm',
            property: 'gainDb',
            keyframes: [{ at: 0, value: -12 }, { at: 1_000, value: -6, easing: 'linear' }],
          },
          {
            target: 'ui:settings',
            property: 'zIndex',
            keyframes: [{ at: 0, value: 10 }, { at: 1_000, value: 30, easing: 'linear' }],
          },
        ],
      }],
      effects: [{
        id: 'alarm',
        type: 'flash',
        intensity: 0.8,
        options: {
          color: '#ffffff',
          contentPackageId: 'runtime.effects',
          requiredRuntimePackages: ['base.effects'],
        },
      }],
    }

    const frame = createNativeRendererJsonFrameInput(view, { now: 1_500 })

    expect(frame.view.background).toEqual(expect.objectContaining({ scale: 1.1 }))
    expect(frame.view.effects).toEqual([
      expect.objectContaining({
        id: 'alarm',
        type: 'flash',
        opacity: 0.3,
        color: '#ffffff',
        provenance: {
          contentPackageId: 'runtime.effects',
          requiredRuntimePackages: ['base.effects'],
        },
      }),
    ])
    expect(frame.view.characters).toEqual([
      expect.objectContaining({
        id: 'mira',
        opacity: 0.5,
        position: expect.objectContaining({ x: 1_000, y: 640 }),
      }),
    ])
    expect(frame.view.ui).toEqual(expect.objectContaining({
      overlays: [expect.objectContaining({ elementId: 'settings', zIndex: 20 })],
    }))
    expect((frame.view.audio as any).tracks[0].volume).toBeCloseTo(10 ** (-9 / 20), 12)
    expect(view.background.scale).toBe(1)
    expect(view.characters[0].position.x).toBe(800)
    expect(view.ui.overlays.settings.zIndex).toBe(10)
  })

  it('gives each spatial track its share of the scene room', () => {
    const track = (id: string, spatial?: Record<string, unknown>) => ({ id, assetKey: `${id}.ogg`, state: 'playing', spatial })
    const near = { mode: 'polar', azimuthDeg: 30, distance: 2 }
    const rooms = (audio: Record<string, unknown>) => {
      const frame = createNativeRendererJsonFrameInput({ plugins: { audio: {
        room: { sizeMeters: 26, decayMs: 1900, damping: 0.35, level: 0.6 },
        sfx: [track('flat'), track('near', near), track('half', { ...near, roomSend: 0.5 }), track('dry', { ...near, roomSend: 0 })],
        ...audio,
      } } })
      return (frame.view.audio as any).tracks.map((item: any) => item.spatial?.room)
    }
    const hall = { sizeMeters: 26, decayMs: 1900, damping: 0.35, level: 0.6 }
    expect(rooms({})).toEqual([undefined, hall, { ...hall, level: 0.3 }, undefined])
    expect(rooms({ room: undefined })).toEqual([undefined, undefined, undefined, undefined])
    expect(rooms({ spatialOutputProfile: 'off' })).toEqual([undefined, undefined, undefined, undefined])
  })

  it('gives each live effect its own curves and leaves unknown curves out of the stages', () => {
    const curve = { points: [{ at: 0, value: 0 }, { at: 800, value: 1 }] }
    const signal = { name: 'signal', steps: [{ type: 'dropout', amount: '$weak' }], ranges: { weak: [0, 1] }, params: { amount: 1, weak: 0.2 }, inputDb: 0, levelDb: 3 }
    const phone = { name: 'phone', steps: [{ type: 'lowpass', frequency: 3400 }], ranges: {}, params: { amount: 1 }, inputDb: 0, levelDb: 0 }
    const automate = (propertyPath: string) => ({ target: 'line', propertyPath, curve })
    const frame = createNativeRendererJsonFrameInput({ plugins: { audio: {
      voices: [{
        id: 'line',
        assetKey: 'line.ogg',
        state: 'playing',
        effects: [signal, phone],
        automation: [automate('gainDb'), automate('effects.signal.weak'), automate('spatial.azimuthDeg')],
      }, { id: 'plain', assetKey: 'plain.ogg', state: 'playing', effects: [] }],
    } } })
    const [line, plain] = (frame.view.audio as any).tracks
    expect(line.processing[0].automation.map((item: any) => item.propertyPath)).toEqual(['gainDb'])
    expect(line.effects).toEqual([
      { ...signal, automation: [{ target: 'line', propertyPath: 'weak', curve }] },
      phone,
    ])
    expect(plain).not.toHaveProperty('effects')
  })

  it('passes engine-owned audio plugin projections to native JSON', () => {
    const frame = createNativeRendererJsonFrameInput({
      plugins: {
        audio: {
          requiredRuntimePackages: ['runtime.audio', 'runtime.audio'],
          buses: {
            master: { gainDb: -6 },
            bgm: { gainDb: -6 },
            voice: { gainDb: 0 },
            sfx: { gainDb: -3 },
            ambient: { gainDb: -12 },
          },
          bgm: {
            id: 'bgm-main',
            assetKey: 'audio/bgm/opening.ogg',
            state: 'playing',
            loop: true,
            gainDb: 6,
            durationMs: 2400,
            fadeInMs: 150,
            fadeOutMs: 300,
            crossfadeMs: 450,
            playAt: 1_700_000_000_750,
            delayMs: 750,
            seekMs: 1200,
            offsetMs: 50,
            contentPackageId: 'runtime.audio',
            metadata: {
              requiredRuntimePackages: ['base.audio'],
            },
          },
          bgmOutgoing: [
            {
              id: 'bgm-old',
              assetKey: 'audio/bgm/old.ogg',
              state: 'stopping',
              fadeOutMs: 450,
              crossfadeMs: 450,
              contentPackageId: 'runtime.audio.old',
              metadata: {
                requiredRuntimePackages: ['base.audio.old'],
              },
            },
          ],
          voices: [
            {
              id: 'voice-1',
              assetKey: 'voice/ch01/mira-001.ogg',
              state: 'paused',
            },
          ],
          sfx: [
            {
              id: 'broken-sfx',
              state: 'playing',
            },
          ],
          ambients: [
            {
              id: 'rain',
              assetKey: 'audio/ambient/rain.ogg',
              state: 'stopping',
              loadMode: 'streamed',
              assetType: 'ambient',
            },
          ],
        },
      },
    })

    expect(frame.view.audio).toEqual({
      tracks: [
        {
          id: 'bgm-main',
          processing: [
            { id: 'track:bgm-main', gainDb: 6, eq: [], automation: [] },
            { id: 'bus:bgm', gainDb: -6, eq: [], automation: [] },
            { id: 'bus:master', gainDb: -6, eq: [], automation: [] },
          ],
          kind: 'bgm',
          assetName: 'audio/bgm/opening.ogg',
          assetType: 'audio',
          loadMode: 'buffered',
          playbackState: 'playing',
          looped: true,
          volume: 0.5011872336272722,
          durationMs: 2400,
          fadeInMs: 150,
          fadeOutMs: 300,
          crossfadeMs: 450,
          playAt: 1_700_000_000_750,
          delayMs: 750,
          seekMs: 1200,
          offsetMs: 50,
          provenance: {
            contentPackageId: 'runtime.audio',
            requiredRuntimePackages: ['base.audio', 'runtime.audio'],
          },
        },
        {
          id: 'bgm-old',
          processing: [
            { id: 'track:bgm-old', gainDb: 0, eq: [], automation: [] },
            { id: 'bus:bgm', gainDb: -6, eq: [], automation: [] },
            { id: 'bus:master', gainDb: -6, eq: [], automation: [] },
          ],
          kind: 'bgm',
          assetName: 'audio/bgm/old.ogg',
          assetType: 'audio',
          loadMode: 'buffered',
          playbackState: 'stopping',
          volume: 0.251188643150958,
          fadeOutMs: 450,
          crossfadeMs: 450,
          provenance: {
            contentPackageId: 'runtime.audio.old',
            requiredRuntimePackages: ['base.audio.old', 'runtime.audio'],
          },
        },
        {
          id: 'voice-1',
          processing: [
            { id: 'track:voice-1', gainDb: 0, eq: [], automation: [] },
            { id: 'bus:voice', gainDb: 0, eq: [], automation: [] },
            { id: 'bus:master', gainDb: -6, eq: [], automation: [] },
          ],
          kind: 'voice',
          assetName: 'voice/ch01/mira-001.ogg',
          assetType: 'audio',
          loadMode: 'buffered',
          playbackState: 'paused',
          volume: 0.5011872336272722,
          provenance: {
            requiredRuntimePackages: ['runtime.audio'],
          },
        },
        {
          id: 'rain',
          processing: [
            { id: 'track:rain', gainDb: 0, eq: [], automation: [] },
            { id: 'bus:ambient', gainDb: -12, eq: [], automation: [] },
            { id: 'bus:master', gainDb: -6, eq: [], automation: [] },
          ],
          kind: 'ambient',
          assetName: 'audio/ambient/rain.ogg',
          assetType: 'ambient',
          loadMode: 'streamed',
          playbackState: 'stopping',
          volume: 0.12589254117941673,
          provenance: {
            requiredRuntimePackages: ['runtime.audio'],
          },
        },
      ],
    })
  })

  it('passes engine-owned font plugin projections to native JSON', () => {
    const frame = createNativeRendererJsonFrameInput({
      plugins: {
        fonts: {
          revision: 7,
          requiredRuntimePackages: ['runtime.fonts', 'runtime.fonts'],
          faces: [
            {
              id: 'noto-serif-jp-regular',
              family: 'Noto Serif JP',
              assetName: 'fonts/noto-serif-jp.woff2',
              weight: 500,
              style: 'normal',
              unicodeRange: 'U+3000-9FFF',
              contentPackageId: 'runtime.fonts',
              metadata: {
                requiredRuntimePackages: ['base'],
              },
            },
            {
              family: 'Broken',
            },
          ],
        },
      },
    })

    expect(frame.view.plugins).toEqual({
      fonts: {
        revision: 7,
        requiredRuntimePackages: ['runtime.fonts'],
        faces: [
          {
            id: 'noto-serif-jp-regular',
            family: 'Noto Serif JP',
            assetName: 'fonts/noto-serif-jp.woff2',
            assetType: 'fonts',
            weight: 500,
            style: 'normal',
            unicodeRange: 'U+3000-9FFF',
            provenance: {
              contentPackageId: 'runtime.fonts',
              requiredRuntimePackages: ['base'],
            },
          },
        ],
      },
    })
  })
})

it('projects scene dialogue visibility without mutating the engine dialogue', () => {
  const dialogue = { visible: true, text: 'Keep this checkpoint text', mode: 'narration' }
  const overlay = { visible: true, elementId: 'backlog', scene: { id: 'backlog', presentation: 'overlay', overlay: { hideDialogue: true } } }
  const hidden = createNativeRendererViewProjection({ dialogue, ui: { overlays: { backlog: overlay } } })
  expect(hidden.dialogue).toMatchObject({ visible: false, text: dialogue.text })
  expect(dialogue.visible).toBe(true)
  expect(createNativeRendererViewProjection({ dialogue, ui: { overlays: {} } }).dialogue).toMatchObject({ visible: true })
})

it('preserves feature scene policy when generating a native surface from plugin state', () => {
  const scene = { id: 'backlog', presentation: 'overlay', overlay: { hideDialogue: true, hideHud: true } }
  const view = { dialogue: { visible: true, text: 'Unchanged story' }, plugins: { backlog: { visible: true, ui: { scene } } } }
  const result = createNativeRendererViewProjection(view, { featureSurfaces: [{ pluginId: 'backlog', createOverlays: () => ({ elementId: 'backlog', visible: true, surface: { key: 'test' } }) }] })
  expect(result.dialogue).toMatchObject({ visible: false, text: 'Unchanged story' })
  expect(result.ui).toMatchObject({ hideHudChrome: true })
  expect(view.dialogue.visible).toBe(true)
})

it('resolves nested background percentages in logical parent space and keeps video identity across CG layers', () => {
  const video = { assetName: 'clip.gif', playbackId: 'opening', loop: false, seekMs: 900, metadata: { contentPackageId: 'movie' } }
  const layout = { preset: 'portrait' }
  const main = createNativeRendererJsonFrameInput({ background: { mode: 'video', video } }, { layout }).view.background
  const root = { mode: 'layered', width: '50%', height: '60px', video, layers: [
    { id: 'inset', assetName: 'other.gif', assetType: 'video', width: '25%', height: '50%' },
  ] }
  const layered = createNativeRendererJsonFrameInput({ background: root }, { layout }).view.background
  expect(main).toMatchObject({ video: { slot: 'base', playbackId: 'opening', loop: false } })
  expect(layered).toMatchObject({ width: 540, height: 60, layers: [
    { video: { slot: 'base', playbackId: 'opening', seekMs: 900, provenance: { contentPackageId: 'movie' } } },
    { width: 135, height: 30, video: { slot: 'layer:inset', assetName: 'other.gif' } },
  ] })
})

it('projects view.embedLayers from embedLayers, live2d, and spine plugins with animation sampling and asset-loading isolation', () => {
  const view = {
    characters: [
      {
        id: 'koharu',
        name: 'Koharu',
        visible: true,
        expression: 'smile',
        contentPackageId: 'pkg.char',
        metadata: {
          live2d: {
            model: 'live2d/koharu.model3.json',
            expressionMap: {
              smile: {
                expression: 'f01',
                motion: { group: 'TapBody', index: 0 },
              },
            },
          },
        },
      },
      {
        id: 'hero',
        name: 'Hero',
        visible: true,
        expression: 'happy',
        metadata: {
          embed: {
            src: 'embeds/hero-rt.tex',
            width: 320,
            height: 480,
            props: { rim: '#ffaa00' },
          },
        },
      },
      {
        id: 'spineChar',
        name: 'SpineChar',
        visible: true,
        expression: 'wave',
        metadata: {
          spine: 'spines/boy.skel',
        },
      },
    ],
    plugins: {
      embedLayers: {
        items: [{
          id: 'snow',
          type: 'weather-particles',
          src: 'embeds/snow.wgsl',
          plane: 'overlay',
          opacity: 0.2,
          props: { density: 40 },
        }],
      },
      live2d: {
        requiredRuntimePackages: ['pkg.live2d'],
        instances: {
          mascot: {
            id: 'mascot',
            model: 'live2d/mascot.model3.json',
            plane: 'stage',
            visible: true,
            x: 100,
            y: 200,
            width: 512,
            height: 512,
            flipX: true,
          },
        },
      },
      spine: {
        instances: {
          emblem: {
            id: 'emblem',
            skeleton: 'spines/emblem.json',
            plane: 'safe',
            visible: true,
            tracks: [{ trackIndex: 0, playbackId: 'p1', animation: 'idle', loop: true }],
          },
        },
        characters: {
          spineChar: {
            characterId: 'spineChar',
            skeleton: 'spines/boy.skel',
            tracks: [],
            expressionMap: {
              wave: { skin: 'summer', animation: 'wave_hand', loop: true },
            },
          },
        },
      },
    },
    animations: [{
      id: 'anim-embed',
      state: 'running',
      startedAt: 0,
      duration: 1000,
      playbackRate: 1,
      resolvedTracks: [
        {
          target: 'embedLayer:snow',
          property: 'opacity',
          keyframes: [{ at: 0, value: 0.2 }, { at: 1000, value: 0.8, easing: 'linear' }],
        },
        {
          target: 'live2dInstance:mascot',
          property: 'x',
          keyframes: [{ at: 0, value: 100 }, { at: 1000, value: 300, easing: 'linear' }],
        },
      ],
    }],
  }

  const projected = createNativeRendererJsonFrameInput(view, { now: 500 })
  expect(projected.view.embedLayers).toEqual([
    {
      id: 'snow',
      type: 'weather-particles',
      src: 'embeds/snow.wgsl',
      plane: 'overlay',
      visible: true,
      opacity: 0.5,
      props: { density: 40 },
    },
    {
      id: 'live2d:mascot',
      type: 'live2d',
      src: 'live2d/mascot.model3.json',
      plane: 'stage',
      visible: true,
      x: 200,
      y: 200,
      width: 512,
      height: 512,
      props: {
        instanceId: 'mascot',
        model: 'live2d/mascot.model3.json',
        flipX: true,
      },
      provenance: { requiredRuntimePackages: ['pkg.live2d'] },
    },
    {
      id: 'spine:emblem',
      type: 'spine',
      src: 'spines/emblem.json',
      plane: 'safe',
      visible: true,
      props: {
        instanceId: 'emblem',
        skeleton: 'spines/emblem.json',
        atlas: 'spines/emblem.atlas',
        tracks: [{ trackIndex: 0, playbackId: 'p1', animation: 'idle', loop: true }],
      },
    },
  ])

  const characters = projected.view.characters as Array<Record<string, any>>
  expect(characters[0].embed).toEqual({
    type: 'live2d',
    src: 'live2d/koharu.model3.json',
    props: {
      characterId: 'koharu',
      model: 'live2d/koharu.model3.json',
      expression: 'f01',
      motion: { playbackId: 'char-expr:koharu:smile', group: 'TapBody', index: 0 },
      metadata: view.characters[0].metadata,
    },
    provenance: { contentPackageId: 'pkg.char' },
  })
  expect(characters[1].embed).toEqual({
    src: 'embeds/hero-rt.tex',
    width: 320,
    height: 480,
    props: { rim: '#ffaa00' },
  })
  expect(characters[2].embed).toMatchObject({
    type: 'spine',
    src: 'spines/boy.skel',
    props: {
      characterId: 'spineChar',
      skeleton: 'spines/boy.skel',
      atlas: 'spines/boy.atlas',
      skin: 'summer',
      tracks: [
        expect.objectContaining({
          trackIndex: 1,
          playbackId: 'char-expr:spineChar:wave',
          animation: 'wave_hand',
          loop: true,
        }),
      ],
    },
  })

  const loading = createNativeRendererJsonFrameInput({
    ...view,
    plugins: {
      ...view.plugins,
      'asset-loading': { visible: true },
    },
  }, {
    featureSurfaces: [{
      pluginId: 'asset-loading',
      createOverlays: () => ({
        elementId: 'asset-loading',
        visible: true,
        surface: { key: 'loading', root: { id: 'root', kind: 'Box', visible: true, bounds: { x: 0, y: 0, width: 100, height: 100 } } },
      }),
    }],
  })
  expect(loading.view.embedLayers).toBeUndefined()
})
