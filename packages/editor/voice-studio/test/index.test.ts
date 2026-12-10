import { describe, expect, it } from 'vitest'
import { defaultVoiceSliders, FISH_AUDIO_ATTRIBUTION, VOICE_STUDIO_ID, voiceStudioEditorPlugin } from '../src/index.js'

describe('@quajs/editor-voice-studio', () => {
  it('exports valid EditorPlugin v1 descriptor with .qvoice source acceptance and Fish Audio attribution', () => {
    expect(voiceStudioEditorPlugin.id).toBe(VOICE_STUDIO_ID)
    expect(voiceStudioEditorPlugin.apiVersion).toBe(1)
    expect(voiceStudioEditorPlugin.panels).toHaveLength(1)
    expect(voiceStudioEditorPlugin.panels[0]?.acceptsSource?.({} as never, { path: 'assets/voices/rin.qvoice', line: 1, column: 1 })).toBe(true)
    expect(voiceStudioEditorPlugin.panels[0]?.acceptsSource?.({} as never, { path: 'src/game/scenes/ch01.qs', line: 10, column: 1 })).toBe(false)
    expect(voiceStudioEditorPlugin.panels[0]?.acceptsSource?.({} as never, { path: 'src/main.ts', line: 1, column: 1 })).toBe(false)
    expect(FISH_AUDIO_ATTRIBUTION).toBe('Built with Fish Audio')
    expect(defaultVoiceSliders().cadence).toBe(1.0)
  })
})
