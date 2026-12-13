import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const master = await readFile(new URL('../public/icon.png', import.meta.url))
const info = await sharp(master).metadata()
if (info.format !== 'png' || info.width !== 1024 || info.height !== 1024 || info.hasAlpha)
  throw new Error('Expected an opaque 1024 × 1024 RGB PNG in public/icon.png')

// Desktop launchers do not consistently apply a mask. Leave room for the
// rounded tile on the Dock. Mobile and maskable web icons keep the full bleed.
const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <path fill="white" d="M 340 0 H 684 C 805 0 865 0 923 43 Q 960 70 981 101 C 1024 159 1024 219 1024 340 V 684 C 1024 805 1024 865 981 923 Q 960 954 923 981 C 865 1024 805 1024 684 1024 H 340 C 219 1024 159 1024 101 981 Q 64 954 43 923 C 0 865 0 805 0 684 V 340 C 0 219 0 159 43 101 Q 64 70 101 43 C 159 0 219 0 340 0 Z"/>
</svg>`)
const tile = await sharp(master).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
const desktop = await sharp(tile).resize(824).extend({ top: 100, bottom: 100, left: 100, right: 100, background: '#00000000' }).png().toBuffer()
const outputs = [
  ['public/favicon.png', sharp(tile).resize(64).sharpen({ sigma: 0.6 })],
  ['public/apple-touch-icon.png', sharp(master).resize(180)],
  ['branding/desktop.png', sharp(desktop)],
  ['branding/icon-192.png', sharp(master).resize(192)],
  ['branding/icon-512.png', sharp(master).resize(512)],
]
for (const [path, image] of outputs) {
  const url = new URL(`../${path}`, import.meta.url)
  const bytes = await image.png({ compressionLevel: 9 }).toBuffer()
  if (process.argv.includes('--check')) {
    if (!bytes.equals(await readFile(url)))
      throw new Error(`Stale ${path}. Run pnpm --dir demo icons:build`)
  }
  else {
    await writeFile(url, bytes)
  }
}
