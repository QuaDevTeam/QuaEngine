/**
 * Runs one live effect on one track, on the audio thread. The build bundles this file with
 * the shared processor into `dist/audio-effects-worklet.js`, which a context loads as a module.
 */
import type { AudioEffectChain } from '@quajs/audio-effects/processor'
import type { EffectWorkletMessage, EffectWorkletOptions, EffectWorkletReply } from '../audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'

/** The worklet scope is not part of the DOM library. */
interface WorkletProcessor {
  readonly port: MessagePort
}
declare const AudioWorkletProcessor: { new(): WorkletProcessor }
declare const sampleRate: number
declare function registerProcessor(name: string, processor: unknown): void

const PARAMS = ['amount', 'p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']
const LIMIT = 1_000_000

class LiveEffectProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ['playing', ...PARAMS].map(name => ({ name, defaultValue: 0, minValue: -LIMIT, maxValue: LIMIT, automationRate: 'k-rate' }))
  }

  private readonly params: { name: string, target: string, value?: number }[]
  private chain?: AudioEffectChain
  /** An effect that joins a playing track stays clean until it is part of the graph. */
  private running: boolean
  /** Frames to play after the end of the source; set once the playback is over. */
  private tail?: number
  private quiet = 0
  private lastReply?: EffectWorkletReply['type']

  constructor(options: { processorOptions: EffectWorkletOptions }) {
    super()
    const { state, channels, seed, join } = options.processorOptions
    this.running = !join
    this.params = ['amount', ...Object.keys(state.ranges)].map((target, index) => ({ name: PARAMS[index], target }))
    this.port.onmessage = ({ data }: MessageEvent<EffectWorkletMessage>) => {
      if (data.type === 'run')
        this.running = true
      else if (data.type === 'leave')
        this.chain?.leave()
      else
        this.tail = data.tailSeconds * sampleRate
    }
    try {
      this.chain = createAudioEffectChain(state, { sampleRate, channels, seed, join })
      this.reply({ type: 'ready', tailSeconds: this.chain.tailFrames / sampleRate })
    }
    catch (error) {
      // The security policy of the page can forbid WebAssembly. The track then stays clean.
      this.reply({ type: 'failed', reason: error instanceof Error ? error.message : String(error) })
    }
  }

  process([input]: Float32Array[][], [output]: Float32Array[][], values: Record<string, Float32Array>): boolean {
    for (let channel = 0; channel < output.length && input.length; channel++)
      output[channel].set(input[channel] ?? input[0])
    const { chain } = this
    if (chain && this.running) {
      for (const param of this.params) {
        const value = values[param.name][0]
        if (value !== param.value) {
          param.value = value
          chain.setParam(param.target, value)
        }
      }
      const playing = values.playing[0] > 0.5
      this.quiet = playing ? 0 : this.quiet + output[0].length
      chain.process(output, playing)
      if (chain.hasLeft)
        this.reply({ type: 'left' })
    }
    if (this.tail === undefined || (chain && this.running && this.quiet <= this.tail))
      return true
    chain?.dispose()
    this.chain = undefined
    this.reply({ type: 'done' })
    return false
  }

  private reply(message: EffectWorkletReply): void {
    if (message.type !== this.lastReply)
      this.port.postMessage(message)
    this.lastReply = message.type
  }
}

registerProcessor('quajs-live-effect', LiveEffectProcessor)
