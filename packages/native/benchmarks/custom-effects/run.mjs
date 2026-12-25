/** Builds the sample effects and starts the speed test: `node run.mjs computer|web|iphone|android`. */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { homedir, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const root = import.meta.dirname
const target = join(root, 'target')
const samples = join(target, 'samples')
const page = join(target, 'speed-test.html')
const which = tool => execFileSync('rustup', ['which', tool], { encoding: 'utf8' }).trim()
const env = { ...process.env, RUSTC: which('rustc'), SAMPLES: samples }

/** Build for a target and return the files that cargo wrote. */
function cargo(args, extra = {}) {
  const output = execFileSync(which('cargo'), ['build', '--release', '--locked', '--message-format=json-render-diagnostics', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...env, ...extra },
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return output.trim().split('\n').map(line => JSON.parse(line)).filter(message => message.reason === 'compiler-artifact').flatMap(message => message.filenames)
}

function buildSamples() {
  const wasm = ['--target', 'wasm32-unknown-unknown', '-p']
  const files = [...cargo([...wasm, 'custom_effect_modules', '--examples']), ...cargo([...wasm, 'weak_signal', '--lib'])]
  mkdirSync(samples, { recursive: true })
  const names = ['ring', 'vocoder', 'spectral', 'weak_signal']
  for (const name of names)
    cpSync(files.find(file => file.endsWith(`/${name}.wasm`)), join(samples, `${name}.wasm`))
  const codes = Object.fromEntries(names.map(name => [name, readFileSync(join(samples, `${name}.wasm`), 'base64')]))
  const worker = readFileSync(join(root, 'web/worker.js'), 'utf8')
  let html = readFileSync(join(root, 'web/index.html'), 'utf8')
  for (const [place, value] of [['/* samples */ {}', codes], [`/* worker */ ''`, worker]]) {
    if (!html.includes(place))
      throw new Error(`web/index.html misses ${place}`)
    html = html.replace(place, () => JSON.stringify(value))
  }
  writeFileSync(page, html)
}

function save(kind, text) {
  mkdirSync(join(root, 'results'), { recursive: true })
  const file = join(root, 'results', `${kind}-${new Date().toISOString().replace(/\W/g, '-')}.txt`)
  writeFileSync(file, text)
  process.stdout.write(`\nSaved as ${file}\n`)
}

/** Show the output while it comes, and keep it. */
function runAndSave(kind, command, args) {
  const { status, stdout } = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  process.stdout.write(`${stdout}\n`)
  if (status !== 0)
    throw new Error(`The test on the ${kind} failed.`)
  save(kind, stdout)
}

/**
 * Safari does not translate WASM to machine code on a page without HTTPS, which makes it up
 * to 35 times slower. The certificate is made here, so the phone asks before it opens the page.
 */
function certificate(addresses) {
  const folder = join(target, 'tls')
  const files = [join(folder, 'key.pem'), join(folder, 'cert.pem')]
  mkdirSync(folder, { recursive: true })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '7', '-subj', '/CN=Custom effect speed test', '-addext', `subjectAltName=${addresses.map(address => `IP:${address}`).join()}`, '-keyout', files[0], '-out', files[1]], { stdio: 'ignore' })
  const [key, cert] = files.map(file => readFileSync(file))
  return { key, cert }
}

const runner = ['-p', 'custom_effects_runner']

const tests = {
  computer() {
    const program = cargo([...runner, '--features', 'jit']).find(file => file.endsWith('/custom_effects_runner'))
    process.stdout.write('Measuring for about a minute…\n\n')
    runAndSave('computer', program, [])
  },

  web() {
    const html = readFileSync(page)
    const addresses = Object.values(networkInterfaces()).flat().filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address)
    if (!addresses.length)
      throw new Error('This computer is not in a network.')
    const server = createServer(certificate(addresses), (request, response) => {
      if (request.method === 'GET' && request.url === '/')
        return response.setHeader('content-type', 'text/html; charset=utf-8').end(html)
      if (request.method !== 'POST' || request.url !== '/result')
        return response.writeHead(404).end()
      let text = ''
      request.setEncoding('utf8').on('data', (part) => {
        text += part
        if (text.length > 10_000)
          request.destroy()
      }).on('end', () => {
        response.end()
        // Anyone in the same network can send text, so keep only what a report contains.
        const report = text.replace(/[^\n\x20-\x7E]/g, '')
        process.stdout.write(`\n${report}\n`)
        save('web', report)
      })
    })
    server.listen(Number(process.env.PORT ?? 8787), () => {
      const { port } = server.address()
      process.stdout.write('Open one of these on a phone in the same Wi-Fi, accept the certificate, and press Start. Ctrl+C ends the server.\n')
      for (const address of addresses)
        process.stdout.write(`  https://${address}:${port}/\n`)
    })
  },

  iphone() {
    const project = join(target, 'ios')
    rmSync(project, { recursive: true, force: true })
    cpSync(join(root, 'ios'), project, { recursive: true })
    cpSync(page, join(project, 'App/speed-test.html'))
    for (const [sdk, triple] of [['iphoneos', 'aarch64-apple-ios'], ['iphonesimulator', 'aarch64-apple-ios-sim']]) {
      const library = cargo([...runner, '--lib', '--target', triple], { IPHONEOS_DEPLOYMENT_TARGET: '17.0' }).find(file => file.endsWith('libcustom_effects_runner.a'))
      mkdirSync(join(project, sdk))
      cpSync(library, join(project, sdk, 'libcustom_effects_runner.a'))
    }
    process.stdout.write(`In Xcode: choose your team under Signing & Capabilities, choose the iPhone at the top, and press Run.\n${project}\n`)
    if (!process.argv.includes('--no-open'))
      execFileSync('open', [join(project, 'SpeedTest.xcodeproj')])
  },

  android() {
    const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk')
    const ndks = join(sdk, 'ndk')
    const ndk = process.env.ANDROID_NDK_HOME ?? (existsSync(ndks) ? join(ndks, readdirSync(ndks).sort().at(-1)) : '')
    const bin = join(ndk, 'toolchains/llvm/prebuilt', process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64', 'bin')
    const clang = join(bin, 'aarch64-linux-android28-clang')
    if (!existsSync(clang))
      throw new Error('Install the Android NDK, or set ANDROID_NDK_HOME.')
    const program = cargo([...runner, '--features', 'jit', '--target', 'aarch64-linux-android'], {
      CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER: clang,
      CC_aarch64_linux_android: clang,
      AR_aarch64_linux_android: join(bin, 'llvm-ar'),
    }).find(file => file.endsWith('/custom_effects_runner'))
    if (process.argv.includes('--build-only'))
      return
    const adb = join(sdk, 'platform-tools/adb')
    execFileSync(adb, ['push', program, '/data/local/tmp/custom_effects_runner'], { stdio: 'inherit' })
    process.stdout.write('Measuring for about a minute. Keep the screen on…\n\n')
    runAndSave('android', adb, ['shell', 'getprop ro.product.model; getprop ro.soc.model; /data/local/tmp/custom_effects_runner'])
    execFileSync(adb, ['shell', 'rm /data/local/tmp/custom_effects_runner'])
  },
}

const test = tests[process.argv[2]]
if (!test) {
  console.error(`Usage: node run.mjs ${Object.keys(tests).join('|')}`)
  process.exit(1)
}
buildSamples()
test()
