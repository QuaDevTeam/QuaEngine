/**
 * The live processor: the Rust crate `quajs_audio_effects`, compiled to WASM. It compiles
 * synchronously, so use it in a worklet, a worker or Node, and not on the page itself.
 */
import type { AudioLiveEffectState } from './live'
import { AUDIO_LIVE_AMOUNT_PARAM } from './live'
import { packAudioLiveEffect } from './pack'
import { AUDIO_EFFECTS_WASM_BASE64 } from './wasm-binary.generated'

interface ProcessorExports {
  memory: WebAssembly.Memory
  qfx_alloc: (length: number) => number
  qfx_free: (pointer: number, length: number) => void
  qfx_create: (spec: number, length: number, sampleRate: number, channels: number, seed: number, join: number) => number
  qfx_destroy: (chain: number) => void
  qfx_block: (chain: number) => number
  qfx_process: (chain: number, frames: number, active: number) => void
  qfx_set: (chain: number, index: number, value: number, seconds: number) => void
  qfx_leave: (chain: number) => void
  qfx_has_left: (chain: number) => number
  qfx_reset: (chain: number) => void
  qfx_latency: (chain: number) => number
  qfx_tail: (chain: number) => number
}

export interface AudioEffectChainOptions {
  sampleRate: number
  channels: number
  /** Start of the noise and the gaps. */
  seed?: number
  /** Fade the effect in on a sound that already plays. */
  join?: boolean
}

/** One effect on one sound. */
export interface AudioEffectChain {
  /** Delay of the result in frames. */
  readonly latency: number
  /** Frames that can still be heard after the end of the source. */
  readonly tailFrames: number
  /** The fade of `leave` is over. */
  readonly hasLeft: boolean
  /** Treat the samples in place. Pass `active: false` with silence once the source has ended. */
  process: (channels: readonly Float32Array[], active?: boolean) => void
  /** Move a parameter to a value. Changes take at least 20 ms. */
  setParam: (name: string, value: number, seconds?: number) => void
  leave: () => void
  reset: () => void
  dispose: () => void
}

const BLOCK = 128

let processor: ProcessorExports | undefined

function loadProcessor(): ProcessorExports {
  processor ??= new WebAssembly.Instance(new WebAssembly.Module(decodeBase64(AUDIO_EFFECTS_WASM_BASE64))).exports as unknown as ProcessorExports
  return processor
}

export function createAudioEffectChain(state: AudioLiveEffectState, options: AudioEffectChainOptions): AudioEffectChain {
  const wasm = loadProcessor()
  const { sampleRate, channels, seed = 1, join = false } = options
  const params = Object.keys(state.ranges)
  const numbers = Float32Array.from(packAudioLiveEffect(state))
  const pointer = wasm.qfx_alloc(numbers.length)
  new Float32Array(wasm.memory.buffer, pointer, numbers.length).set(numbers)
  let chain = wasm.qfx_create(pointer, numbers.length, sampleRate, channels, seed >>> 0, join ? 1 : 0)
  wasm.qfx_free(pointer, numbers.length)
  if (!chain)
    throw new Error(`The live audio effect "${state.name}" is invalid, or its format is not supported (${sampleRate} Hz, ${channels} channels).`)

  let views: Float32Array[] = []
  // Another chain may grow the memory, which detaches earlier views.
  const readViews = () => {
    if (views[0]?.buffer !== wasm.memory.buffer) {
      const block = wasm.qfx_block(chain)
      views = Array.from({ length: channels }, (_, channel) => new Float32Array(wasm.memory.buffer, block + channel * BLOCK * 4, BLOCK))
    }
    return views
  }

  return {
    latency: wasm.qfx_latency(chain),
    tailFrames: wasm.qfx_tail(chain),
    get hasLeft() {
      return !chain || wasm.qfx_has_left(chain) !== 0
    },
    process(samples, active = true) {
      if (!chain)
        return
      const block = readViews()
      const frames = samples[0]?.length ?? 0
      for (let at = 0; at < frames; at += BLOCK) {
        const count = Math.min(BLOCK, frames - at)
        for (let channel = 0; channel < channels; channel++)
          block[channel].set(count === frames ? samples[channel] : samples[channel].subarray(at, at + count))
        wasm.qfx_process(chain, count, active ? 1 : 0)
        for (let channel = 0; channel < channels; channel++)
          samples[channel].set(count === BLOCK ? block[channel] : block[channel].subarray(0, count), at)
      }
    },
    setParam(name, value, seconds = 0) {
      const index = name === AUDIO_LIVE_AMOUNT_PARAM ? -1 : params.indexOf(name)
      if (chain && (index >= 0 || name === AUDIO_LIVE_AMOUNT_PARAM))
        wasm.qfx_set(chain, index, value, seconds)
    },
    leave() {
      if (chain)
        wasm.qfx_leave(chain)
    },
    reset() {
      if (chain)
        wasm.qfx_reset(chain)
    },
    dispose() {
      if (chain)
        wasm.qfx_destroy(chain)
      chain = 0
      views = []
    },
  }
}

/** Worklets have no `atob`. */
function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const codes = new Uint8Array(128)
  for (let index = 0; index < alphabet.length; index++)
    codes[alphabet.charCodeAt(index)] = index
  const length = text.replace(/=+$/, '').length
  const bytes = new Uint8Array(Math.floor(length * 3 / 4))
  for (let at = 0, bits = 0, held = 0, out = 0; at < length; at++) {
    held = (held << 6 | codes[text.charCodeAt(at)]) & 0xFFFFFF
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[out++] = held >> bits
    }
  }
  return bytes
}
