export interface EditorAudioEffect {
  name: string
  /** Shipped with Quack rather than defined in `audio.effects.yaml`. */
  builtIn: boolean
  /** Step types in order. */
  steps: string[]
}
/** Effects and rules as Quack reads them from the saved `audio.effects.yaml`. */
export interface EditorAudioEffects {
  effects: EditorAudioEffect[]
  /** Absent while the project has no configuration. */
  config?: { source: string, output: string, format?: string, files: Record<string, string> }
}
export interface EditorAudioEffectsResult {
  /** Paths inside the output folder. */
  written: string[]
  unchanged: string[]
  /** Earlier results that no rule produces any more. */
  stale: string[]
}
