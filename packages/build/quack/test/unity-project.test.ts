import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { validateOrdinaryPluginListTargetIsolation, validateTargetBootstrap } from '@quajs/native-contracts'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { normalizeQuaProjectConfig } from '../src/project'
import { generateProjectAtomically } from '../src/project/generated-project'
import { createQuaHostCompatibility } from '../src/project/host-compatibility'
import { buildQuaProjectUnityWorkspace } from '../src/project/unity'
import { prepareSceneHost, runUnityProtocol } from './scene-host-build'

const repoRoot = resolve(import.meta.dirname, '../../../..')
const hermesSdk = process.env.QUA_HERMES_AOT_SDK_DIR || join(repoRoot, '.local/hermes-aot')
const hermesSdkStaged = existsSync(join(hermesSdk, 'sdk-manifest.json'))

describe('unity target', () => {
  it('declares an exact Editor version in the supported LTS series and reports every inactive core', () => {
    const base = { schemaVersion: 1, name: 'Fixture', bundleId: 'dev.quajs.fixture', version: '0.1.0', icons: { source: 'icon.png' } }
    const config = normalizeQuaProjectConfig({ ...base, targets: { unity: { build: { entry: 'game.ts' } } } })
    expect(config.targets.unity?.editorVersion).toBe('6000.3.28f1')
    expect(config.targets.unity?.build?.jsEngine).toBe('hermes')
    expect(() => normalizeQuaProjectConfig({ ...base, targets: { unity: { build: { entry: 'game.ts', jsEngine: 'v8' as 'hermes' } } } })).toThrow('targets.unity.build.jsEngine must be hermes or quickjs.')
    for (const editorVersion of ['2022.3.40f1', '6000.4.0f1', '6000.3.0b1', '../6000.3.28f1'])
      expect(() => normalizeQuaProjectConfig({ ...base, targets: { unity: { editorVersion, build: { entry: 'game.ts' } } } })).toThrow('stable Unity 6.3 LTS')
    const cores = { web: ['@quajs/assets-web', '@quajs/renderer-web'], cocos: ['@quajs/cocos-host', '@quajs/assets-cocos', '@quajs/renderer-cocos'], godot: ['@quajs/godot-host', '@quajs/renderer-godot'], unity: ['@quajs/unity-host', '@quajs/renderer-unity'], native: ['@quajs/engine-native', '@quajs/assets-native', '@quajs/store-native', '@quajs/native-contracts'] } as const
    for (const [target, active] of Object.entries(cores)) {
      for (const [other, inactive] of Object.entries(cores)) {
        if (other === target)
          continue
        const result = validateTargetBootstrap(target as keyof typeof cores, [...active, `${inactive[0]}/subentry`])
        expect(result.ok).toBe(false)
        expect(result.forbidden).toContain(inactive[0])
      }
    }
    expect(validateOrdinaryPluginListTargetIsolation(['@quajs/unity-host/assets']).ok).toBe(false)
    expect(createQuaHostCompatibility('unity', '6000.3.28f1').sdkRuntimeValidation).toBe('required-on-consumer-host')
  })

  it('protects authored projects, source aliases, failed rebuilds and cancelled generation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-unity-atomic-'))
    try {
      await symlink(root, join(root, 'alias'), 'dir')
      const build = async (stage: string) => {
        await writeFile(join(stage, 'partial'), 'partial')
        throw new Error('fixture failure')
      }
      await expect(generateProjectAtomically({ root, destination: join(root, 'alias'), target: 'unity', bundleId: 'dev.quajs.fixture', build })).rejects.toThrow('symbolic link')
      const destination = join(root, 'generated')
      await mkdir(destination)
      await writeFile(join(destination, 'authored.unity'), 'author work')
      await expect(generateProjectAtomically({ root, destination, target: 'unity', bundleId: 'dev.quajs.fixture', build })).rejects.toThrow('authored project')
      await writeFile(join(destination, '.qua-generated.json'), JSON.stringify({ schemaVersion: 1, target: 'unity', bundleId: 'dev.quajs.fixture' }))
      await expect(generateProjectAtomically({ root, destination, target: 'unity', bundleId: 'dev.quajs.fixture', build })).rejects.toThrow('fixture failure')
      const controller = new AbortController()
      controller.abort(new Error('fixture cancellation'))
      await expect(generateProjectAtomically({ root, destination, target: 'unity', bundleId: 'dev.quajs.fixture', signal: controller.signal, build })).rejects.toThrow('fixture cancellation')
      expect(await readFile(join(destination, 'authored.unity'), 'utf8')).toBe('author work')
      expect((await readdir(root)).filter(name => name.startsWith('generated.'))).toEqual([])
    }
    finally { await rm(root, { recursive: true, force: true }) }
  })

  for (const jsEngine of ['hermes', 'quickjs'] as const) {
    describe.skipIf(jsEngine === 'hermes' && !hermesSdkStaged)(jsEngine, () => {
      prepareSceneHost('unity', jsEngine, jsEngine === 'hermes' ? hermesSdk : undefined)

      const title = jsEngine === 'hermes'
        ? 'ships Hermes bytecode that its own native library runs'
        : 'generates a portable Unity project, native plugin and scoped UPM package with exact QPK identities'
      it(title, async () => {
        if (jsEngine === 'hermes')
          vi.stubEnv('QUA_HERMES_AOT_SDK_DIR', hermesSdk)
        await buildAndCheck(jsEngine).finally(() => vi.unstubAllEnvs())
      }, 120_000)
    })
  }

  async function buildAndCheck(jsEngine: 'hermes' | 'quickjs') {
    const root = await mkdtemp(join(tmpdir(), 'qua-unity-project-'))
    try {
      await symlink(resolve(import.meta.dirname, '../../../../demo/node_modules'), join(root, 'node_modules'), 'dir')
      await mkdir(join(root, 'assets/images'), { recursive: true })
      await sharp({ create: { width: 2, height: 2, channels: 4, background: '#55aa77' } }).png().toFile(join(root, 'assets/images/pixel.png'))
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }))
      await writeFile(join(root, 'entry.js'), `import { QuaEngine } from '@quajs/engine';
export async function bootstrap(services) {
  const engine=QuaEngine.getInstance({ assets:{adapter:services.adapter,provider:services.assets.getProvider(),enableCache:false},store:{storage:services.store},project:services.project,trustPolicy:services.trustPolicy,runtimeModuleLoader:services.runtimeModuleLoader });
  await engine.init(); await engine.showDialogue({text:'Unity fixture',visible:true});
  return {engine,async destroy(){await engine.destroy();QuaEngine.resetInstance();}};
}`)
      await writeFile(join(root, 'quack.workspace.json'), JSON.stringify({ name: 'fixture', version: '0.1.0', bundles: [{ name: 'main', source: './assets', format: 'qpk' }], output: './dist/assets' }))
      await writeFile(join(root, 'qua.project.json'), JSON.stringify({ schemaVersion: 1, name: 'Fixture', bundleId: 'dev.quajs.fixture', version: '0.1.0', icons: { desktop: 'assets/images/pixel.png' }, targets: { web: { enabled: false }, unity: { projectDir: 'workspace', build: { entry: 'entry.js', jsEngine } } } }))
      const result = await buildQuaProjectUnityWorkspace({ cwd: root })
      const manifest = JSON.parse(await readFile(result.manifest, 'utf8'))
      expect(manifest.targetCoreResolver).toBe('unity-core-resolver')
      expect(manifest.dependencies).not.toContain('@quajs/godot-host')
      expect(await readFile(join(result.artifact, 'ProjectSettings/ProjectVersion.txt'), 'utf8')).toContain('6000.3.28f1')
      const packageJson = JSON.parse(await readFile(join(result.embeddedPackage, 'package.json'), 'utf8'))
      expect(packageJson.unity).toBe('6000.3')
      const content = join(result.embeddedPackage, 'Runtime/Resources', result.contentPrefix)
      const session = JSON.parse(await readFile(join(content, 'session.json.txt'), 'utf8'))
      expect(session.runtimeHash).toMatch(/^[a-f0-9]{64}$/)
      const program = join(content, jsEngine === 'hermes' ? 'qua/runtime.hbc.bytes' : 'qua/runtime.js.txt')
      expect(session.runtime).toBe(jsEngine === 'hermes' ? 'qua/runtime.hbc' : 'qua/runtime.js')
      expect((await readdir(join(content, 'qua'))).filter(name => name.startsWith('runtime.'))).toHaveLength(1)
      const script = await readFile(program, 'latin1')
      expect(script).toContain('QUA_UNITY_READY')
      expect(script).not.toContain(root)
      expect(script).not.toContain('@quajs/godot-host')
      // Errors in a debug build name the game's own files.
      if (jsEngine === 'hermes')
        expect(script).toMatch(/\.\.\/entry\.js/)
      const native = await runUnityProtocol(jsEngine, program, content)
      expect(native.stdout).toContain('QUA_UNITY_PROTOCOL_SMOKE_OK')
      // Every path in the bundled crate must stay inside the package, or it cannot be rebuilt.
      const crate = await readFile(join(result.embeddedPackage, 'Native~/Cargo.toml'), 'utf8')
      expect(crate.match(/path = "[^"]+"/g)?.filter(path => !path.startsWith('path = "vendor/'))).toEqual([])
      const binaries = await readdir(join(result.embeddedPackage, 'Runtime/Plugins'))
      expect(binaries).toHaveLength(1)
      expect((await readdir(join(content, 'qua'))).some(name => name.endsWith('.qpk.bytes'))).toBe(true)
      const host = await readFile(join(result.embeddedPackage, 'Runtime/QuaEngineHost.cs'), 'utf8')
      expect(host).not.toContain('Application.Quit(')
      for (const file of ['ProjectionGroup.cs', 'Resources/QuaProjection.shader', 'Resources/QuaBlur.shader'])
        expect(await readFile(join(result.embeddedPackage, 'Runtime', `${file}.meta`), 'utf8')).toMatch(/guid: [0-9a-f]{32}/)
      const setup = await readFile(join(result.embeddedPackage, 'Editor/GeneratedProject.cs'), 'utf8')
      expect(setup).toContain('.qua-generated.json')
      expect(setup).toContain('LoadAssetAtPath<Texture2D>("Assets/AppIcon.png")')
      expect(setup).toContain('PlayerSettings.SetIcons(target')
      expect((await sharp(join(result.artifact, 'Assets/AppIcon.png')).metadata()).width).toBe(1024)
      const meta = await readFile(join(result.embeddedPackage, 'Runtime/QuaEngineHost.cs.meta'), 'utf8')
      await buildQuaProjectUnityWorkspace({ cwd: root })
      expect(await readFile(join(result.embeddedPackage, 'Runtime/QuaEngineHost.cs.meta'), 'utf8')).toBe(meta)
    }
    finally { await rm(root, { recursive: true, force: true }) }
  }
})
