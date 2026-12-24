import type { QuaProductionBuildProgress } from '../src/production/progress'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { buildNativeHermesBytecode, HERMES_AOT_PIN, resolveNativeRustTarget, verifyHermesAotSdk } from '../src/production/hermes-bytecode'
import { exportIosDeviceIpa } from '../src/production/ios-export'
import { macosInfoPlist, signMacos } from '../src/production/macos'
import { androidManifest, buildIosApp, writeAndroidIcon } from '../src/production/mobile'
import { buildRunner, productionEnvironment } from '../src/production/process'
import { normalizeQuaProjectConfig } from '../src/project'
import { buildRuntimePackageBuffer } from '../src/runtime-package'
import { generateP384KeyPair, verifyQpkBuffer } from '../src/security/signature'

const repoRoot = resolve(import.meta.dirname, '../../../..')
const hermesSdkStaged = Boolean(process.env.QUA_HERMES_AOT_SDK_DIR) || existsSync(join(repoRoot, '.local/hermes-aot/sdk-manifest.json'))
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const temporary: string[] = []
afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})
const project = (distribution: unknown = {}) => normalizeQuaProjectConfig({ schemaVersion: 1, name: '游戏 <Tomorrow> & Friends', bundleId: 'dev.qua.game', version: '1.2.3', targets: { web: false, native: { platforms: ['macos'], app: { buildNumber: '42' }, distribution } } })

describe('native distribution configuration and signing', () => {
  it('rejects notarization without a Developer ID and Keychain profile', () => {
    expect(() => project({ macos: { notarization: { enabled: true } } })).toThrow('requires')
    expect(() => project({ macos: { signing: { mode: 'developer-id' } } })).toThrow('Invalid')
    expect(() => project({ macos: { signing: { mode: 'adhoc' }, notarization: { enabled: 'false' } } })).toThrow('Invalid')
  })
  it('enforces AOT fail-closed on iOS and JIT-forbidden macOS distributions and omits cs.allow-jit in AOT signing', async () => {
    expect(() => normalizeQuaProjectConfig({
      schemaVersion: 1,
      name: 'Game',
      bundleId: 'dev.qua.game',
      version: '1.0.0',
      targets: { web: false, native: { platforms: ['ios'], distribution: { jsExecution: 'jit' } } },
    })).toThrow('forbids runtime JIT')

    expect(() => project({
      jsExecution: 'jit',
      macos: { signing: { mode: 'mac-app-store', identity: '3rd Party Mac Developer Application: Test' } },
    })).toThrow('forbids runtime JIT')

    expect(() => project({
      jsExecution: 'jit',
      macos: { signing: { mode: 'developer-id', identity: 'Developer ID Application: Test', allowJit: false } },
    })).toThrow('forbids runtime JIT')

    const root = await mkdtemp(join(tmpdir(), 'qua-aot-sign-'))
    temporary.push(root)
    const aotCalls: string[][] = []
    await signMacos(
      project({ macos: { signing: { mode: 'developer-id', identity: 'Developer ID Application: Test' } } }),
      root,
      join(root, 'Game.app'),
      async (cmd, args) => {
        aotCalls.push([cmd, ...args])
        return ''
      },
      undefined,
      'aot',
    )
    expect(aotCalls[0]).not.toContain('--entitlements')

    let capturedPlist = ''
    await signMacos(
      project({ jsExecution: 'jit', macos: { signing: { mode: 'developer-id', identity: 'Developer ID Application: Test' } } }),
      root,
      join(root, 'Game.app'),
      async (cmd, args) => {
        const entIdx = args.indexOf('--entitlements')
        if (cmd === 'codesign' && entIdx >= 0) {
          capturedPlist = await readFile(args[entIdx + 1]!, 'utf8')
        }
        return ''
      },
      undefined,
      'jit',
    )
    expect(capturedPlist).toContain('com.apple.security.cs.allow-jit')
  })
  it('grants network access only to apps that list download servers', async () => {
    for (const origin of ['http://cdn.example.com', 'https://cdn.example.com/packages', 'https://cdn.example.com/', 'https://*', 'cdn.example.com', 'ftp://localhost', 7])
      expect(() => project({ downloadOrigins: [origin] }), String(origin)).toThrow('downloadOrigins')
    expect(() => project({ downloadOrigins: 'https://cdn.example.com' })).toThrow('downloadOrigins')
    expect(() => project({ jsExecution: 'jit', downloadOrigins: ['https://cdn.example.com'] })).toThrow('Hermes bytecode')
    const origins = ['https://cdn.example.com', 'https://cdn.example.com:8443', 'http://127.0.0.1:8080']
    expect(project({ downloadOrigins: [...origins, origins[0]] }).targets.native!.distribution.downloadOrigins).toEqual(origins)

    const root = await mkdtemp(join(tmpdir(), 'qua-network-'))
    temporary.push(root)
    const macos = { signing: { mode: 'mac-app-store', identity: '3rd Party Mac Developer Application: Test' } }
    for (const downloadOrigins of [undefined, [], origins]) {
      const config = project({ macos, downloadOrigins })
      let entitlements = ''
      await signMacos(config, root, join(root, 'Game.app'), async (_, args) => {
        const index = args.indexOf('--entitlements')
        if (index >= 0)
          entitlements = await readFile(args[index + 1]!, 'utf8')
        return ''
      })
      expect(entitlements).toContain('com.apple.security.app-sandbox')
      const granted = Boolean(downloadOrigins?.length)
      expect(entitlements.includes('com.apple.security.network.client')).toBe(granted)
      expect(androidManifest(config).includes('android.permission.INTERNET')).toBe(granted)
    }
  })
  it('emits and P-384 v2-signs precompiled Hermes .hbc variants for dynamic Runtime QPKs', async () => {
    const keys = generateP384KeyPair()
    const pkg = await buildRuntimePackageBuffer({
      packageId: 'runtime.chapter-aot',
      version: '1.0.0',
      hermesAot: true,
      signing: {
        privateKey: keys.privateKeyPem,
        keyId: 'aot-key-1',
      },
      metadata: {
        nativeRenderer: {
          packageName: '@quajs/native-renderer',
          versionRange: '^0.1.0',
          capabilityIds: [],
          nativeCode: false,
        },
      },
      files: {
        'scripts/helper.ts': 'export const suffix = "!";',
        'scripts/opening.ts': 'import { suffix } from "./helper"; export default function opening() { return [{ uuid: "step.1", async run(ctx: any) { ctx.engine.showDialogue({ text: "Hi" + suffix }); } }]; }',
      },
      scripts: [
        { id: 'runtime.chapter-aot.opening', assetName: 'scripts/opening.ts' },
      ],
    })
    expect(pkg.validation.valid).toBe(true)
    expect(pkg.runtimePackage.scripts?.[0]?.variants?.['hermes-hbc-100']).toEqual({
      assetName: 'opening.hbc',
    })
    const hbcMeta = pkg.manifest.assets.scripts['opening.hbc']
    expect(hbcMeta).toBeDefined()
    const hbcAsset = pkg.assets.find(asset => asset.type === 'scripts' && asset.name === 'opening.hbc')
    expect(hbcAsset?.content?.subarray(0, 4)).toEqual(new Uint8Array([0xC6, 0x1F, 0xBC, 0x03]))
    const verified = await verifyQpkBuffer(pkg.buffer, {
      publicKey: keys.publicKeyPem,
      requireSignature: true,
      expectedKeyId: 'aot-key-1',
    })
    expect(verified.valid).toBe(true)
  })
  it('escapes application names and preserves native version metadata', () => {
    const plist = macosInfoPlist(project())
    expect(plist).toContain('游戏 &lt;Tomorrow&gt; &amp; Friends')
    expect(plist).toContain('<key>CFBundleVersion</key><string>42</string>')
    expect(plist).toContain('<key>CFBundleExecutable</key><string>game</string>')
  })
  it('does not staple or assess a rejected notarization', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-sign-test-'))
    temporary.push(root)
    const calls: string[][] = []
    const progress: QuaProductionBuildProgress[] = []
    const run = async (command: string, args: string[]) => {
      calls.push([command, ...args])
      return command === 'xcrun' ? '{"status":"Invalid"}' : ''
    }
    await expect(signMacos(project({ macos: { signing: { mode: 'developer-id', identity: 'Developer ID Application: Test' }, notarization: { enabled: true, keychainProfile: 'test-profile' } } }), root, join(root, 'Game.app'), run, event => progress.push(event))).rejects.toThrow('not accepted')
    expect(calls.some(call => call.includes('runtime') && call.includes('--timestamp'))).toBe(true)
    expect(calls.some(call => call.includes('--keychain-profile'))).toBe(true)
    expect(calls.some(call => call.includes('staple') || call[0] === 'spctl')).toBe(false)
    expect(progress.map(event => [event.step, event.status])).toEqual([['sign', 'running'], ['sign', 'completed'], ['notarize', 'running']])
  })
  it('verifies the ad-hoc signature without attempting notarization', async () => {
    const calls: string[][] = []
    const progress: QuaProductionBuildProgress[] = []
    const result = await signMacos(project(), '/tmp', '/tmp/Game.app', async (command, args) => {
      calls.push([command, ...args])
      return ''
    }, event => progress.push(event))
    expect(result).toEqual({ signing: 'adhoc', notarized: false })
    expect(calls).toEqual([['codesign', '--force', '--sign', '-', '/tmp/Game.app'], ['codesign', '--verify', '--deep', '--strict', '--verbose=2', '/tmp/Game.app']])
    expect(progress.map(event => [event.step, event.status])).toEqual([['sign', 'running'], ['sign', 'completed'], ['notarize', 'skipped']])
  })
  it('removes preview/debug injection from production children', () => {
    expect(productionEnvironment({ PATH: '/tools', QUA_NATIVE_RENDERER_CONTROL: '127.0.0.1:4789', QUA_NATIVE_DISTRIBUTION_SHA256: 'old', QUA_EDITOR_TOKEN: 'token', VITE_QUA_EDITOR_PREVIEW: '1', NODE_OPTIONS: '--inspect', ELECTRON_RUN_AS_NODE: '1' })).toEqual({ PATH: '/tools', NODE_ENV: 'production' })
  })
  it('reaps a real child process on cancellation', async () => {
    const controller = new AbortController()
    let pid = 0
    const run = buildRunner(process.cwd(), process.env, controller.signal, (line) => {
      if (line.startsWith('ready:')) {
        pid = Number(line.slice(6))
        controller.abort()
      }
    })
    await expect(run(process.execPath, ['-e', 'console.log("ready:" + process.pid); setInterval(() => {}, 1000)'])).rejects.toThrow()
    expect(pid).toBeGreaterThan(0)
    expect(() => process.kill(pid, 0)).toThrow()
  })
})

it('keeps the full Android portrait inside the launcher mask and mirrors the outer bleed', async () => {
  const res = await mkdtemp(join(tmpdir(), 'qua-android-icons-'))
  temporary.push(res)
  const source = join(res, 'icon.svg')
  await writeFile(source, '<svg xmlns="http://www.w3.org/2000/svg" width="288" height="288"><rect width="144" height="288" fill="red"/><rect x="144" width="144" height="288" fill="blue"/></svg>')
  await writeAndroidIcon(res, source)
  const xml = await readFile(join(res, 'mipmap-anydpi-v26/icon.xml'), 'utf8')
  expect(xml).toContain('<adaptive-icon')
  expect(xml).toContain('@drawable/icon_art')
  const art = sharp(join(res, 'drawable-xxxhdpi/icon_art.png'))
  expect(await art.metadata()).toMatchObject({ width: 432, height: 432, hasAlpha: false })
  const pixels = await art.raw().toBuffer()
  expect([...pixels.subarray(0, 3)]).toEqual([255, 0, 0])
  expect([...pixels.subarray(-3)]).toEqual([0, 0, 255])
  const center = await art.extract({ left: 72, top: 72, width: 288, height: 288 }).raw().toBuffer()
  expect(center.equals(await sharp(source).removeAlpha().raw().toBuffer())).toBe(true)
})

describe('iOS app metadata', () => {
  it('uses the system JavaScriptCore deployment floor for both the app and compiled assets', async () => {
    const stage = await mkdtemp(join(tmpdir(), 'qua-ios-assets-'))
    temporary.push(stage)
    const app = 'Game.app'
    await mkdir(join(stage, app))
    const icon = join(stage, 'icon.svg')
    await writeFile(icon, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>')
    const calls: string[][] = []
    await buildIosApp(project(), stage, app, icon, true, async (command, args) => {
      calls.push([command, ...args])
      if (args[0] === 'actool') {
        const appIcon = join(stage, 'Assets.xcassets/AppIcon.appiconset/icon.png')
        expect(await sharp(appIcon).metadata()).toMatchObject({ width: 1024, height: 1024, hasAlpha: false })
        await writeFile(join(stage, 'asset-info.plist'), '{}')
      }
      return args.includes('json') ? '{}' : ''
    })
    const info = JSON.parse(await readFile(join(stage, app, 'Info.plist'), 'utf8'))
    expect(info.MinimumOSVersion).toBe('15.4')
    const actool = calls.find(call => call[1] === 'actool')!
    expect(actool[actool.indexOf('--minimum-deployment-target') + 1]).toBe(info.MinimumOSVersion)
  })
})

describe('local iOS device export', () => {
  async function fixture(overrides: Record<string, string> = {}) {
    const stage = await mkdtemp(join(tmpdir(), 'qua-ios-export-'))
    temporary.push(stage)
    const app = 'Game.xcarchive/Products/Applications/Game.app'
    await mkdir(join(stage, app), { recursive: true })
    const profile = join(stage, 'selected.mobileprovision')
    await writeFile(profile, 'selected profile')
    const cert = Buffer.from('selected certificate')
    const identity = createHash('sha1').update(cert).digest('hex').toUpperCase()
    const fields: Record<string, string> = {
      'Platform': '["iOS"]',
      'IsXcodeManaged': 'false',
      'ExpirationDate': '2099-01-01T00:00:00Z',
      'TeamIdentifier.0': 'TEAM',
      'ApplicationIdentifierPrefix.0': 'TEAM',
      'Entitlements.application-identifier': 'TEAM.dev.qua.*',
      'ProvisionedDevices': '1',
      'DeveloperCertificates': '1',
      'DeveloperCertificates.0': cert.toString('base64'),
      'Entitlements.get-task-allow': 'true',
      'UUID': 'profile-uuid',
      ...overrides,
    }
    const calls: string[][] = []
    let options: Record<string, unknown> | undefined
    const run = async (command: string, args: string[]) => {
      calls.push([command, ...args])
      if (command === 'plutil' && args[0] === '-extract')
        await writeFile(args[4], fields[args[1]])
      if (command === 'ditto' && args.includes('--keepParent'))
        await writeFile(args.at(-1)!, 'managed export')
      if (command === 'xcodebuild') {
        options = JSON.parse(await readFile(args[args.indexOf('-exportOptionsPlist') + 1], 'utf8'))
        const output = args[args.indexOf('-exportPath') + 1]
        await mkdir(output)
        await writeFile(join(output, 'Game.ipa'), 'export')
      }
      return ''
    }
    const exportIpa = () => exportIosDeviceIpa(stage, app, 'dev.qua.game', { QUA_IOS_SIGNING_IDENTITY: identity, QUA_IOS_PROVISIONING_PROFILE: profile }, run)
    return { stage, calls, exportIpa, options: () => options }
  }
  it('requests a local, manually provisioned device export', async () => {
    const test = await fixture()
    expect(await test.exportIpa()).toBe(true)
    expect(test.options()).toMatchObject({ destination: 'export', method: 'debugging', signingStyle: 'manual', provisioningProfiles: { 'dev.qua.game': 'profile-uuid' } })
    expect(await readFile(join(test.stage, 'Game.ipa'), 'utf8')).toBe('export')
    expect(test.calls.flat()).not.toContain('-allowProvisioningUpdates')
  })
  it('retains a specifically signed app for Xcode-managed device profiles', async () => {
    const test = await fixture({ IsXcodeManaged: 'true' })
    expect(await test.exportIpa()).toBe(true)
    expect(test.calls.some(call => call[0] === 'xcodebuild')).toBe(false)
    expect(test.calls.some(call => call[0] === 'ditto' && call.includes('--keepParent'))).toBe(true)
    expect(await readFile(join(test.stage, 'Game.ipa'), 'utf8')).toBe('managed export')
  })
  it.each([
    [{ Platform: '["tvOS"]' }, 'iOS device'],
    [{ ExpirationDate: '2000-01-01T00:00:00Z' }, 'expired'],
    [{ 'Entitlements.application-identifier': 'TEAM.dev.other' }, 'application identifier'],
    [{ ProvisionedDevices: '0' }, 'registered devices'],
    [{ 'DeveloperCertificates.0': 'YQ==' }, 'certificate'],
  ] as const)('checks profile constraints before signing', async (fields, expected) => {
    const test = await fixture(fields)
    await expect(test.exportIpa()).rejects.toThrow(expected)
    expect(test.calls.map(call => call[0])).not.toContain('codesign')
  })
})

describe('native Hermes bytecode builder', () => {
  it('stays in step with the runtime crate pin', async () => {
    const pin = JSON.parse(await readFile(join(repoRoot, 'packages/native/crates/quajs_native_runtime/aot-hermes.json'), 'utf8'))
    expect(pin).toMatchObject(HERMES_AOT_PIN)
  })

  it.skipIf(!hermesSdkStaged)('bundles every import into one reproducible bytecode file without local paths', async () => {
    const projectDir = await mkdtemp(join(tmpdir(), 'qua-bytecode-app-'))
    temporary.push(projectDir)
    await mkdir(join(projectDir, 'src'))
    await writeFile(join(projectDir, 'package.json'), JSON.stringify({ name: 'bytecode-app-fixture', private: true, type: 'module' }))
    await writeFile(join(projectDir, 'src/lazy.ts'), 'export const chapterTitle = "Chapter Two"\n')
    await writeFile(join(projectDir, 'src/entry.ts'), `export const isStrict = (function () { return this === undefined })()
export async function bootstrap() { return (await import("./lazy")).chapterTitle }
// Libraries keep computed imports for Node tooling. Hermes cannot parse them.
export const loadTool = async (name: string) => await import(/* @vite-ignore */ await import(name))
`)
    // Vite accepts an output list, and the project's own output format must not leak through.
    await writeFile(join(projectDir, 'vite.native.config.mjs'), `export default {
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: ${JSON.stringify(join(projectDir, 'src/entry.ts'))},
    rollupOptions: { output: [{ entryFileNames: 'native-app.mjs', chunkFileNames: '[name].mjs' }] },
  },
}
`)
    const env = productionEnvironment(process.env)
    const build = async (stage: string) => {
      const stageDir = join(projectDir, stage)
      await mkdir(stageDir)
      return await buildNativeHermesBytecode({
        root: repoRoot,
        viteConfig: join(projectDir, 'vite.native.config.mjs'),
        stageDir,
        rustTargets: [resolveNativeRustTarget(process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux')],
        env,
        run: buildRunner(repoRoot, env),
      })
    }
    const [first, second] = await Promise.all([build('first'), build('second')])
    const bytes = await readFile(first.bytecodePath)
    expect(first.sha256).toBe(sha256(bytes))
    expect(second.sha256).toBe(first.sha256)
    expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0xC6, 0x1F, 0xBC, 0x03]))
    expect(bytes.includes(projectDir)).toBe(false)

    const app = runInNewContext(await readFile(join(projectDir, 'first/app-bytecode/app.js'), 'utf8'))
    expect(app.isStrict).toBe(true)
    await expect(app.bootstrap()).resolves.toBe('Chapter Two')
    await expect(app.loadTool('tool')).rejects.toThrow('Cannot import tool in a packaged Native app.')
  }, 60_000)

  it.skipIf(!hermesSdkStaged)('names every missing runtime slice before compiling', async () => {
    await expect(verifyHermesAotSdk(repoRoot, ['made-up-target', 'other-target'], process.env)).rejects.toThrow('--targets made-up-target other-target')
  })
})
