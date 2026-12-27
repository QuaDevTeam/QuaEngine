import { spawn } from 'node:child_process'
import { extname } from 'node:path'
import { decodeSourceAudioToWavBytes, decodeWavBytesToFloat32Pcm } from '@quajs/quaaudio/quack'

/** Every effect runs at this rate, whatever the raw file has. */
export const AUDIO_EFFECT_SAMPLE_RATE = 48_000

/** High-precision linear-phase `libswresample` arguments when FFmpeg performs rate conversion. */
export const FFMPEG_RESAMPLE_ARGS = [
  '-resampler',
  'swr',
  '-filter_size',
  '64',
  '-phase_shift',
  '10',
  '-cutoff',
  '0.96',
] as const

export interface Sound {
  /** Interleaved samples at {@link AUDIO_EFFECT_SAMPLE_RATE}. */
  samples: Float32Array
  channels: number
}

/** ffmpeg arguments that describe headerless samples of a sound. */
export function pcmFormat(channels: number): string[] {
  return ['-f', 'f32le', '-ar', String(AUDIO_EFFECT_SAMPLE_RATE), '-ac', String(channels)]
}

export async function decodeSound(bytes: Uint8Array, source: string, ffmpegBinary: string): Promise<Sound> {
  const wav = await decodeSourceAudioToWavBytes(bytes, extname(source), ffmpegBinary)
  const cleanroom = await decodeWavBytesToFloat32Pcm(wav, { targetSampleRate: AUDIO_EFFECT_SAMPLE_RATE })
  if (cleanroom) {
    return {
      samples: cleanroom.samples,
      channels: cleanroom.channels,
    }
  }
  const channels = wavChannels(wav, source)
  return {
    samples: toSamples(
      await runFfmpeg(
        ffmpegBinary,
        ['-i', 'pipe:0', '-vn', ...FFMPEG_RESAMPLE_ARGS, ...pcmFormat(channels), 'pipe:1'],
        wav,
        source,
      ),
    ),
    channels,
  }
}

export function runFfmpeg(binary: string, args: string[], input: Uint8Array, label: string): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(binary, ['-hide_banner', '-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    const output: Buffer[] = []
    let errors = ''
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      errors += chunk.toString('utf8')
    })
    child.once('error', (error: NodeJS.ErrnoException) =>
      reject(error.code === 'ENOENT' ? new Error(`Audio effects need ffmpeg, but "${binary}" was not found.`) : error))
    child.once('close', code =>
      code === 0 ? resolvePromise(Buffer.concat(output)) : reject(new Error(`ffmpeg failed on ${label}: ${errors.trim()}`)))
    // ffmpeg closes the pipe early when it rejects a filter; its exit code reports that.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export function splitChannels({ samples, channels }: Sound): Float32Array[] {
  return Array.from({ length: channels }, (_, channel) =>
    Float32Array.from({ length: Math.floor(samples.length / channels) }, (_, frame) => samples[frame * channels + channel]))
}

export function joinChannels(parts: readonly Float32Array[]): Sound {
  const samples = new Float32Array(parts.length * parts[0].length)
  parts.forEach((part, channel) => part.forEach((sample, frame) => {
    samples[frame * parts.length + channel] = sample
  }))
  return { samples, channels: parts.length }
}

export function toSamples(bytes: Buffer): Float32Array {
  const aligned = new Uint8Array(bytes.byteLength - bytes.byteLength % 4)
  aligned.set(bytes.subarray(0, aligned.byteLength))
  return new Float32Array(aligned.buffer)
}

export function toBytes(samples: Float32Array): Uint8Array {
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
}

/** Recorders often write other chunks before `fmt `. */
function wavChannels(wav: Uint8Array, source: string): number {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  for (let at = 12; at + 12 <= wav.byteLength;) {
    if (view.getUint32(at) === 0x666D7420)
      return view.getUint16(at + 10, true)
    const size = view.getUint32(at + 4, true)
    at += 8 + size + size % 2
  }
  throw new Error(`${source} is not a readable sound file.`)
}
