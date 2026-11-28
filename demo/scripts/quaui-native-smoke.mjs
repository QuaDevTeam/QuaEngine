import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QuackBundler } from '@quajs/quack'
import sharp from 'sharp'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const fixtures = join(root, 'packages/quaui/test/fixtures')
const temp = await mkdtemp(join(tmpdir(), 'quaui-native-'))
const json = async file => JSON.parse(await readFile(file, 'utf8'))

async function compileTsx() {
  const quaui = join(root, 'packages/quaui')
  const server = await createServer({
    root: quaui,
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    resolve: {
      alias: {
        '@quajs/quaui/jsx-runtime': join(quaui, 'src/jsx/jsx-runtime.ts'),
        '@quajs/quaui/jsx-dev-runtime': join(quaui, 'src/jsx/jsx-dev-runtime.ts'),
      },
    },
    server: { middlewareMode: true, hmr: false, watch: null },
  })
  try {
    const { compiled } = await server.ssrLoadModule('/test/fixtures/authoring.tsx')
    return compiled
  } finally {
    await server.close()
  }
}

function cargo(args, env = {}) {
  return execFileSync('cargo', ['run', '--quiet', '--locked', ...args], {
    cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  })
}
try {
  const tsx = await compileTsx()
  const rust = JSON.parse(cargo(['--manifest-path', 'packages/quaui/native/Cargo.toml', '--example', 'parity']))
  const source = join(temp, 'assets')
  await mkdir(source)
  await cp(join(fixtures, 'media'), join(source, 'media'), { recursive: true })
  await new QuackBundler({ source, output: join(temp, 'media.qpk'), format: 'qpk', compression: { algorithm: 'none' } }).bundle('quaui')
  const bundles = (await readdir(temp)).filter(name => name.endsWith('.qpk'))
  assert.equal(bundles.length, 1)
  const qpk = join(temp, bundles[0])
  const frame = await json(join(root, 'packages/native/test-fixtures/renderer/ui-paint-frame.json'))
  const captures = []
  for (const [name, surface] of Object.entries({ tsx, rust })) {
    // Freeze both players at the first frame for deterministic full-image comparison.
    // Native clock tests exercise progression, pause and resume on this same clip.
    const movieNode = surface.root.children.find(node => node.kind === 'Video')
    assert.equal(movieNode.video.autoplay, true)
    movieNode.video.autoplay = false
    frame.view.ui.overlays[0].surface.root = surface.root
    const input = join(temp, name + '.json')
    const capture = join(temp, name + '.png')
    await writeFile(input, JSON.stringify(frame))
    const output = cargo(['--manifest-path', 'packages/native/Cargo.toml', '-p', 'quajs_native_app', '--features', 'native-window,native-audio-rodio'], {
      QUA_NATIVE_RENDERER_WINDOW_SMOKE: '1', QUA_NATIVE_RENDERER_WINDOW_SMOKE_FRAME: input,
      QUA_NATIVE_RENDERER_WINDOW_SMOKE_FRAMES: '3', QUA_NATIVE_RENDERER_WINDOW_DEV_QPK: qpk,
      QUA_NATIVE_RENDERER_WINDOW_CAPTURE_PATH: capture,
    })
    const prefix = 'Qua native window smoke json: '
    const report = JSON.parse(output.split('\n').find(line => line.startsWith(prefix)).slice(prefix.length))
    assert.equal(report.videoBackendDecodedStreamCount, 1)
    assert.equal(report.videoBackendDecodeFailureCount, 0)
    assert(report.videoBackendPublishedFrameCount > 0)
    assert.equal(report.audioBackendPeakActiveTrackCount, 1)
    const { data, info } = await sharp(capture).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    function pixel(x, y) {
      const offset = 4 * (Math.floor(y * info.height / 1080) * info.width + Math.floor(x * info.width / 1920))
      return [...data.subarray(offset, offset + 4)]
    }

    const samples = [
      [16, 17, [0, 102, 204]],
      [32, 32, [0, 102, 204]],
      [96, 46, [170, 170, 170]],
      [140, 90, [255, 255, 255]],
      [17, 5, [171, 24, 114]],
    ]
    for (const [x, y, rgb] of samples) {
      assert.deepEqual(pixel(x, y), [...rgb, 255], `${name} at (${x}, ${y})`)
    }
    // Allow codec color conversion to vary while requiring actual video pixels.
    const movie = pixel(6, 5)
    assert(movie[0] < 75 && movie[1] > 150 && movie[2] < 130, `${name} video pixel was ${movie}`)
    captures.push(data)
    console.log(`${name} rendered on ${report.adapterName} at ${info.width}×${info.height}`)
  }
  assert(captures[0].equals(captures[1]), 'The two authoring paths produced different pixels')
} finally {
  await rm(temp, { recursive: true, force: true })
}
