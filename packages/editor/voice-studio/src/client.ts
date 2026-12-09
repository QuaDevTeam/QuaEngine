import type {
  AutoHealResponse,
  DaemonHealth,
  PackQaabResponse,
  PreviewDspResponse,
  ProjectScanResponse,
  RerollTakeView,
  SeedCandidate,
  TakeRecord,
  VoiceArchetype,
  VoiceCardMeta,
  VoiceSliders,
  VoiceStudioConnectionInfo,
} from './contracts.js'

/** Typed HTTP/WS RPC client communicating with local `quatts-daemon`. */
export class VoiceStudioClient {
  private baseUrl: string
  private token?: string

  constructor(conn?: VoiceStudioConnectionInfo, private readonly relay?: (path: string, body?: string) => Promise<{ status: number, contentType: string, bytes: ArrayBuffer }>) {
    this.baseUrl = (conn?.baseUrl ?? 'http://127.0.0.1:37419').replace(/\/$/, '')
    this.token = conn?.token
  }

  configure(conn: VoiceStudioConnectionInfo): void {
    this.baseUrl = conn.baseUrl.replace(/\/$/, '')
    this.token = conn.token
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.token)
      h.Authorization = `Bearer ${this.token}`
    return h
  }

  private async fetchPath(path: string, init?: RequestInit): Promise<Response> {
    if (this.relay) {
      const result = await this.relay(path, typeof init?.body === 'string' ? init.body : undefined)
      return new Response(result.bytes, { status: result.status, headers: { 'Content-Type': result.contentType } })
    }
    return await fetch(`${this.baseUrl}${path}`, { ...init, headers: this.headers(), redirect: 'error' })
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchPath(path, init)
    if (!res.ok) {
      let detail = res.statusText
      try {
        const err = await res.json() as { error?: string }
        if (err.error)
          detail = err.error
      }
      catch {
        // ignore JSON parse failure
      }
      throw new Error(`QuaTTS daemon (${res.status}): ${detail}`)
    }
    return await res.json() as T
  }

  async health(): Promise<DaemonHealth> {
    return this.request<DaemonHealth>('/v1/health')
  }

  async scanProject(projectRoot: string, scenesPath?: string): Promise<ProjectScanResponse> {
    return this.request<ProjectScanResponse>('/v1/project/scan', {
      method: 'POST',
      body: JSON.stringify({ project_root: projectRoot, scenes_path: scenesPath }),
    })
  }

  async listVoices(projectRoot: string): Promise<{ voices: VoiceCardMeta[], archetypes: VoiceArchetype[], attribution: string }> {
    return this.request(`/v1/voices?project_root=${encodeURIComponent(projectRoot)}`)
  }

  async generateSeeds(projectRoot: string, characterId: string, auditionText: string, seeds?: number[]): Promise<SeedCandidate[]> {
    const res = await this.request<{ candidates: SeedCandidate[] }>('/v1/voices/seed', {
      method: 'POST',
      body: JSON.stringify({
        project_root: projectRoot,
        character_id: characterId,
        audition_text: auditionText,
        seeds,
      }),
    })
    return res.candidates
  }

  async previewDsp(seedAudioPath: string, sliders: VoiceSliders): Promise<PreviewDspResponse> {
    return this.request<PreviewDspResponse>('/v1/voices/preview-dsp', {
      method: 'POST',
      body: JSON.stringify({ seed_audio_path: seedAudioPath, sliders }),
    })
  }

  async bakeVoice(params: {
    projectRoot: string
    characterId: string
    displayName: string
    personaPrompt: string
    preferredLang: string
    archetypeMix: Record<string, number>
    sliders: VoiceSliders
    seed: number
    seedAudioPath: string
    seedTranscript: string
    bakeEmotions: boolean
  }): Promise<VoiceCardMeta> {
    const res = await this.request<{ voice: VoiceCardMeta }>('/v1/voices/bake', {
      method: 'POST',
      body: JSON.stringify({
        project_root: params.projectRoot,
        character_id: params.characterId,
        display_name: params.displayName,
        persona_prompt: params.personaPrompt,
        preferred_lang: params.preferredLang,
        archetype_mix: params.archetypeMix,
        sliders: params.sliders,
        seed: params.seed,
        seed_audio_path: params.seedAudioPath,
        seed_transcript: params.seedTranscript,
        bake_emotions: params.bakeEmotions,
      }),
    })
    return res.voice
  }

  async reroll(params: {
    projectRoot: string
    lineId: string
    chapterId: string
    speaker: string
    characterId?: string
    qvmlRaw: string
    contentHash?: string
    actingMode?: string
    bestOf?: number
    temperature?: number
    seed?: number
  }): Promise<RerollTakeView[]> {
    const res = await this.request<{ takes: RerollTakeView[] }>('/v1/takes/reroll', {
      method: 'POST',
      body: JSON.stringify({
        project_root: params.projectRoot,
        line_id: params.lineId,
        chapter_id: params.chapterId,
        speaker: params.speaker,
        character_id: params.characterId,
        qvml_raw: params.qvmlRaw,
        content_hash: params.contentHash,
        acting_mode: params.actingMode,
        best_of: params.bestOf ?? 1,
        temperature: params.temperature,
        seed: params.seed,
      }),
    })
    return res.takes
  }

  async pinTake(projectRoot: string, takeId: string): Promise<TakeRecord> {
    const res = await this.request<{ pinned: TakeRecord }>(`/v1/takes/${encodeURIComponent(takeId)}/pin`, {
      method: 'POST',
      body: JSON.stringify({ project_root: projectRoot }),
    })
    return res.pinned
  }

  async autoHealChapter(
    projectRoot: string,
    chapterId: string,
    lines: Array<{
      line_id: string
      speaker: string
      character_id?: string
      qvml_raw: string
      acting_mode?: string
      content_hash?: string
    }>,
    minScore = 75,
  ): Promise<AutoHealResponse> {
    return this.request<AutoHealResponse>('/v1/chapter/auto-heal', {
      method: 'POST',
      body: JSON.stringify({
        project_root: projectRoot,
        chapter_id: chapterId,
        min_score: minScore,
        max_rounds: 3,
        lines,
      }),
    })
  }

  async packChapterQaab(projectRoot: string, chapterId: string): Promise<PackQaabResponse> {
    return this.request<PackQaabResponse>('/v1/chapter/pack-qaab', {
      method: 'POST',
      body: JSON.stringify({
        project_root: projectRoot,
        chapter_id: chapterId,
      }),
    })
  }

  /** Fetch decoded WAV audio blob for any `.qaa` or `.wav` path using Bearer auth if set. */
  async fetchAudioBlobUrl(audioPath: string): Promise<string> {
    const res = await this.fetchPath(`/v1/audio?path=${encodeURIComponent(audioPath)}`)
    if (!res.ok)
      throw new Error(`Audio fetch failed (${res.status})`)
    const blob = await res.blob()
    return URL.createObjectURL(blob)
  }
}
