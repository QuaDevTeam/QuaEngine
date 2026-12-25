import type { EditorDocument } from '@quajs/editor-core'
import { AUDIO_EFFECT_PRESETS } from '@quajs/audio-effects'
import { describe, expect, it } from 'vitest'
import { buildEffectRuleEdit, createEffectsConfigText, formatEffectYaml, recordingPath } from '../src/index.js'

function assign(text: string, recording: string, effect: string): string {
  const edit = buildEffectRuleEdit('/game', { path: 'audio.effects.yaml', text, revision: '1' } as EditorDocument, recording, effect)
  expect(text.slice(edit.start, edit.end)).toBe(edit.expectedText)
  return text.slice(0, edit.start) + edit.newText + text.slice(edit.end)
}

describe('audio.effects.yaml rules', () => {
  it('puts a new rule before broader patterns and keeps comments', () => {
    const text = 'source: raw # keep\nfiles:\n  # calls\n  "voice/*.wav": phone\neffects: {}\n'
    expect(assign(text, 'voice/one.wav', 'tape')).toBe('source: raw # keep\nfiles:\n  voice/one.wav: tape\n  # calls\n  "voice/*.wav": phone\neffects: {}\n')
  })

  it('changes the rule of the same recording in place', () => {
    const text = 'files:\r\n    a.wav: phone\r\n    \'b c.wav\': radio\r\noutput: out\r\n'
    expect(assign(text, 'b c.wav', 'tape')).toBe('files:\r\n    a.wav: phone\r\n    b c.wav: tape\r\noutput: out\r\n')
    expect(assign(text, 'd.wav', 'tape')).toContain('files:\r\n    d.wav: tape\r\n    a.wav: phone\r\n')
  })

  it('starts the list in a new or incomplete configuration', () => {
    expect(assign(createEffectsConfigText('sound/raw', 'assets/audio'), 'one.wav', 'phone')).toBe('# Render with: quack audio process\nsource: sound/raw\noutput: assets/audio\nfiles:\n  one.wav: phone\n')
    expect(assign('source: raw', 'one.wav', 'phone')).toBe('source: raw\nfiles:\n  one.wav: phone\n')
  })

  it('quotes values that YAML would read differently and refuses what it cannot edit safely', () => {
    expect(assign('files:\n', '01: take.wav', 'on')).toContain('  "01: take.wav": "on"')
    expect(() => assign('files: { a.wav: phone }\n', 'b.wav', 'tape')).toThrow('单行写法')
    expect(() => assign('files:\n', 'take [1].wav', 'tape')).toThrow('通配符')
  })

  it('knows which recordings a rule can select', () => {
    expect(recordingPath('./sound/raw/', 'sound/raw/ja/a.wav')).toBe('ja/a.wav')
    expect(recordingPath('sound/raw', 'sound/raws/a.wav')).toBeUndefined()
    expect(recordingPath('.', 'a.wav')).toBe('a.wav')
  })

  it('prints a built-in effect for the author to change', () => {
    const yaml = formatEffectYaml('behind-door', AUDIO_EFFECT_PRESETS['behind-door'])
    expect(yaml).toContain('  behind-door:\n    levelDb: -5\n    steps:\n      - { type: lowpass, frequency: 1100 }\n')
  })
})
