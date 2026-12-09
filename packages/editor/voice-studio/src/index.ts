import type { EditorPlugin } from '@quajs/editor-core'
import { VOICE_STUDIO_ID } from './contracts.js'

export { VoiceStudioClient } from './client.js'
export { defaultVoiceSliders, FISH_AUDIO_ATTRIBUTION, VOICE_STUDIO_ID } from './contracts.js'
export type * from './contracts.js'

export const voiceStudioEditorPlugin: EditorPlugin = {
  id: VOICE_STUDIO_ID,
  apiVersion: 1,
  panels: [
    {
      id: 'voice-studio',
      title: '配音导演台 (Voice Studio)',
      acceptsSource: (_project, source) => source.path.endsWith('.qs'),
      mount: async (host, context) => {
        const { VoiceStudioPanel } = await import('./editor/controller.js')
        return new VoiceStudioPanel(host, context)
      },
    },
  ],
}
