import type { EditorDocument, EditorProject, EditorSourceEdit } from '@quajs/editor-core'
import type { AudioRoomPresetId, AudioRoomProjection, ResolvedAudioSpatialState } from '@quajs/plugin-audio/contracts'
import type { SpatialNodes } from '@quajs/renderer-web/audio'
import type { VoiceStudioRoom } from '../contracts.js'
import { AUDIO_ROOM_PRESETS, resolveAudioListener, resolveAudioSpatial } from '@quajs/plugin-audio/contracts'
import { createRoomImpulse, createSpatialNodes, updateSpatialNodes } from '@quajs/renderer-web/audio'

export type SpatialMonitorMode = 'hrtf' | 'equalpower' | 'dry'
export type SpatialPanningModel = 'hrtf' | 'equalpower'
export type SpatialDistanceModel = 'linear' | 'inverse' | 'exponential'

export interface SpatialDraftConfig {
  enabled: boolean
  presetId: string
  mode: 'polar' | 'character'
  characterId: string
  panningModel: SpatialPanningModel
  distanceModel: SpatialDistanceModel
  azimuthDeg: number
  elevationDeg: number
  distance: number
  refDistance: number
  maxDistance: number
  rolloffFactor: number
  bakedBinaural: boolean
  trackId: string
  /** Room of the scene. It belongs to `@SetAudioRoom`, not to the track. */
  room?: AudioRoomProjection
}

export interface SpatialPresetItem {
  id: string
  label: string
  hint: string
  patch: Partial<SpatialDraftConfig>
}

export interface SpatialTargetSupportItem {
  id: 'web' | 'native' | 'godot' | 'unity' | 'cocos' | 'cocos-minigame'
  label: string
  status: 'realtime' | 'baked' | 'fallback'
  summary: string
  activeInProject?: boolean
}

export const SPATIAL_PRESET_ITEMS: readonly SpatialPresetItem[] = [
  {
    id: 'whisper-left',
    label: '左耳低语',
    hint: '近场贴耳（-85°, 0.30m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: -85, elevationDeg: 0, distance: 0.3, refDistance: 0.5, rolloffFactor: 1.2 },
  },
  {
    id: 'whisper-right',
    label: '右耳低语',
    hint: '近场贴耳（+85°, 0.30m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: 85, elevationDeg: 0, distance: 0.3, refDistance: 0.5, rolloffFactor: 1.2 },
  },
  {
    id: 'stage-left',
    label: '舞台左侧',
    hint: '立绘左位（-32°, 1.50m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: -32, elevationDeg: 0, distance: 1.5, refDistance: 1, rolloffFactor: 1 },
  },
  {
    id: 'stage-center',
    label: '舞台正中',
    hint: '正前方居中（0°, 1.50m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: 0, elevationDeg: 0, distance: 1.5, refDistance: 1, rolloffFactor: 1 },
  },
  {
    id: 'stage-right',
    label: '舞台右侧',
    hint: '立绘右位（+32°, 1.50m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: 32, elevationDeg: 0, distance: 1.5, refDistance: 1, rolloffFactor: 1 },
  },
  {
    id: 'behind',
    label: '身后呼唤',
    hint: '听者后方（180°, 1.20m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: 180, elevationDeg: 0, distance: 1.2, refDistance: 1, rolloffFactor: 1 },
  },
  {
    id: 'overhead',
    label: '头顶广播',
    hint: '高仰角空间（0°, +65°, 2.00m）',
    patch: { mode: 'polar', panningModel: 'hrtf', azimuthDeg: 0, elevationDeg: 65, distance: 2.0, refDistance: 1, rolloffFactor: 1 },
  },
  {
    id: 'follow-speaker',
    label: '跟随说话人',
    hint: '按立绘舞台坐标自动定位',
    patch: { mode: 'character', panningModel: 'hrtf', azimuthDeg: 0, elevationDeg: 0, distance: 1.5, refDistance: 1, rolloffFactor: 1 },
  },
] as const

const ROOM_LABELS: Record<AudioRoomPresetId, string> = {
  'small-room': '小房间',
  'studio': '录音室',
  'corridor': '走廊',
  'hall': '大厅',
  'tunnel': '隧道',
  'outdoors': '室外',
}

export interface SpatialRoomItem {
  name: string
  label: string
  /** Missing when the numbers are only known while the game runs. */
  acoustics?: AudioRoomProjection
}

/** Built-in rooms, then the rooms of the game. One with a built-in name replaces it. */
export function spatialRoomItems(rooms: readonly VoiceStudioRoom[] = []): SpatialRoomItem[] {
  const items = new Map<string, SpatialRoomItem>(Object.entries(AUDIO_ROOM_PRESETS).map(([name, acoustics]) =>
    [name, { name, label: ROOM_LABELS[name as AudioRoomPresetId], acoustics }]))
  for (const { name, acoustics } of rooms)
    items.set(name, { name, label: `${name}（本游戏）`, acoustics })
  return [...items.values()]
}

/** An empty name leaves the room. */
export function formatRoomDecoratorSnippet(name: string): string {
  return name ? `@SetAudioRoom('${name.replace(/[\\']/g, '\\$&')}')` : '@SetAudioRoom()'
}

export function defaultSpatialDraftConfig(): SpatialDraftConfig {
  return {
    enabled: true,
    presetId: 'whisper-left',
    mode: 'polar',
    characterId: '',
    panningModel: 'hrtf',
    distanceModel: 'inverse',
    azimuthDeg: -85,
    elevationDeg: 0,
    distance: 0.3,
    refDistance: 0.5,
    maxDistance: 10,
    rolloffFactor: 1.2,
    bakedBinaural: false,
    trackId: 'voice:main',
  }
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value))
    return min
  return Math.max(min, Math.min(max, value))
}

export function normalizeAzimuthDeg(deg: number): number {
  if (!Number.isFinite(deg))
    return 0
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180
  if (Object.is(wrapped, -0) || (wrapped === -180 && deg > 0))
    wrapped = wrapped === -180 ? 180 : 0
  return Math.round(wrapped * 10) / 10
}

/**
 * Right-handed Web Audio coordinates:
 * azimuth 0° -> front (-z), +90° -> right (+x), -90° -> left (-x), +90° elevation -> up (+y).
 */
export function spatialPolarToCartesian(
  azimuthDeg: number,
  elevationDeg: number,
  distance: number,
): { x: number, y: number, z: number } {
  const az = (azimuthDeg * Math.PI) / 180
  const el = (clampNumber(elevationDeg, -90, 90) * Math.PI) / 180
  const d = Math.max(0.05, Number.isFinite(distance) ? distance : 1)
  const cosEl = Math.cos(el)
  return {
    x: d * cosEl * Math.sin(az),
    y: d * Math.sin(el),
    z: -d * cosEl * Math.cos(az),
  }
}

/**
 * Top-down radar coordinates:
 * normX in [-1, 1] (left to right), normY in [-1, 1] (top/front = -1, bottom/back = +1).
 */
export function radarPointToPolar(
  normX: number,
  normY: number,
  maxRadiusMeters = 5,
): { azimuthDeg: number, distance: number } {
  const r = Math.min(1, Math.hypot(normX, normY))
  const azimuthRad = Math.atan2(normX, -normY)
  const azimuthDeg = normalizeAzimuthDeg((azimuthRad * 180) / Math.PI)
  const distance = Math.round(clampNumber(0.2 + r * (maxRadiusMeters - 0.2), 0.2, maxRadiusMeters) * 100) / 100
  return { azimuthDeg, distance }
}

export function polarToRadarPoint(
  azimuthDeg: number,
  distance: number,
  maxRadiusMeters = 5,
): { x: number, y: number } {
  const az = (azimuthDeg * Math.PI) / 180
  const normR = clampNumber((distance - 0.2) / Math.max(0.1, maxRadiusMeters - 0.2), 0, 1)
  return {
    x: Math.sin(az) * normR,
    y: -Math.cos(az) * normR,
  }
}

function roundTrim(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function formatSpatialOptionsObject(config: SpatialDraftConfig): string {
  const entries: string[] = []
  entries.push(`enabled: ${config.enabled ? 'true' : 'false'}`)
  entries.push(`mode: '${config.mode}'`)
  entries.push(`panningModel: '${config.panningModel}'`)
  if (config.mode === 'character' && config.characterId.trim()) {
    entries.push(`characterId: '${config.characterId.trim().replace(/'/g, '\\\'')}'`)
  }
  else {
    entries.push(`azimuthDeg: ${roundTrim(config.azimuthDeg, 1)}`)
    entries.push(`elevationDeg: ${roundTrim(config.elevationDeg, 1)}`)
  }
  entries.push(`distance: ${roundTrim(config.distance, 2)}`)
  if (config.distanceModel !== 'inverse')
    entries.push(`distanceModel: '${config.distanceModel}'`)
  if (roundTrim(config.refDistance, 2) !== 1)
    entries.push(`refDistance: ${roundTrim(config.refDistance, 2)}`)
  if (roundTrim(config.rolloffFactor, 2) !== 1)
    entries.push(`rolloffFactor: ${roundTrim(config.rolloffFactor, 2)}`)
  if (config.bakedBinaural)
    entries.push('bakedBinaural: true')
  return `{ ${entries.join(', ')} }`
}

export function formatSpatialDecoratorSnippet(config: SpatialDraftConfig, trackIdOverride?: string): string {
  const trackId = (trackIdOverride || config.trackId || 'voice:main').trim().replace(/'/g, '\\\'')
  return `@SetAudioSpatial('${trackId}', ${formatSpatialOptionsObject(config)})`
}

export function buildInsertSpatialDecoratorEdit(
  root: string,
  document: EditorDocument,
  lineNumber: number,
  decoratorLine: string,
): EditorSourceEdit {
  const name = /^@(\w+)/.exec(decoratorLine)![1]
  const text = document.text
  const lines = text.split('\n')
  const clampedIdx = Math.max(0, Math.min(lines.length - 1, lineNumber - 1))

  // Compute UTF-16 offset of each line start
  let lineStartOffset = 0
  for (let i = 0; i < clampedIdx; i++)
    lineStartOffset += lines[i]!.length + 1

  const targetLine = lines[clampedIdx] ?? ''
  const indentMatch = targetLine.match(/^[\t ]*/)
  const indent = indentMatch ? indentMatch[0] : ''

  // Replace the same decorator when the statement already has one.
  for (let index = clampedIdx - 1, end = lineStartOffset - 1; index >= 0; index--) {
    const line = lines[index]!
    const decorator = /^[\t ]*@(\w+)/.exec(line)
    if (!decorator)
      break
    const start = end - line.length
    if (decorator[1] === name) {
      return {
        root,
        path: document.path,
        revision: document.revision,
        start,
        end,
        expectedText: line,
        newText: `${/^[\t ]*/.exec(line)![0]}${decoratorLine}`,
      }
    }
    end = start - 1
  }

  return {
    root,
    path: document.path,
    revision: document.revision,
    start: lineStartOffset,
    end: lineStartOffset,
    expectedText: '',
    newText: `${indent}${decoratorLine}\n`,
  }
}

export function getSpatialTargetCompatibility(
  project: EditorProject | undefined,
  bakedBinaural: boolean,
): SpatialTargetSupportItem[] {
  const webActive = Boolean(project?.targets?.web?.enabled)
  const nativeActive = Boolean(project?.targets?.native?.enabled)
  return [
    {
      id: 'web',
      label: 'Web / Electron',
      status: bakedBinaural ? 'baked' : 'realtime',
      summary: bakedBinaural ? '直通已烘焙双耳立体声' : 'Web Audio PannerNode (HRTF)',
      activeInProject: webActive,
    },
    {
      id: 'native',
      label: 'Native (Rust)',
      status: bakedBinaural ? 'baked' : 'realtime',
      summary: bakedBinaural ? '直通已烘焙双耳立体声' : '内置 quajs_audio_hrtf DSP',
      activeInProject: nativeActive,
    },
    {
      id: 'godot',
      label: 'Godot 4',
      status: bakedBinaural ? 'baked' : 'realtime',
      summary: bakedBinaural ? '直通已烘焙双耳立体声' : 'GDExtension QuaAudioHrtf',
    },
    {
      id: 'unity',
      label: 'Unity 6.3',
      status: bakedBinaural ? 'baked' : 'realtime',
      summary: bakedBinaural ? '直通已烘焙双耳立体声' : 'C-ABI HRTF / Unity Spatializer',
    },
    {
      id: 'cocos',
      label: 'Cocos Web / macOS',
      status: bakedBinaural ? 'baked' : 'realtime',
      summary: bakedBinaural ? '直通已烘焙双耳立体声' : 'WebAudio / AVAudioEngine DSP',
    },
    {
      id: 'cocos-minigame',
      label: 'Cocos 小游戏',
      status: bakedBinaural ? 'baked' : 'fallback',
      summary: bakedBinaural ? '已离线烘焙，小游戏可无损播放' : '无实时 HRTF，降级立体声或点下方烘焙',
    },
  ]
}

export function encodeStereoWavPcm16(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): Uint8Array {
  const frames = Math.min(left.length, right.length)
  const dataBytes = frames * 4 // 2 channels * 2 bytes/sample
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  const writeStr = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 2, true) // stereo
  view.setUint32(24, Math.round(sampleRate), true)
  view.setUint32(28, Math.round(sampleRate) * 4, true)
  view.setUint16(32, 4, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeStr(36, 'data')
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i] ?? 0))
    const r = Math.max(-1, Math.min(1, right[i] ?? 0))
    view.setInt16(offset, Math.round(l * 32767), true)
    view.setInt16(offset + 2, Math.round(r * 32767), true)
    offset += 4
  }

  return new Uint8Array(buffer)
}

function getAudioContextCtor(): typeof AudioContext | undefined {
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return g.AudioContext ?? g.webkitAudioContext
}

function getOfflineAudioContextCtor(): typeof OfflineAudioContext | undefined {
  const g = globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext
    webkitOfflineAudioContext?: typeof OfflineAudioContext
  }
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext
}

interface SpatialGraph extends SpatialNodes {
  input: GainNode
  panner: PannerNode
  convolver: ConvolverNode
  room?: string
}

/** The same chain as the Web renderer: tone and air before the panner, and the room beside it. */
function createSpatialGraph(ctx: BaseAudioContext, output: AudioNode): SpatialGraph {
  const nodes = createSpatialNodes(ctx)
  const input = ctx.createGain()
  const panner = ctx.createPanner()
  const convolver = ctx.createConvolver()
  convolver.normalize = false
  let last: AudioNode = input
  for (const node of [...nodes.tone, panner, output]) {
    last.connect(node)
    last = node
  }
  input.connect(nodes.roomSend)
  nodes.roomSend.connect(convolver)
  convolver.connect(output)
  return { ...nodes, input, panner, convolver }
}

export function resolveDraftSpatial(config: SpatialDraftConfig, panningModel: SpatialPanningModel): ResolvedAudioSpatialState {
  const { distanceModel, azimuthDeg, elevationDeg, distance, refDistance, maxDistance, rolloffFactor } = config
  return resolveAudioSpatial(
    { enabled: true, mode: 'polar', panningModel, distanceModel, azimuthDeg, elevationDeg, distance, refDistance, maxDistance, rolloffFactor },
    { room: config.room },
  )!
}

function updateSpatialGraph(
  ctx: BaseAudioContext,
  graph: SpatialGraph,
  config: SpatialDraftConfig,
  panningModel: SpatialPanningModel,
  immediate: boolean,
): void {
  const now = ctx.currentTime
  const { panner } = graph
  const spatial = resolveDraftSpatial(config, panningModel)
  panner.panningModel = spatial.panningModel === 'hrtf' ? 'HRTF' : 'equalpower'
  panner.distanceModel = spatial.distanceModel
  panner.refDistance = spatial.refDistance
  panner.maxDistance = spatial.maxDistance
  panner.rolloffFactor = spatial.rolloffFactor
  for (const [param, value] of [[panner.positionX, spatial.x], [panner.positionY, spatial.y], [panner.positionZ, spatial.z]] as const) {
    if (immediate)
      param.setValueAtTime(value, now)
    else
      param.setTargetAtTime(value, now, 0.015)
  }
  updateSpatialNodes(graph, spatial, resolveAudioListener(), now)
  const room = spatial.room && [spatial.room.sizeMeters, spatial.room.decayMs, spatial.room.damping].join(':')
  if (room !== graph.room) {
    graph.room = room
    graph.convolver.buffer = spatial.room ? createRoomImpulse(ctx, spatial.room) : null
  }
}

function buildVoiceBandTestBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate || 48000
  const durationSec = 1.6
  const length = Math.round(sampleRate * durationSec)
  const buffer = ctx.createBuffer(1, length, sampleRate)
  const data = buffer.getChannelData(0)

  // Three warm voice-formant pulses + subtle airy high-frequency texture so ITD, ILD, and pinna cues are distinct.
  let lcg = 0x12345678
  const nextNoise = (): number => {
    lcg = (Math.imul(lcg, 1664525) + 1013904223) >>> 0
    return (lcg / 0xFFFFFFFF) * 2 - 1
  }
  const pulseStarts = [0.05, 0.52, 0.98]
  const pulseLen = 0.28
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate
    let env = 0
    for (const start of pulseStarts) {
      const dt = t - start
      if (dt >= 0 && dt <= pulseLen) {
        const attack = Math.min(1, dt / 0.025)
        const release = Math.min(1, (pulseLen - dt) / 0.09)
        env = Math.max(env, attack * release)
      }
    }
    const f0 = 215 + 14 * Math.sin(2 * Math.PI * 3.5 * t)
    const harmonics
      = 0.45 * Math.sin(2 * Math.PI * f0 * t)
        + 0.28 * Math.sin(2 * Math.PI * f0 * 2 * t)
        + 0.16 * Math.sin(2 * Math.PI * f0 * 3 * t)
        + 0.10 * Math.sin(2 * Math.PI * 1450 * t)
        + 0.07 * Math.sin(2 * Math.PI * 2900 * t)
        + 0.09 * nextNoise()
    data[i] = harmonics * env * 0.55
  }
  return buffer
}

export async function bakeBinauralWav(
  sourceBytes: ArrayBuffer,
  config: SpatialDraftConfig,
): Promise<{ wavBytes: Uint8Array, sampleRate: number, durationSec: number }> {
  const OfflineCtx = getOfflineAudioContextCtor()
  const LiveCtx = getAudioContextCtor()
  if (!OfflineCtx || !LiveCtx)
    throw new Error('当前环境不支持 WebAudio OfflineAudioContext 离线烘焙。')

  const decoderCtx = new LiveCtx()
  let decoded: AudioBuffer
  try {
    decoded = await decoderCtx.decodeAudioData(sourceBytes.slice(0))
  }
  finally {
    await decoderCtx.close().catch(() => {})
  }

  // Let the echo of the room ring out.
  const tailFrames = Math.round(decoded.sampleRate * (0.04 + (resolveDraftSpatial(config, 'hrtf').room?.decayMs ?? 0) / 1000))
  const totalFrames = decoded.length + tailFrames
  const offline = new OfflineCtx(2, totalFrames, decoded.sampleRate)
  const source = offline.createBufferSource()
  source.buffer = decoded

  const graph = createSpatialGraph(offline, offline.destination)
  updateSpatialGraph(offline, graph, config, 'hrtf', true)
  source.connect(graph.input)
  source.start(0)

  const rendered = await offline.startRendering()
  const left = rendered.getChannelData(0)
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left
  const wavBytes = encodeStereoWavPcm16(left, right, rendered.sampleRate)
  return {
    wavBytes,
    sampleRate: rendered.sampleRate,
    durationSec: rendered.duration,
  }
}

export class SpatialPreviewEngine {
  private ctx?: AudioContext
  private graph?: SpatialGraph
  private wetGain?: GainNode
  private dryGain?: GainNode
  private activeSource?: AudioBufferSourceNode
  private activeToken = 0
  private readonly bufferCache = new Map<string, AudioBuffer>()
  private testBuffer?: AudioBuffer
  private playing = false

  constructor(private readonly onEnded?: () => void) {}

  get isPlaying(): boolean {
    return this.playing
  }

  private ensureGraph(): AudioContext {
    if (this.ctx && this.ctx.state !== 'closed')
      return this.ctx
    const Ctor = getAudioContextCtor()
    if (!Ctor)
      throw new Error('当前环境不支持 WebAudio 实时空间试听。')
    const ctx = new Ctor()
    const wetGain = ctx.createGain()
    const dryGain = ctx.createGain()
    const masterGain = ctx.createGain()
    masterGain.gain.value = 0.92

    // Listener faces -Z, up +Y
    const listener = ctx.listener
    if ('forwardX' in listener && listener.forwardX) {
      listener.positionX.value = 0
      listener.positionY.value = 0
      listener.positionZ.value = 0
      listener.forwardX.value = 0
      listener.forwardY.value = 0
      listener.forwardZ.value = -1
      listener.upX.value = 0
      listener.upY.value = 1
      listener.upZ.value = 0
    }

    wetGain.connect(masterGain)
    dryGain.connect(masterGain)
    masterGain.connect(ctx.destination)

    this.ctx = ctx
    this.graph = createSpatialGraph(ctx, wetGain)
    this.wetGain = wetGain
    this.dryGain = dryGain
    return ctx
  }

  updateSpatial(config: SpatialDraftConfig, monitorMode: SpatialMonitorMode): void {
    if (!this.ctx || !this.graph || !this.wetGain || !this.dryGain)
      return
    const now = this.ctx.currentTime
    const useDry = monitorMode === 'dry' || !config.enabled || config.bakedBinaural
    const effectivePanning: SpatialPanningModel = monitorMode === 'equalpower'
      ? 'equalpower'
      : config.panningModel
    updateSpatialGraph(this.ctx, this.graph, config, effectivePanning, false)
    this.wetGain.gain.setTargetAtTime(useDry ? 0 : 1, now, 0.012)
    this.dryGain.gain.setTargetAtTime(useDry ? 1 : 0, now, 0.012)
  }

  private async startBuffer(
    buffer: AudioBuffer,
    config: SpatialDraftConfig,
    monitorMode: SpatialMonitorMode,
    loop: boolean,
  ): Promise<void> {
    const ctx = this.ensureGraph()
    if (ctx.state === 'suspended')
      await ctx.resume()

    this.stopSourceOnly()
    const token = ++this.activeToken
    const now = ctx.currentTime
    const useDry = monitorMode === 'dry' || !config.enabled || config.bakedBinaural
    const effectivePanning: SpatialPanningModel = monitorMode === 'equalpower'
      ? 'equalpower'
      : config.panningModel
    if (this.graph)
      updateSpatialGraph(ctx, this.graph, config, effectivePanning, true)
    if (this.wetGain)
      this.wetGain.gain.setValueAtTime(useDry ? 0 : 1, now)
    if (this.dryGain)
      this.dryGain.gain.setValueAtTime(useDry ? 1 : 0, now)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    if (this.graph)
      source.connect(this.graph.input)
    if (this.dryGain)
      source.connect(this.dryGain)

    source.onended = () => {
      if (token === this.activeToken) {
        this.activeSource = undefined
        this.playing = false
        this.onEnded?.()
      }
    }

    this.activeSource = source
    this.playing = true
    source.start(0)
  }

  async playUrl(
    url: string,
    config: SpatialDraftConfig,
    monitorMode: SpatialMonitorMode,
    loop = false,
  ): Promise<void> {
    const ctx = this.ensureGraph()
    let buffer = this.bufferCache.get(url)
    if (!buffer) {
      const response = await fetch(url)
      if (!response.ok)
        throw new Error(`加载音频失败（HTTP ${response.status}）`)
      const raw = await response.arrayBuffer()
      buffer = await ctx.decodeAudioData(raw)
      if (this.bufferCache.size >= 16) {
        const firstKey = this.bufferCache.keys().next().value
        if (firstKey)
          this.bufferCache.delete(firstKey)
      }
      this.bufferCache.set(url, buffer)
    }
    await this.startBuffer(buffer, config, monitorMode, loop)
  }

  async playBytes(
    bytes: Uint8Array,
    config: SpatialDraftConfig,
    monitorMode: SpatialMonitorMode,
    loop = false,
  ): Promise<void> {
    const ctx = this.ensureGraph()
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const buffer = await ctx.decodeAudioData(copy)
    await this.startBuffer(buffer, config, monitorMode, loop)
  }

  async playTestPulse(
    config: SpatialDraftConfig,
    monitorMode: SpatialMonitorMode,
    loop = true,
  ): Promise<void> {
    const ctx = this.ensureGraph()
    if (!this.testBuffer || this.testBuffer.sampleRate !== ctx.sampleRate)
      this.testBuffer = buildVoiceBandTestBuffer(ctx)
    await this.startBuffer(this.testBuffer, config, monitorMode, loop)
  }

  private stopSourceOnly(): void {
    this.activeToken++
    if (this.activeSource) {
      try {
        this.activeSource.onended = null
        this.activeSource.stop()
      }
      catch {
        // Ignore already-stopped AudioBufferSourceNode
      }
      try {
        this.activeSource.disconnect()
      }
      catch {
        // Ignore disconnect errors
      }
      this.activeSource = undefined
    }
    this.playing = false
  }

  stop(): void {
    this.stopSourceOnly()
  }

  dispose(): void {
    this.stopSourceOnly()
    this.bufferCache.clear()
    this.testBuffer = undefined
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = undefined
      this.graph = undefined
      this.wetGain = undefined
      this.dryGain = undefined
    }
  }
}
