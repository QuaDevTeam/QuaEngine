import type { AudioAutomationProjection, AudioLiveEffectState } from '@quajs/plugin-audio/contracts'

export interface EffectWorkletOptions {
  state: AudioLiveEffectState
  channels: number
  seed: number
  join: boolean
}

export type EffectWorkletMessage
  = | { type: 'run' }
    | { type: 'leave' }
    /** The playback is over: stop once the source has been silent for this time. */
    | { type: 'release', tailSeconds: number }

export type EffectWorkletReply
  = | { type: 'ready', tailSeconds: number }
    | { type: 'failed', reason: string }
    | { type: 'left' }
    | { type: 'done' }

/** The audio thread normally answers within milliseconds. A track does not wait for it any longer. */
const READY_TIMEOUT_MS = 2000

/** A value over the time of the audio clock. Two points at one time are a jump. */
type Course = readonly { at: number, value: number }[]

/** `AudioParam.value` is not reliable in every browser while a ramp is scheduled. */
function valueAt(course: Course, now: number): number {
  const next = course.findIndex(point => point.at > now)
  if (next === 0)
    return course[0].value
  if (next < 0)
    return course[course.length - 1].value
  const from = course[next - 1]
  const to = course[next]
  return from.value + (to.value - from.value) * (now - from.at) / (to.at - from.at)
}

function schedule(param: AudioParam, course: Course, now: number): void {
  param.cancelScheduledValues(now)
  param.setValueAtTime(valueAt(course, now), now)
  for (const point of course) {
    if (point.at > now)
      param.linearRampToValueAtTime(point.value, point.at)
  }
}

/** Loads the processor of live effects once per context. Without it, tracks play clean. */
export class AudioEffectLoader {
  private module?: Promise<boolean>
  private warned = false
  private unavailable = false

  constructor(
    private readonly context: AudioContext,
    /** The file is only in `dist`: our build leaves the URL alone, and the build of a game copies the file. */
    private readonly url: string | URL = new URL(/* @vite-ignore */ './audio-effects-worklet.js', import.meta.url),
  ) {}

  get isUnavailable(): boolean {
    return this.unavailable
  }

  load(): Promise<boolean> {
    this.module ??= this.addModule()
    return this.module
  }

  createNode(options: EffectWorkletOptions, values: Record<string, number>): AudioWorkletNode {
    const { channels } = options
    return new AudioWorkletNode(this.context, 'quajs-live-effect', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [channels],
      channelCount: channels,
      channelCountMode: 'explicit',
      parameterData: values,
      processorOptions: options,
    })
  }

  /** Report the first problem only. `permanent` ends live effects for this context. */
  warn(reason: string, permanent: boolean): void {
    this.unavailable ||= permanent
    if (!this.warned)
      console.warn(`[quajs:renderer-web/audio] A live audio effect cannot run, so tracks play without it. ${reason}`)
    this.warned = true
  }

  private async addModule(): Promise<boolean> {
    if (!this.context.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      this.warn('The browser offers AudioWorklet only on HTTPS and localhost.', true)
      return false
    }
    try {
      await this.context.audioWorklet.addModule(String(this.url))
      return true
    }
    catch (error) {
      this.warn(`Loading ${this.url} failed: ${error instanceof Error ? error.message : error}`, true)
      return false
    }
  }
}

interface TrackEffect {
  name: string
  /** What needs a new processor when it changes. */
  structure: string
  state: AudioLiveEffectState
  courses: Map<string, { signature?: string, course: Course }>
  automation: readonly AudioAutomationProjection[]
  node?: AudioWorkletNode
  /** Part of the graph. */
  wired: boolean
  leaving: boolean
  tailSeconds: number
  prepared: Promise<void>
}

/** The live effects of one playback, in the order in which they run. */
export class TrackEffects {
  private effects: TrackEffect[] = []
  private startAt?: number
  private endAt?: number
  private released?: () => void

  constructor(
    private readonly context: AudioContext,
    private readonly loader: AudioEffectLoader,
    private readonly options: { channels: number, seed: number },
    /** Connect `nodes` again. */
    private readonly rewire: () => void,
  ) {}

  get nodes(): AudioNode[] {
    return this.effects.flatMap(effect => effect.wired && effect.node ? [effect.node] : [])
  }

  /** Bring the effects to the state of the track. Values that did not change keep their ramps. */
  sync(states: readonly AudioLiveEffectState[], automation: readonly AudioAutomationProjection[]): void {
    const previous = this.effects
    const kept = states.map((state) => {
      const structure = JSON.stringify([state.steps, state.ranges, state.inputDb, state.levelDb])
      const known = previous.find(effect => effect.name === state.name && effect.structure === structure && !effect.leaving)
      return known ? this.update(known, state, automation) : this.create(state, structure, automation)
    })
    this.effects = kept
    let changed = false
    previous.forEach((effect, index) => {
      if (kept.includes(effect))
        return
      if (effect.wired && this.startAt !== undefined) {
        // It fades out where it is, and `left` then takes it out of the graph.
        kept.splice(index, 0, effect)
        if (!effect.leaving)
          this.post(effect, { type: 'leave' })
        effect.leaving = true
        return
      }
      this.remove(effect)
      changed = true
    })
    if (changed)
      this.rewire()
  }

  /** Resolves when every effect is part of the graph, or is known not to work. */
  async prepared(): Promise<void> {
    let waiting: readonly TrackEffect[]
    do {
      waiting = this.effects
      await Promise.all(waiting.map(effect => effect.prepared))
    } while (waiting !== this.effects)
  }

  /** The source plays from `startAt`, and until `endAt` unless it loops. Noise belongs to that time. */
  play(startAt: number, endAt?: number): void {
    const first = this.startAt === undefined
    this.startAt = startAt
    this.endAt = endAt
    for (const effect of this.effects) {
      if (first) {
        for (const param of effect.courses.keys())
          this.follow(effect, param, startAt)
      }
      this.schedulePlaying(effect)
    }
  }

  stop(at: number): void {
    this.endAt = at
    this.effects.forEach(effect => this.schedulePlaying(effect))
  }

  /** The playback is over. `done` runs when the echoes are gone. */
  release(done: () => void): void {
    this.released = done
    const now = this.context.currentTime
    if (this.endAt === undefined || this.endAt > now)
      this.stop(now)
    const wired = this.effects.filter(effect => effect.wired)
    // Each effect also has to pass on the echoes of those before it.
    const tailSeconds = wired.reduce((sum, effect) => sum + effect.tailSeconds, 0)
    for (const effect of this.effects)
      this.post(effect, { type: 'release', tailSeconds })
    this.effects = wired
    if (!wired.length)
      done()
  }

  /** Current values, for inspection. */
  getStates(): { name: string, params: Record<string, number> }[] {
    const now = this.context.currentTime
    return this.effects.filter(effect => effect.wired && !effect.leaving).map(effect => ({
      name: effect.name,
      params: Object.fromEntries([...effect.courses].map(([param, { course }]) => [param, valueAt(course, now)])),
    }))
  }

  private create(state: AudioLiveEffectState, structure: string, automation: readonly AudioAutomationProjection[]): TrackEffect {
    const now = this.context.currentTime
    const joins = this.startAt !== undefined
    const effect: TrackEffect = {
      name: state.name,
      structure,
      state,
      courses: new Map(),
      automation,
      wired: false,
      leaving: false,
      tailSeconds: 0,
      prepared: Promise.resolve(),
    }
    for (const [param, value] of Object.entries(state.params)) {
      // On a playing track, the effect comes in from the clean sound.
      effect.courses.set(param, { course: [{ at: now, value: joins && param === 'amount' ? 0 : value }] })
      this.follow(effect, param, now)
    }
    effect.prepared = this.prepare(effect, joins)
    return effect
  }

  private update(effect: TrackEffect, state: AudioLiveEffectState, automation: readonly AudioAutomationProjection[]): TrackEffect {
    effect.state = state
    effect.automation = automation
    for (const param of effect.courses.keys())
      this.follow(effect, param, this.context.currentTime)
    return effect
  }

  /** Give a parameter the course that the track asks for, unless it already follows it. */
  private follow(effect: TrackEffect, param: string, from: number): void {
    const { name, state, automation, courses } = effect
    const { course: previous, signature: known } = courses.get(param)!
    const value = state.params[param]
    // Ramps and curves are for a playing track.
    const started = this.startAt !== undefined
    const points = started ? automation.find(item => item.propertyPath === `effects.${name}.${param}`)?.curve.points ?? [] : []
    const signature = JSON.stringify([value, points])
    if (known === signature)
      return
    const current = { at: from, value: valueAt(previous, from) }
    const later = (at: number, value: number) => ({ at: from + at / 1000, value })
    let course: Course = [later(0, value)]
    if (points.length)
      course = [current, later(points[0].at, current.value), ...points.map(point => later(point.at, point.value))]
    else if (started && state.durationMs)
      course = [current, later(state.durationMs, value)]
    courses.set(param, { signature, course })
    const target = effect.node?.parameters.get(paramId(state, param))
    if (target)
      schedule(target, course, this.context.currentTime)
  }

  private async prepare(effect: TrackEffect, join: boolean): Promise<void> {
    if (!await this.loader.load() || this.loader.isUnavailable || !this.has(effect))
      return
    const now = this.context.currentTime
    const params = Object.fromEntries(Object.keys(effect.state.params).map(param => [param, valueAt(effect.courses.get(param)!.course, now)]))
    const node = this.loader.createNode(
      { ...this.options, state: { ...effect.state, params }, join },
      Object.fromEntries(Object.entries(params).map(([param, value]) => [paramId(effect.state, param), value])),
    )
    effect.node = node
    for (const [param, { course }] of effect.courses)
      schedule(node.parameters.get(paramId(effect.state, param))!, course, now)
    this.schedulePlaying(effect)

    const ready = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        this.loader.warn('The audio thread did not answer.', false)
        resolve(false)
      }, READY_TIMEOUT_MS)
      const settle = (value: boolean) => {
        clearTimeout(timeout)
        resolve(value)
      }
      node.port.onmessage = ({ data }: MessageEvent<EffectWorkletReply>) => {
        if (data.type === 'ready') {
          effect.tailSeconds = data.tailSeconds
          settle(true)
        }
        else if (data.type === 'failed') {
          this.loader.warn(`${data.reason} A content security policy needs 'wasm-unsafe-eval' in script-src: set webSecurity.csp.allowWebAssembly in the Vite plugin.`, true)
          settle(false)
        }
        else {
          this.handleEnd(effect, data.type)
        }
      }
      node.onprocessorerror = () => {
        this.loader.warn('Its processor stopped with an error.', false)
        settle(false)
        this.remove(effect)
        this.rewire()
      }
    })
    if (!ready || !this.has(effect)) {
      this.remove(effect)
      return
    }
    effect.wired = true
    this.rewire()
    this.post(effect, { type: 'run' })
  }

  private handleEnd(effect: TrackEffect, type: 'left' | 'done'): void {
    if (!this.has(effect))
      return
    if (this.released) {
      // A disconnected node could not pass on what is still ringing before it.
      if (type === 'done')
        this.effects = this.effects.filter(item => item !== effect)
      if (!this.effects.length)
        this.released()
      return
    }
    this.remove(effect)
    this.rewire()
  }

  private has(effect: TrackEffect): boolean {
    return this.effects.includes(effect)
  }

  private remove(effect: TrackEffect): void {
    this.effects = this.effects.filter(item => item !== effect)
    effect.wired = false
    effect.node?.disconnect()
    this.post(effect, { type: 'release', tailSeconds: 0 })
  }

  private post(effect: TrackEffect, message: EffectWorkletMessage): void {
    effect.node?.port.postMessage(message)
  }

  private schedulePlaying(effect: TrackEffect): void {
    const param = effect.node?.parameters.get('playing')
    if (!param || this.startAt === undefined)
      return
    const { startAt, endAt = Infinity } = this
    const now = this.context.currentTime
    param.cancelScheduledValues(now)
    param.setValueAtTime(startAt <= now && now < endAt ? 1 : 0, now)
    if (startAt > now && startAt < endAt)
      param.setValueAtTime(1, startAt)
    if (endAt > now && endAt !== Infinity)
      param.setValueAtTime(0, endAt)
  }
}

/** The processor numbers the parameters of an effect in their order. */
function paramId(state: AudioLiveEffectState, param: string): string {
  return param === 'amount' ? param : `p${Object.keys(state.ranges).indexOf(param)}`
}
