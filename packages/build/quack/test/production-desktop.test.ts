import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTargetBundleNativeRendererInfo, createTargetBundleNativeRuntimeInfo, NATIVE_TARGET_BOOTSTRAP } from '@quajs/native-contracts'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { buildQuaProjectProduction } from '../src/production/build'
import * as hermes from '../src/production/hermes-bytecode'
import * as processTools from '../src/production/process'
import { readQpkBundle } from '../src/qpk-reader'

vi.mock('node:os', async importOriginal => ({ ...await importOriginal<typeof import('node:os')>(), platform: vi.fn() }))
afterEach(() => vi.restoreAllMocks())

const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

it.each([['win32', 'windows', 'game.exe'], ['linux', 'linux', 'game']] as const)('stages a relocatable pinned desktop release with embedded bytecode on %s', async (host, target, executable) => {
  vi.mocked(platform).mockReturnValue(host)
  const root = await mkdtemp(join(tmpdir(), 'qua-desktop-release-'))
  try {
    const compilerOutput = join(root, 'runtime')
    const bytecodePath = join(root, 'app.hbc')
    await mkdir(join(root, 'assets/data'), { recursive: true })
    await writeFile(join(root, 'assets/data/meta.json'), '{"ok":true}')
    await sharp({ create: { width: 64, height: 64, channels: 4, background: '#249d6a' } }).png().toFile(join(root, 'icon.png'))
    await writeFile(join(root, 'quack.workspace.json'), JSON.stringify({ name: 'test', version: '1.0.0', bundles: [{ name: 'main', source: 'assets', format: 'qpk' }] }))
    await writeFile(join(root, 'qua.project.json'), JSON.stringify({
      schemaVersion: 1,
      name: 'CON',
      version: '1.0.0',
      bundleId: 'dev.qua.demo',
      icons: { source: 'icon.png' },
      targets: { native: { platforms: [target], profiles: ['release'], build: { cargoManifest: 'Cargo.toml', viteConfig: 'vite.ts', ...(target === 'linux' && { startupAssets: ['assets/data/meta.json'] }), cargoFeatures: ['native-window', 'hermes-aot'] } } },
    }))
    const bytecodeSha = 'a'.repeat(64)
    vi.spyOn(hermes, 'buildNativeHermesBytecode').mockResolvedValue({
      bytecodePath,
      sha256: bytecodeSha,
      dependencies: [...NATIVE_TARGET_BOOTSTRAP.coreAdapters],
      sdkDir: join(root, 'fake-hermes-sdk'),
    })
    const version = '1.0.0'
    const cargoFeatureCalls: string[] = []
    vi.spyOn(processTools, 'buildRunner').mockReturnValue(async (command, args, env) => {
      if (command === compilerOutput) {
        const capabilities = [{
          id: 'native-wgpu.ui.surface@1',
          version,
          target: 'native',
          ownerPackage: '@quajs/native-renderer',
          projectionKeys: ['view.ui.overlays'],
          quiComponents: ['Box'],
          qssFeatures: [],
          fallback: 'reject-package',
        }] as const
        const renderer = createTargetBundleNativeRendererInfo({ version, backendVersion: 'test', capabilities }, input => digest(Buffer.from(input)))
        const runtime = createTargetBundleNativeRuntimeInfo({
          jsEngineVersion: hermes.HERMES_AOT_PIN.runtimeVersion,
          nativeRuntimeVersion: version,
          assetAdapterVersion: version,
          storeAdapterVersion: version,
        })
        return JSON.stringify({ renderer: { ...renderer, capabilities }, runtime })
      }
      expect(command).toBe('cargo')
      const featIdx = args.indexOf('--features')
      if (featIdx >= 0) {
        cargoFeatureCalls.push(args[featIdx + 1]!)
      }
      const pinned = env?.QUA_NATIVE_DISTRIBUTION_SHA256 !== undefined
      expect(env?.QUA_NATIVE_APP_BYTECODE).toBe(pinned ? bytecodePath : undefined)
      if (pinned && target === 'windows') {
        const ico = await readFile(env.QUA_NATIVE_WINDOWS_ICON!)
        expect(ico.readUInt16LE(2)).toBe(1)
        expect(ico.readUInt16LE(4)).toBe(7)
        for (const [index, size] of [16, 24, 32, 48, 64, 128, 256].entries()) {
          const entry = 6 + index * 16
          const offset = ico.readUInt32LE(entry + 12)
          const image = ico.subarray(offset, offset + ico.readUInt32LE(entry + 8))
          expect(ico[entry] || 256).toBe(size)
          expect(await sharp(image).metadata()).toMatchObject({ format: 'png', width: size, height: size })
        }
      }
      else {
        expect(env?.QUA_NATIVE_WINDOWS_ICON).toBeUndefined()
      }
      await writeFile(compilerOutput, env?.QUA_NATIVE_DISTRIBUTION_SHA256 ?? 'descriptor probe')
      return JSON.stringify({ reason: 'compiler-artifact', target: { name: 'quajs_native_app' }, executable: compilerOutput })
    })

    const result = await buildQuaProjectProduction({ cwd: root, target: 'native' })
    for (const features of cargoFeatureCalls)
      expect(features.split(',')).toEqual(['native-window', 'hermes-aot', 'native-log-strip-release'])
    const moved = join(root, 'moved')
    await rename(result.artifact, moved)
    const resources = join(moved, 'resources')
    const startup = await readFile(join(resources, 'native-app.json'))
    const launch = JSON.parse(startup.toString())
    // The executable rejects unknown fields, so this must match its launch manifest exactly.
    expect(Object.keys(launch).sort()).toEqual(['appBytecodeSha256', 'bundles', 'targetManifestSha256'])
    expect(launch.appBytecodeSha256).toBe(bytecodeSha)
    expect(await readFile(join(moved, executable), 'utf8')).toBe(digest(startup))
    if (target === 'linux') {
      expect(launch.bundles[0].deferred.paths).toContain('assets/data/meta.json')
      const eager = await readQpkBundle(join(resources, 'startup.qpk'))
      expect(eager.assets.get('assets/data/meta.json')).toEqual(Buffer.from('{"ok":true}'))
      expect(launch.bundles[1]).toEqual({ file: 'startup.qpk', sha256: digest(await readFile(join(resources, 'startup.qpk'))) })
    }
    else {
      expect(launch.bundles).toHaveLength(1)
      expect(launch.bundles[0].deferred).toBeUndefined()
    }
    const manifest = await readFile(join(resources, 'target-bundle-manifest.json'))
    expect(launch.targetManifestSha256).toBe(digest(manifest))
    expect(launch.bundles[0].sha256).toBe(digest(await readFile(join(resources, launch.bundles[0].file))))
    const icon = target === 'windows' ? 'icons/icon.ico' : 'icons/icon.png'
    expect(JSON.parse(manifest.toString())).toMatchObject({
      platform: target,
      app: { icon },
      nativeRuntime: { jsEngineVersion: hermes.HERMES_AOT_PIN.runtimeVersion },
    })
    const bytes = await readFile(join(resources, icon))
    if (target === 'linux') {
      expect(await sharp(bytes).metadata()).toMatchObject({ format: 'png', width: 512, height: 512 })
      const entry = await readFile(join(moved, 'share/applications/dev.qua.demo.desktop'), 'utf8')
      expect(entry).toContain('Icon=dev.qua.demo\n')
      expect(entry).toContain('Exec=dev.qua.demo\n')
      expect(await readFile(join(moved, 'bin/dev.qua.demo'), 'utf8')).toBe(digest(startup))
      expect(await readFile(join(moved, 'share/icons/hicolor/512x512/apps/dev.qua.demo.png'))).toEqual(bytes)
    }
  }
  finally {
    await rm(root, { recursive: true, force: true })
  }
})
