import type { AudioSpatialProjection } from '../src/contracts'
import { QuaEngine } from '@quajs/engine'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUDIO_ROOM_PRESETS,
  AUDIO_SPATIAL_PRESETS,
  audioDistanceGain,
  AudioPlugin,
  normalizeAudioRoom,
  renderAudioRoomImpulse,
  resolveAudioRoom,
  resolveAudioSpatial,
} from '../src'

const engines: QuaEngine[] = []

async function createAudio(options?: ConstructorParameters<typeof AudioPlugin>[0]) {
  const engine = new QuaEngine({
    assets: {
      adapter: {
        name: 'audio-room-test-memory',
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
  return audio
}

describe('audio room', () => {
  afterEach(async () => {
    await Promise.all(engines.splice(0).map(engine => engine.destroy()))
    QuaEngine.resetInstance()
  })

  /** The same table is in `packages/native/crates/quajs_audio_hrtf/src/room.rs`. */
  it('matches the energies of the native room', () => {
    const response = renderAudioRoomImpulse({ sizeMeters: 5, decayMs: 400, damping: 0.5, level: 1 }, 48000)
    const energy = (channel: Float32Array, from: number, to: number) =>
      10 * Math.log10(channel.subarray(from * 48, to * 48).reduce((sum, value) => sum + value ** 2, 1e-20))
    for (const [from, to, left, right] of [
      [0, 10, -10.83, -10.83],
      [10, 14, -20.15, -15.70],
      [14, 40, -13.20, -14.14],
      [40, 80, -10.82, -10.78],
      [80, 160, -19.85, -20.17],
      [160, 320, -34.09, -34.26],
    ] as const) {
      expect(energy(response[0], from, to)).toBeCloseTo(left, 1)
      expect(energy(response[1], from, to)).toBeCloseTo(right, 1)
    }
  })

  it('normalizes presets and partial rooms and rejects values outside the limits', () => {
    expect(normalizeAudioRoom('hall')).toEqual(AUDIO_ROOM_PRESETS.hall)
    expect(normalizeAudioRoom({ sizeMeters: 8 })).toEqual({ sizeMeters: 8, decayMs: 400, damping: 0.5, level: 0.16 })
    expect(() => normalizeAudioRoom('toString' as never)).toThrow('Unknown audio room "toString"')
    expect(() => normalizeAudioRoom({ level: 1.5 })).toThrow('room.level')
    expect(() => normalizeAudioRoom({ decayMs: Number.NaN })).toThrow('room.decayMs')
  })

  it('scales the room by the send of the track', () => {
    const room = AUDIO_ROOM_PRESETS.hall
    expect(resolveAudioRoom(room, 0.5)?.level).toBeCloseTo(room.level / 2)
    expect(resolveAudioRoom(room, 0)).toBeUndefined()
    const spatial: AudioSpatialProjection = { mode: 'polar', azimuthDeg: 30, distance: 2 }
    expect(resolveAudioSpatial(spatial, { room })?.room).toEqual(room)
    expect(resolveAudioSpatial({ ...spatial, roomSend: 0 }, { room })).not.toHaveProperty('room')
    expect(resolveAudioSpatial(spatial, { room, outputProfile: 'off' })).not.toHaveProperty('room')
    expect(resolveAudioSpatial(spatial)).not.toHaveProperty('room')
  })

  it('computes the distance gain of each Web Audio model from the listener', () => {
    const at = (spatial: AudioSpatialProjection) => resolveAudioSpatial({ mode: 'polar', distance: 5, ...spatial })!
    expect(audioDistanceGain(at({}))).toBeCloseTo(0.2)
    expect(audioDistanceGain(at({ distanceModel: 'exponential', rolloffFactor: 2 }))).toBeCloseTo(0.04)
    expect(audioDistanceGain(at({ distanceModel: 'linear', maxDistance: 9 }))).toBeCloseTo(0.5)
    expect(audioDistanceGain(at({ distance: 0.2 }))).toBe(1)
  })

  it('keeps the room in the projection until the scene leaves it', async () => {
    const audio = await createAudio()
    const { revision } = audio.getProjection()
    await audio.setRoom('corridor')
    expect(audio.getProjection().room).toEqual(AUDIO_ROOM_PRESETS.corridor)
    expect(audio.getProjection().revision).toBe(revision + 1)
    await audio.playSFX('bell.wav')
    expect(audio.getProjection().room).toEqual(AUDIO_ROOM_PRESETS.corridor)
    await audio.setRoom(undefined)
    expect(audio.getProjection().room).toBeUndefined()
  })

  it('enters rooms that the game names, also in place of a preset', async () => {
    const audio = await createAudio({ rooms: { attic: { sizeMeters: 6, damping: 0.8 }, hall: { sizeMeters: 40 } } })
    await audio.setRoom('attic')
    expect(audio.getProjection().room).toEqual({ sizeMeters: 6, decayMs: 400, damping: 0.8, level: 0.16 })
    await audio.setRoom('hall')
    expect(audio.getProjection().room?.sizeMeters).toBe(40)
    await audio.setRoom('studio')
    expect(audio.getProjection().room).toEqual(AUDIO_ROOM_PRESETS.studio)
    await expect(async () => audio.setRoom('cellar')).rejects.toThrow('Unknown audio room "cellar". Available: small-room')
  })

  it('places tracks by the game default, below the chapter and the call', async () => {
    const audio = await createAudio({ defaultSpatial: { voice: AUDIO_SPATIAL_PRESETS['follow-speaker'] } })
    const spatial = () => audio.getProjection().voices.at(-1)?.spatial
    await audio.playVoice('one.wav', { characterId: 'mara' })
    expect(spatial()).toMatchObject({ enabled: true, mode: 'character' })
    await audio.playVoice('two.wav', { spatial: { enabled: false } })
    expect(spatial()?.enabled).toBe(false)
    await audio.playSFX('bell.wav')
    expect(audio.getProjection().sfx[0].spatial).toBeUndefined()
    await audio.configureChapter('one', { defaults: { voice: { spatial: AUDIO_SPATIAL_PRESETS.behind } } })
    await audio.playVoice('three.wav')
    expect(spatial()).toMatchObject({ mode: 'polar', azimuthDeg: 180 })
  })
})
