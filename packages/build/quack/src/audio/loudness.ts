/** ITU-R BS.1770 K-weighting at 48 kHz: the shelf of the head, then a highpass. */
const K_WEIGHTING = [
  { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
  { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
] as const

const BLOCK = 19_200
const HOP = 4_800

/**
 * Gated loudness of interleaved 48 kHz samples in LUFS. A clip shorter than one
 * 400 ms block counts as a single block, so that short exclamations have a level too.
 */
export function measureLoudness(samples: Float32Array, channels: number): number {
  const frames = Math.floor(samples.length / channels)
  if (!frames)
    return Number.NEGATIVE_INFINITY
  // Running sum of the weighted energy of all channels.
  const energy = new Float64Array(frames + 1)
  for (let channel = 0; channel < channels; channel++) {
    const state = K_WEIGHTING.map(() => [0, 0])
    let sum = 0
    for (let frame = 0; frame < frames; frame++) {
      let value = samples[frame * channels + channel]
      K_WEIGHTING.forEach(({ b, a }, stage) => {
        const memory = state[stage]
        const output = b[0] * value + memory[0]
        memory[0] = b[1] * value - a[0] * output + memory[1]
        memory[1] = b[2] * value - a[1] * output
        value = output
      })
      sum += value * value
      energy[frame + 1] += sum
    }
  }
  const length = Math.min(BLOCK, frames)
  let blocks: number[] = []
  for (let start = 0; start + length <= frames; start += HOP)
    blocks.push((energy[start + length] - energy[start]) / length)
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power)
  const mean = () => blocks.reduce((total, power) => total + power, 0) / blocks.length
  blocks = blocks.filter(power => lufs(power) > -70)
  if (!blocks.length)
    return Number.NEGATIVE_INFINITY
  const gate = lufs(mean()) - 10
  blocks = blocks.filter(power => lufs(power) > gate)
  return lufs(mean())
}
