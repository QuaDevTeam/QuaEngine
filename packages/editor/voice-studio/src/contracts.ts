export const VOICE_STUDIO_ID = 'qua.voice-studio'
export const FISH_AUDIO_ATTRIBUTION = 'Built with Fish Audio'

export interface VoiceSliders {
  gender: number
  formant_age: number
  pitch_semitones: number
  brightness_db: number
  breathiness: number
  roughness: number
  cadence: number
  dramatic_tension: number
}

export function defaultVoiceSliders(): VoiceSliders {
  return {
    gender: 0,
    formant_age: 0,
    pitch_semitones: 0,
    brightness_db: 0,
    breathiness: 0.1,
    roughness: 0,
    cadence: 1.0,
    dramatic_tension: 0,
  }
}

export interface VoiceArchetype {
  id: string
  label_zh: string
  label_en: string
  category: 'female' | 'male'
  persona_hint: string
  sliders: VoiceSliders
}

export interface AnchorMeta {
  slot: string
  file: string
  transcript: string
  lang: string
  sample_rate: number
  duration_sec: number
  campp_cosine?: number | null
}

export interface VoiceCardMeta {
  schema: string
  character_id: string
  display_name: string
  persona_prompt: string
  preferred_lang: string
  archetype_mix: Record<string, number>
  sliders: VoiceSliders
  seed: number
  base_model: string
  anchors: Record<string, AnchorMeta>
  attribution: string
  license: string
  created_at: string
}

export interface TakeRecord {
  take_id: string
  line_id: string
  chapter_id: string
  speaker: string
  take_index: number
  content_hash: string
  seed: number
  temperature: number
  acting_mode: string
  audio_path: string
  sample_rate: number
  duration_sec: number
  qc_score: number
  campp_cosine?: number | null
  asr_cer?: number | null
  lufs?: number | null
  true_peak_dbtp?: number | null
  qc_status: 'green' | 'yellow' | 'red'
  qc_flags: string[]
  pinned: boolean
  created_at: string
}

export interface AcousticMetrics {
  duration_sec: number
  rms_db: number
  lufs: number
  true_peak_dbtp: number
  nf15_db: number
  bw99_khz: number
  clip_ratio: number
  hf_shriek_ratio: number
  waveform_peaks: number[]
}

export interface QcReport {
  score: number
  status: 'green' | 'yellow' | 'red'
  flags: string[]
  campp_cosine?: number | null
  speaker_backend: string
  asr_cer?: number | null
  acoustics: AcousticMetrics
}

export interface RerollTakeView {
  take: TakeRecord
  qc: QcReport
  rtf: number
  prefix_cache_hit: boolean
}

export interface DirectorLineItem {
  line_id: string
  source_file: string
  line_number: number
  branch_key?: string | null
  branch_index?: number | null
  existing_play_voice?: string | null
  published_take?: (Pick<TakeRecord, 'speaker' | 'chapter_id' | 'take_id' | 'content_hash'> & { asset: string }) | null
  chapter_id: string
  scene_id: string
  speaker: string
  is_narration: boolean
  expression_state?: string | null
  voice_act: Record<string, unknown>
  lang: string
  qvml_raw: string
  subtitle_clean: string
  subtitle_ruby_html: string
  events: string[]
  has_emotion_flip: boolean
  content_hash: string
  takes: TakeRecord[]
  pinned_take?: TakeRecord | null
}

export interface HardwareReport {
  os: string
  arch: string
  device_name: string
  total_memory_gb: number
  gpu_vram_gb?: number | null
  mlx_native_compiled: boolean
  cuda_compiled: boolean
  status_badge: string
  attribution: string
}

export interface DaemonHealth {
  ok: boolean
  service: string
  version: string
  model: string
  modelLoaded: boolean
  activeMemoryGb: number
  peakMemoryGb: number
  hardware: HardwareReport
  attribution: string
  license: string
}

export interface ProjectScanResponse {
  projectRoot: string
  scenesPath: string
  numFiles: number
  totalLines: number
  bySpeaker: Record<string, number>
  byLang: Record<string, number>
  lines: DirectorLineItem[]
  attribution: string
}

export interface SeedCandidate {
  seed: number
  audioPath: string
  durationSec: number
  rtf: number
  waveformPeaks: number[]
}

export interface PreviewDspResponse {
  dspLatencyMs: number
  sampleRate: number
  durationSec: number
  waveformPeaks: number[]
  wavBase64: string
}

export interface AutoHealResponse {
  chapterId: string
  healedCount: number
  healedLineIds: string[]
  remainingAlerts: Array<{ lineId: string, bestScore: number, bestTakeId: string }>
}

export interface PackQaabResponse {
  chapterId: string
  bankPath: string
  stubsDir: string
  tracks: number
  rawPcmBytes: number
  bankBytes: number
  compressionRatio: number
  attribution: string
}

/** A room from the `rooms` option of the game's AudioPlugin. */
export interface VoiceStudioRoom {
  name: string
  /** Missing when the source does not spell out plain numbers. */
  acoustics?: { sizeMeters?: number, decayMs?: number, damping?: number, level?: number }
}

/** A live effect from the `effects` option of the game's AudioPlugin. */
export interface VoiceStudioLiveEffect {
  name: string
  params: string[]
}

/** Project index, available as `project.plugins['qua.voice-studio'].data`. */
export interface VoiceStudioProjectData {
  rooms: VoiceStudioRoom[]
  effects: VoiceStudioLiveEffect[]
}

export interface VoiceStudioConnectionInfo {
  baseUrl: string
  token?: string
}
