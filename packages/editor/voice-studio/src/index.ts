import type { EditorPlugin } from '@quajs/editor-core'
import { VOICE_STUDIO_ID } from './contracts.js'

export { VoiceStudioClient } from './client.js'
export { defaultVoiceSliders, FISH_AUDIO_ATTRIBUTION, VOICE_STUDIO_ID } from './contracts.js'
export type * from './contracts.js'
export { buildEffectRuleEdit, createEffectsConfigText, formatEffectYaml, recordingPath } from './editor/effects-config.js'
export {
  bakeBinauralWav,
  buildInsertSpatialDecoratorEdit,
  defaultSpatialDraftConfig,
  encodeStereoWavPcm16,
  formatRoomDecoratorSnippet,
  formatSpatialDecoratorSnippet,
  formatSpatialOptionsObject,
  getSpatialTargetCompatibility,
  polarToRadarPoint,
  radarPointToPolar,
  SPATIAL_PRESET_ITEMS,
  spatialPolarToCartesian,
  SpatialPreviewEngine,
  spatialRoomItems,
} from './editor/spatial-engine.js'
export type {
  SpatialDistanceModel,
  SpatialDraftConfig,
  SpatialMonitorMode,
  SpatialPanningModel,
  SpatialPresetItem,
  SpatialTargetSupportItem,
} from './editor/spatial-engine.js'

export const voiceStudioEditorPlugin: EditorPlugin = {
  id: VOICE_STUDIO_ID,
  apiVersion: 1,
  panels: [
    {
      id: 'voice-studio',
      title: '配音导演台',
      acceptsSource: (_project, source) =>
        source.path.endsWith('.qvoice') || source.path.endsWith('.qvoice.json'),
      mount: async (host, context) => {
        const { VoiceStudioPanel } = await import('./editor/controller.js')
        return new VoiceStudioPanel(host, context)
      },
    },
  ],
}
