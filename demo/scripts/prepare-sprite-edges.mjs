/** Offline white matte correction for the reviewed 768 × 1536 cutouts only. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = fileURLToPath(new URL('../', import.meta.url))
const raw = { width: 768, height: 1536, channels: 4 }
const { width, height } = raw

function luma(rgb, i = 0) {
  return (rgb[i] + 2 * rgb[i + 1] + rgb[i + 2]) / 4
}

// Only consider soft pixels within three pixels of low coverage. The matte is
// read-only, including faint flyaways and soft pixels inside the eyes.
function edgeBand(data) {
  const band = []
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]
    if (!alpha || alpha >= 250)
      continue
    const x = (i / 4) % width
    const y = Math.floor(i / 4 / width)
    let lowest = alpha
    for (let row = Math.max(0, y - 3); row <= Math.min(y + 3, height - 1) && lowest; row++) {
      for (let col = Math.max(0, x - 3); col <= Math.min(x + 3, width - 1); col++)
        lowest = Math.min(lowest, data[(row * width + col) * 4 + 3])
    }
    if (lowest < 180)
      band.push({ i, x, y, strength: Math.min(1, (180 - lowest) / 72) })
  }
  return band
}

// Prefer nearby, well-covered linework. Widen the search only on thin strands
// where the immediate neighborhood has no nearly opaque foreground sample.
function foreground(data, x, y) {
  for (const radius of [2, 5, 12, 24]) {
    const rgb = [0, 0, 0]
    let total = 0
    let peak = 0
    for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
      for (let col = Math.max(0, x - radius); col <= Math.min(width - 1, x + radius); col++) {
        const k = (row * width + col) * 4
        const alpha = data[k + 3]
        const distance2 = (row - y) ** 2 + (col - x) ** 2
        if (alpha < 150 || !distance2)
          continue
        peak = Math.max(alpha, peak)
        const ink = 1 - luma(data, k) / 255
        const weight = (alpha / 255) ** 20 * (0.045 + ink ** 2) / (1 + distance2) ** 1.4
        total += weight
        for (let c = 0; c < 3; c++)
          rgb[c] += data[k + c] * weight
      }
    }
    if (total && (peak >= 243 || radius === 24))
      return rgb.map(v => v / total)
  }
}

function correct(data, band) {
  const out = Buffer.from(data)
  for (const { i, x, y, strength } of band) {
    const ref = foreground(data, x, y)
    if (!ref)
      continue
    const alpha = data[i + 3]
    const a = alpha / 255
    // Invert C = aF + (1-a)white. Favor the local estimate when division
    // by a would amplify noise or the white input is already clipped.
    const brightness = luma(data, i)
    const excess = Math.max(0, brightness - ((1 - a) * 255 + a * luma(ref)))
    const t = Math.max(0, (alpha - 228) / 22)
    const opaque = t * t * (3 - 2 * t)
    const trust = opaque + (1 - opaque) * (0.10 + 0.9 * a ** 3) / (1 + (excess / 31) ** 2)
    // Keep faint strands from reading as thick dark strokes on pale backgrounds.
    const highlight = 0.22 * (1 - a) * Math.max(0, brightness - 224) / 31
    for (let c = 0; c < 3; c++) {
      const src = data[i + c]
      const inverted = Math.max(0, 255 + (src - 255) / a)
      const prior = ref[c] + (255 - ref[c]) * highlight
      const clean = Math.min(src, prior * (1 - trust) + inverted * trust)
      out[i + c] = Math.round(src + strength * (clean - src))
    }
  }
  return out
}

// A shared signature across expressions checks every alpha byte and the
// complete boundary RGB, without pinning unrelated interior face edits.
function signature(data, band) {
  const alpha = Buffer.alloc(width * height)
  for (let i = 0; i < alpha.length; i++)
    alpha[i] = data[i * 4 + 3]
  const hash = createHash('sha256').update(alpha)
  for (const { i } of band)
    hash.update(data.subarray(i, i + 3))
  return hash.digest('hex')
}

const [mode, source] = process.argv.slice(2)
const check = mode === '--check'
assert((check && !source) || (mode === '--prepare' && source), 'Use --check or --prepare <originals-directory>')
const groups = JSON.parse(await readFile(join(root, '.agents/sprite-edges.json'), 'utf8'))
const input = check ? join(root, 'assets/characters') : resolve(source)
const output = join(root, '.generated/art/edge-audit/prepared')
let count = 0
for (const { files, before, after } of groups) {
  for (const file of files) {
    const { data, info } = await sharp(join(input, file)).raw().toBuffer({ resolveWithObject: true })
    for (const [key, value] of Object.entries(raw))
      assert.equal(info[key], value, `${file}: unexpected ${key}`)
    const band = edgeBand(data)
    assert.equal(signature(data, band), check ? after : before, `${file}: unrecognized matte or boundary colors`)
    if (!check) {
      const result = correct(data, band)
      assert.equal(signature(result, band), after, `${file}: unexpected output`)
      const path = join(output, file)
      await mkdir(dirname(path), { recursive: true })
      await sharp(result, { raw }).png({ adaptiveFiltering: true, compressionLevel: 9 }).toFile(path)
      assert((await sharp(path).raw().toBuffer()).equals(result), `${file}: PNG round trip`)
    }
    count++
  }
}
console.warn(`${check ? 'Verified' : 'Prepared'} ${count} sprites in ${groups.length} silhouette groups`)
