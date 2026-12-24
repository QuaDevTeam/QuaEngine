import type { LocalePackBuildOptions } from '../src'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildLocalePack, generateP384KeyPair, QuackBundler, readQpkBuffer, signRuntimePackageManifest, verifyQpkBuffer } from '../src'
import { QPKBundler } from '../src/bundlers/qpk-bundler'

const hermesSdkStaged = Boolean(process.env.QUA_HERMES_AOT_SDK_DIR) || existsSync(resolve(import.meta.dirname, '../../../../.local/hermes-aot/sdk-manifest.json'))

describe('script identity across bundles and locale packs', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'quack-script-identity-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const writeSource = async (name: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(root, name, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, content)
    }
    return join(root, name)
  }

  const buildBase = async (source: string, version: string, scripts?: Array<{ id: string, assetName: string }>, metadata?: Record<string, unknown>) => {
    const output = join(root, `base-${version}`)
    await mkdir(output, { recursive: true })
    await new QuackBundler({
      source,
      output: join(output, 'base.qpk'),
      format: 'qpk',
      compression: { algorithm: 'none' },
      runtimePackage: { id: 'story', version, compatibility: { minGameVersion: '1.0.0' }, scripts, metadata },
    }).bundle()
    const path = join(output, (await readdir(output)).find(file => file.endsWith('.qpk'))!)
    return { path, ...await readQpkBuffer(await readFile(path)) }
  }

  const buildPack = async (options: Pick<LocalePackBuildOptions, 'source' | 'base' | 'baseSource' | 'version' | 'compatibility'>) => {
    const output = join(root, 'pack.qpk')
    await buildLocalePack({ ...options, locale: 'ja', targets: [{ kind: 'runtimePackage', id: 'story' }], output })
    return await readQpkBuffer(await readFile(output))
  }

  const stepIds = (script: Buffer | undefined) => script!.toString('utf8').match(/qs:[\w.:/-]+/g)

  it('keeps scripts with one file name in different folders apart', async () => {
    const source = await writeSource('base', {
      'scripts/ch1/intro.qs': 'Narrator: Chapter one.\n',
      'scripts/ch2/intro.qs': 'Narrator: Chapter two.\n',
      'scripts/ch2/intro.ja.qs': 'Narrator: 第二章。\n',
    })
    const { manifest } = await buildBase(source, '1.0.0')

    expect(manifest.runtimePackage?.scripts?.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      expect.objectContaining({ id: 'story.ch1.intro', assetName: 'ch1/intro.js' }),
      expect.objectContaining({ id: 'story.ch2.intro', assetName: 'ch2/intro.js', variants: { ja: expect.objectContaining({ assetName: 'ch2/intro.js' }) } }),
    ])
    expect(Object.keys(manifest.assets.scripts).sort()).toEqual(['ch1/intro.js', 'ch2/intro.js'])
  })

  it('accepts a bare file name in a script entry only while it is unambiguous', async () => {
    const single = await writeSource('single', { 'scripts/ch1/intro.qs': 'Narrator: Chapter one.\n' })
    const { manifest } = await buildBase(single, '1.0.0', [{ id: 'opening', assetName: 'intro.js' }])
    expect(manifest.runtimePackage?.scripts).toEqual([expect.objectContaining({ id: 'opening', assetName: 'ch1/intro.js' })])

    const double = await writeSource('double', {
      'scripts/ch1/intro.qs': 'Narrator: Chapter one.\n',
      'scripts/ch2/intro.qs': 'Narrator: Chapter two.\n',
    })
    await expect(buildBase(double, '2.0.0', [{ id: 'opening', assetName: 'intro.js' }]))
      .rejects
      .toThrow('ch1/intro.js and ch2/intro.js')
  })

  it('rejects two scripts that would share one module id', async () => {
    const source = await writeSource('clash', {
      'scripts/ch1/intro.qs': 'Narrator: One.\n',
      'scripts/ch1.intro.qs': 'Narrator: Two.\n',
    })
    await expect(buildBase(source, '1.0.0')).rejects.toThrow('share the module id "story.ch1.intro"')
  })

  it('gives localized scripts the step ids of the base, whatever the pack version', async () => {
    const baseSource = await writeSource('base', { 'scripts/ch1/intro.qs': 'Narrator: Hello.\n\nNarrator: Bye.\n' })
    const source = await writeSource('ja', { 'scripts/ch1/intro.ja.qs': 'Narrator: こんにちは。\n\nNarrator: またね。\n' })
    const base = await buildBase(baseSource, '1.2.0')
    const expected = stepIds(base.assets.get('assets/scripts/ch1/intro.js'))
    expect(new Set(expected).size).toBeGreaterThanOrEqual(2)

    for (const version of [undefined, '1.2.0', '1.2.1']) {
      const pack = await buildPack({ source, base: base.path, baseSource, version })
      expect(stepIds(pack.assets.get('assets/scripts/ch1/intro.ja.js'))).toEqual(expected)
      expect(pack.manifest.runtimePackage).toMatchObject({
        version: version ?? '1.2.0',
        scripts: [{ id: 'story.ch1.intro', assetName: 'ch1/intro.js', version: version ?? '1.2.0' }],
      })
    }
  })

  it('keeps the step ids of a bundle that is not a runtime package, and of its locale packs', async () => {
    const build = async (name: string) => {
      const baseSource = await writeSource('game', { 'scripts/ch1/intro.qs': 'Narrator: Hello.\n\nNarrator: Bye.\n' })
      const output = join(root, name)
      await mkdir(output, { recursive: true })
      await new QuackBundler({ source: baseSource, output: join(output, 'game.qpk'), format: 'qpk', compression: { algorithm: 'none' } }).bundle()
      const path = join(output, (await readdir(output)).find(file => file.endsWith('.qpk'))!)
      return { path, baseSource, ids: stepIds((await readQpkBuffer(await readFile(path))).assets.get('assets/scripts/ch1/intro.js')) }
    }
    const first = await build('first')
    expect(first.ids).toHaveLength(2)
    expect((await build('second')).ids).toEqual(first.ids)

    const source = await writeSource('ja', { 'scripts/ch1/intro.ja.qs': 'Narrator: こんにちは。\n\nNarrator: またね。\n' })
    const pack = await buildPack({ source, base: first.path, baseSource: first.baseSource, compatibility: { minGameVersion: '1.0.0' } })
    expect(stepIds(pack.assets.get('assets/scripts/ch1/intro.ja.js'))).toEqual(first.ids)
  })

  it.skipIf(!hermesSdkStaged)('compiles every language of a Native package and its locale packs to bytecode', async () => {
    const nativeRenderer = { packageName: '@quajs/native-renderer', versionRange: '^0.1.0', capabilityIds: [], nativeCode: false }
    const baseSource = await writeSource('base', {
      'scripts/ch1/intro.qs': 'Narrator: Hello.\n',
      'scripts/ch1/intro.ja.qs': 'Narrator: こんにちは。\n',
    })
    const base = await buildBase(baseSource, '1.0.0', undefined, { nativeRenderer })
    expect(base.manifest.runtimePackage?.scripts).toEqual([expect.objectContaining({
      assetName: 'ch1/intro.js',
      variants: { 'ja': expect.objectContaining({ assetName: 'ch1/intro.js' }), 'hermes-hbc-100': { assetName: 'ch1/intro.hbc' } },
    })])
    expect(Object.keys(base.manifest.assets.scripts['ch1/intro.hbc'].variants || {}).sort()).toEqual(['default', 'ja'])
    // Hermes stores ASCII text as bytes and other text as UTF-16.
    expect(base.assets.get('assets/scripts/ch1/intro.hbc')!.includes('Hello.')).toBe(true)
    expect(base.assets.get('assets/scripts/ch1/intro.ja.hbc')!.includes(Buffer.from('こんにちは。', 'utf16le'))).toBe(true)

    const source = await writeSource('ja', { 'scripts/ch1/intro.ja.qs': 'Narrator: やあ。\n' })
    const pack = await buildPack({ source, base: base.path, baseSource })
    expect(pack.manifest.runtimePackage?.scripts).toEqual([expect.objectContaining({
      assetName: 'ch1/intro.js',
      variants: { 'hermes-hbc-100': { assetName: 'ch1/intro.hbc' } },
    })])
    expect(pack.assets.get('assets/scripts/ch1/intro.ja.hbc')!.includes(Buffer.from('やあ。', 'utf16le'))).toBe(true)
  })

  it.skipIf(!hermesSdkStaged)('uses translated imports in the bytecode of a script without a translation', async () => {
    const nativeRenderer = { packageName: '@quajs/native-renderer', versionRange: '^0.1.0', capabilityIds: [], nativeCode: false }
    const source = await writeSource('base', {
      'scripts/menu.js': 'import { title } from "./strings.js"\nexport default () => title',
      'scripts/strings.js': 'export const title = "default-title"',
      'scripts/strings.ja.js': 'export const title = "ja-title"',
      'scripts/plain.js': 'export default () => "plain"',
    })
    const { assets, manifest, path } = await buildBase(source, '1.0.0', [
      { id: 'menu', assetName: 'menu.js' },
      { id: 'plain', assetName: 'plain.js' },
    ], { nativeRenderer })
    expect(Object.keys(manifest.assets.scripts['menu.hbc'].variants || {}).sort()).toEqual(['default', 'ja'])
    expect(assets.get('assets/scripts/menu.hbc')!.includes('default-title')).toBe(true)
    expect(assets.get('assets/scripts/menu.ja.hbc')!.includes('ja-title')).toBe(true)
    expect(assets.get('assets/scripts/menu.ja.hbc')!.includes('default-title')).toBe(false)
    expect(assets.has('assets/scripts/plain.ja.hbc')).toBe(false)
    expect((await verifyQpkBuffer(await readFile(path))).errors).toEqual([])
    // Native refuses packages that name absolute paths, and players must not see the author's folders.
    expect(JSON.stringify(manifest)).not.toContain(root)
  })

  it('reports a localized script the base package does not contain', async () => {
    const base = await buildBase(await writeSource('base', { 'scripts/intro.qs': 'Narrator: Hello.\n' }), '1.0.0')
    const extended = await writeSource('extended', {
      'scripts/intro.qs': 'Narrator: Hello.\n',
      'scripts/extra.qs': 'Narrator: New.\n',
    })
    const source = await writeSource('ja', { 'scripts/extra.ja.qs': 'Narrator: 新しい。\n' })
    await expect(buildPack({ source, base: base.path, baseSource: extended })).rejects.toThrow('has no script "extra.js"')
  })

  it('verifies signed locale packs of any size', async () => {
    const base = await buildBase(await writeSource('base', { 'data/note.txt': 'hello' }), '1.0.0')
    const keys = generateP384KeyPair()
    for (const count of [1, 3, 4, 5, 8]) {
      const source = await writeSource(`ja-${count}`, Object.fromEntries(
        Array.from({ length: count }, (_, index) => [`data/line-${index}.ja.txt`, `行 ${index}`]),
      ))
      const { manifest } = await buildPack({ source, base: base.path })
      const output = join(root, 'pack.qpk')
      const { assets } = await buildLocalePack({ source, base: base.path, locale: 'ja', targets: [{ kind: 'runtimePackage', id: 'story' }], output })
      manifest.runtimePackage = await signRuntimePackageManifest(manifest, { keyId: 'release', privateKey: keys.privateKeyPem })
      const signed = await new QPKBundler().createBundleBuffer(assets, manifest, { compress: false, encrypt: false })
      expect(await verifyQpkBuffer(signed, { expectedKeyId: 'release', publicKey: keys.publicKeyPem, requireSignature: true }), `${count} assets`)
        .toEqual({ valid: true, errors: [] })
    }
  })
})
