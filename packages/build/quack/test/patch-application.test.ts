import type { AssetRuntimeAdapter } from '@quajs/assets'
import type { BuildLog, BundleFormat, QuackPlugin } from '../src/core/types'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QuackBundler } from '../src/core/bundler'
import { PatchGenerator } from '../src/workspace/patch-generator'

const VERSION_1 = {
  'data/keep.json': '{"keep":true}',
  'data/removed.json': '{}',
  'data/config.json': '{"level":1}',
  'images/en/title.svg': '<svg>Harbor</svg>',
  'images/ja/title.svg': '<svg>港</svg>',
  'images/en/credits.ja.svg': '<svg>credits 1</svg>',
  'scripts/intro.qs': 'Narrator: Cast your line.\n',
}
const VERSION_2 = {
  'data/keep.json': '{"keep":true}',
  'data/config.json': '{"level":2}',
  'data/chapter/config.json': '{"level":20}',
  'images/en/title.svg': '<svg>Harbor</svg>',
  'images/ja/title.svg': '<svg>みなと</svg>',
  'images/fr/title.svg': '<svg>Port</svg>',
  'images/en/credits.ja.svg': '<svg>credits 2</svg>',
  'scripts/intro.qs': 'Narrator: The sea is calm.\n',
}

/** Published bytes differ from the source file, as after image optimization. */
const stampPlugin: QuackPlugin = {
  name: 'stamp',
  async processAsset(context) {
    if (context.asset.relativePath.endsWith('.json'))
      context.buffer = Buffer.concat([context.buffer, Buffer.from('\n')])
  },
}

describe('patches built by Quack and applied by QuaAssets', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'quack-patch-application-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  describe.each<BundleFormat>(['zip', 'qpk'])('%s', (format) => {
    it('turns version 1 into exactly what loading version 2 gives', async () => {
      const from = await buildBundle(VERSION_1, 1, format)
      const to = await buildBundle(VERSION_2, 2, format)
      const patch = join(root, `update.${format}`)
      await new PatchGenerator(root).generatePatch({ fromVersion: 1, toVersion: 2, fromBuildLog: from, toBuildLog: to, output: patch, format })

      const patched = await createAssets()
      await patched.assets.loadBundle(from.bundlePath)
      await expect(patched.assets.previewPatch(patch, 'game')).resolves.toMatchObject({ valid: true, fromVersion: 1, toVersion: 2 })
      await expect(patched.assets.applyPatch(patch, 'game')).resolves.toEqual({
        success: true,
        changes: { added: 2, modified: 4, deleted: 1 },
        errors: [],
      })

      const direct = await createAssets()
      await direct.assets.loadBundle(to.bundlePath)
      expect(await describeBundle(patched.storage)).toEqual(await describeBundle(direct.storage))
      expect(await patched.assets.getText('data', 'data/chapter/config.json')).toBe('{"level":20}\n')
      expect(await patched.assets.getText('images', 'title.svg', { locale: 'ja' })).toBe('<svg>みなと</svg>')
      expect(await patched.assets.getText('images', 'title.svg', { locale: 'fr' })).toBe('<svg>Port</svg>')
      expect(patched.assets.getBundleStatus('game')?.version).toBe(2)
    })

    it('applies a chain of patches, including one that only deletes', async () => {
      const logs = [
        await buildBundle({ 'data/a.json': '1', 'data/b.json': '1' }, 1, format),
        await buildBundle({ 'data/a.json': '2', 'data/b.json': '1' }, 2, format),
        await buildBundle({ 'data/a.json': '2' }, 3, format),
      ]
      const { assets, storage } = await createAssets()
      await assets.loadBundle(logs[0]!.bundlePath)
      for (const [index, toBuildLog] of logs.slice(1).entries()) {
        const fromVersion = index + 1
        const output = join(root, `${fromVersion}.${format}`)
        await new PatchGenerator(root).generatePatch({ fromVersion, toVersion: fromVersion + 1, fromBuildLog: logs[index]!, toBuildLog, output, format })
        await expect(assets.applyPatch(output, 'game')).resolves.toMatchObject({ success: true })
      }
      expect((await describeBundle(storage)).assets.map(asset => asset.path)).toEqual(['data/a.json'])
      expect(await assets.getText('data', 'a.json')).toBe('2\n')
    })

    it('patches one bundle of a workspace', async () => {
      const from = await buildWorkspace(VERSION_1, 1, format)
      const to = await buildWorkspace(VERSION_2, 2, format)
      const generator = new PatchGenerator(join(root, 'workspace'), true)
      const logs = await generator.getWorkspaceBundleBuildLogs('game', 1, 2)
      const patch = join(root, `workspace-update.${format}`)
      await generator.generateWorkspaceBundlePatch({
        bundleName: 'game',
        fromVersion: 1,
        toVersion: 2,
        fromBuildLog: logs.fromBuildLog!,
        toBuildLog: logs.toBuildLog!,
        output: patch,
        format,
        workspaceIndex: to.index,
      })

      const patched = await createAssets()
      await patched.assets.loadBundle(from.path)
      await expect(patched.assets.applyPatch(patch, 'game')).resolves.toMatchObject({ success: true, errors: [] })
      const direct = await createAssets()
      await direct.assets.loadBundle(to.path)
      expect(await describeBundle(patched.storage)).toEqual(await describeBundle(direct.storage))
    })
  })

  it('stops when the published bytes of a changed asset are gone', async () => {
    const from = await buildBundle(VERSION_1, 1, 'qpk')
    const to = await buildBundle(VERSION_2, 2, 'qpk')
    await rm(to.bundlePath)
    await expect(new PatchGenerator(root).generatePatch({
      fromVersion: 1,
      toVersion: 2,
      fromBuildLog: from,
      toBuildLog: to,
      output: join(root, 'update.qpk'),
      format: 'qpk',
    })).rejects.toThrow('its bundle was not found')
  })

  async function writeSource(files: Record<string, string>, name: string): Promise<string> {
    const source = join(root, name)
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(source, path)), { recursive: true })
      await writeFile(join(source, path), content)
    }
    return source
  }

  /** The source is removed after the build: patches must come from what was published. */
  async function buildBundle(files: Record<string, string>, bundleVersion: number, format: BundleFormat): Promise<BuildLog> {
    const source = await writeSource(files, `source-${bundleVersion}`)
    await new QuackBundler({
      source,
      projectConfig: false,
      output: join(root, `game.${format}`),
      format,
      compression: { algorithm: format === 'zip' ? 'deflate' : 'none' },
      compatibility: { minGameVersion: '1.0.0' },
      versioning: { bundleVersion, buildNumber: `build-${bundleVersion}` },
      plugins: [stampPlugin],
    }).bundle('game')
    await rm(source, { recursive: true })
    return JSON.parse(await readFile(join(root, '.quack-logs', `build-${bundleVersion}.json`), 'utf8'))
  }

  async function buildWorkspace(files: Record<string, string>, bundleVersion: number, format: BundleFormat) {
    const output = join(root, 'workspace')
    const source = await writeSource(files, `workspace-source-${bundleVersion}`)
    await mkdir(output, { recursive: true })
    await new QuackBundler({
      projectConfig: false,
      workspace: {
        name: 'story',
        version: '1.0.0',
        output,
        globalSettings: {
          compatibility: { minGameVersion: '1.0.0' },
          versioning: { bundleVersion, buildNumber: `workspace-${bundleVersion}` },
        },
        bundles: [{ name: 'game', source, format, priority: 1, loadTrigger: 'immediate' }],
      },
    }).bundleWorkspace()
    const index = JSON.parse(await readFile(join(output, 'workspace-index.json'), 'utf8'))
    expect(await readdir(output)).toContain(index.bundles.game.latestBundle.filename)
    return { index, path: join(output, index.bundles.game.latestBundle.filename) }
  }
})

async function createAssets(): Promise<{ assets: QuaAssets, storage: MemoryAssetStorage }> {
  const storage = new MemoryAssetStorage()
  const adapter: AssetRuntimeAdapter = {
    name: 'patch-application-test',
    storage,
    fetcher: { fetchBytes: async url => new Uint8Array(await readFile(url)) },
    crypto: { sha256: async data => createHash('sha256').update(data).digest('hex') },
  }
  const assets = new QuaAssets({ adapter, appVersion: '1.0.0' })
  await assets.initialize()
  return { assets, storage }
}

/** Everything a game can observe about the active bundle, without load times. */
async function describeBundle(storage: MemoryAssetStorage) {
  const bundle = (await storage.getBundle('game'))!
  const assets = await storage.findAssets({ bundleName: 'game', bundleVersionKey: bundle.versionKey })
  return {
    versionKey: bundle.versionKey,
    version: bundle.manifest.version,
    bundleVersion: bundle.manifest.bundleVersion,
    merkleRoot: bundle.manifest.merkleRoot,
    locales: [...bundle.manifest.locales].sort(),
    assetCount: bundle.assetCount,
    assets: assets
      .map(({ id, type, name, locale, path, hash, mimeType, size, mediaMetadata, data }) => ({ id, type, name, locale, path, hash, mimeType, size, mediaMetadata, text: new TextDecoder().decode(data) }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  }
}
