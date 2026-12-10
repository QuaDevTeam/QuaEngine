import { describe, expect, it } from 'vitest'
import {
  buildInsertSpatialDecoratorEdit,
  defaultSpatialDraftConfig,
  encodeStereoWavPcm16,
  formatSpatialDecoratorSnippet,
  getSpatialTargetCompatibility,
  polarToRadarPoint,
  radarPointToPolar,
  SPATIAL_PRESET_ITEMS,
  spatialPolarToCartesian,
} from '../src/index.js'

describe('@quajs/editor-voice-studio spatial / HRTF workbench', () => {
  it('maps radar top-down points to polar azimuth/distance and round-trips cleanly', () => {
    // Top center (front 0°) at half radius
    const front = radarPointToPolar(0, -0.5, 5)
    expect(front.azimuthDeg).toBeCloseTo(0, 1)
    expect(front.distance).toBeCloseTo(2.6, 2)

    // Left ear (-90°) near center
    const left = radarPointToPolar(-0.2, 0, 5)
    expect(left.azimuthDeg).toBeCloseTo(-90, 1)
    const pt = polarToRadarPoint(left.azimuthDeg, left.distance, 5)
    expect(pt.x).toBeCloseTo(-0.2, 2)
    expect(pt.y).toBeCloseTo(0, 2)

    // Right (+90°) -> +x in Web Audio coordinates
    const cartRight = spatialPolarToCartesian(90, 0, 2)
    expect(cartRight.x).toBeCloseTo(2, 5)
    expect(cartRight.y).toBeCloseTo(0, 5)
    expect(cartRight.z).toBeCloseTo(0, 5)

    // Front (0°) -> -z in Web Audio coordinates
    const cartFront = spatialPolarToCartesian(0, 0, 1.5)
    expect(cartFront.x).toBeCloseTo(0, 5)
    expect(cartFront.z).toBeCloseTo(-1.5, 5)
  })

  it('formats QuaScript @SetAudioSpatial decorator for polar and character-follow modes', () => {
    const cfg = defaultSpatialDraftConfig()
    const polarSnippet = formatSpatialDecoratorSnippet(cfg)
    expect(polarSnippet).toContain('@SetAudioSpatial(\'voice:main\'')
    expect(polarSnippet).toContain('mode: \'polar\'')
    expect(polarSnippet).toContain('panningModel: \'hrtf\'')
    expect(polarSnippet).toContain('azimuthDeg: -85')
    expect(polarSnippet).toContain('distance: 0.3')

    const followSnippet = formatSpatialDecoratorSnippet({
      ...cfg,
      mode: 'character',
      characterId: 'rin',
      bakedBinaural: true,
    }, 'voice:rin')
    expect(followSnippet).toContain('@SetAudioSpatial(\'voice:rin\'')
    expect(followSnippet).toContain('mode: \'character\'')
    expect(followSnippet).toContain('characterId: \'rin\'')
    expect(followSnippet).toContain('bakedBinaural: true')
  })

  it('inserts or replaces @SetAudioSpatial above a target script line as an undoable edit', () => {
    const doc = {
      path: 'src/game/scenes/ch01.qs',
      revision: 'rev-1',
      text: '  @PlayVoice("v01.wav")\n  rin: "靠过来一点…"\n',
    }
    const insertEdit = buildInsertSpatialDecoratorEdit(
      '/proj',
      doc,
      2,
      '@SetAudioSpatial(\'voice:rin\', { enabled: true, mode: \'polar\', panningModel: \'hrtf\', azimuthDeg: -85, elevationDeg: 0, distance: 0.3 })',
    )
    expect(insertEdit.expectedText).toBe('')
    expect(insertEdit.newText.startsWith('  @SetAudioSpatial(')).toBe(true)
    expect(insertEdit.newText.endsWith('\n')).toBe(true)

    const updatedText = doc.text.slice(0, insertEdit.start) + insertEdit.newText + doc.text.slice(insertEdit.end)
    expect(updatedText.split('\n')[1]).toContain('@SetAudioSpatial(\'voice:rin\'')

    // Applying again on the line below replaces the existing @SetAudioSpatial line in place
    const replaceEdit = buildInsertSpatialDecoratorEdit(
      '/proj',
      { ...doc, text: updatedText, revision: 'rev-2' },
      3,
      '@SetAudioSpatial(\'voice:rin\', { enabled: true, mode: \'polar\', panningModel: \'hrtf\', azimuthDeg: 85, elevationDeg: 0, distance: 0.3 })',
    )
    expect(replaceEdit.expectedText).toContain('azimuthDeg: -85')
    expect(replaceEdit.newText).toContain('azimuthDeg: 85')
  })

  it('reports target compatibility across all 5 target families + Cocos MiniGame baking switch', () => {
    const realtime = getSpatialTargetCompatibility(undefined, false)
    expect(realtime.find(t => t.id === 'web')?.status).toBe('realtime')
    expect(realtime.find(t => t.id === 'native')?.status).toBe('realtime')
    expect(realtime.find(t => t.id === 'godot')?.status).toBe('realtime')
    expect(realtime.find(t => t.id === 'unity')?.status).toBe('realtime')
    expect(realtime.find(t => t.id === 'cocos')?.status).toBe('realtime')
    expect(realtime.find(t => t.id === 'cocos-minigame')?.status).toBe('fallback')

    const baked = getSpatialTargetCompatibility(undefined, true)
    expect(baked.every(t => t.status === 'baked')).toBe(true)
    expect(SPATIAL_PRESET_ITEMS.length).toBeGreaterThanOrEqual(8)
  })

  it('encodes valid RIFF PCM16 stereo WAV bytes for offline binaural baking', () => {
    const left = new Float32Array([0, 0.5, -0.5, 1])
    const right = new Float32Array([0, -0.25, 0.25, -1])
    const wav = encodeStereoWavPcm16(left, right, 48000)
    expect(wav.byteLength).toBe(44 + 4 * 4)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE')
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getUint16(22, true)).toBe(2) // stereo
    expect(view.getUint32(24, true)).toBe(48000)
    expect(view.getInt16(44 + 12, true)).toBe(32767) // left[3] = 1.0
    expect(view.getInt16(44 + 14, true)).toBe(-32767) // right[3] = -1.0
  })
})
