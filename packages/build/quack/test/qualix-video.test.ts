import type { BuildLog } from '../src/core/types'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isQuaLix, QLX_MIME_TYPE } from '@quajs/qualix/header'
import { resolveQuaLixCliBinary } from '@quajs/qualix/quack'
import { describe, expect, it } from 'vitest'
import { MediaMetadataExtractor } from '../src/assets/media-extractor'
import { QPKBundler } from '../src/bundlers/qpk-bundler'
import { QuackBundler } from '../src/core/bundler'
import { PatchGenerator } from '../src/workspace/patch-generator'

const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const DEMO_MOTION_MP4 = resolve(TEST_DIR, '../../../../demo/assets/video/qa-media/motion.mp4')

describe('quack QuaLix default QPK video bundling', () => {
  it('transcodes silent video to QLX v8 by default in QPK while preserving logical paths and patches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-qualix-default-'))
    try {
      const source = join(root, 'assets')
      await mkdir(join(source, 'video', 'opening'), { recursive: true })
      const cli = await resolveQuaLixCliBinary()

      if (existsSync(DEMO_MOTION_MP4)) {
        await copyFile(DEMO_MOTION_MP4, join(source, 'video', 'opening', 'motion.mp4'))
      }
      else {
        const raw = join(root, 'synth.raw')
        execFileSync(cli, ['synth', raw, '32', '24', '6', 'srgb8', 'ui'])
        execFileSync(cli, ['encode-raw', raw, join(source, 'video', 'opening', 'motion.qlx'), '32', '24', '24', 'srgb8', '6', '0', 'fast'])
      }

      const fileName = existsSync(DEMO_MOTION_MP4) ? 'opening/motion.mp4' : 'opening/motion.qlx'

      await new QuackBundler({
        source,
        output: join(root, 'game.qpk'),
        format: 'qpk',
        compatibility: { minGameVersion: '1.0.0' },
        compression: { algorithm: 'none' },
        versioning: { incrementVersion: false, versionFile: join(root, 'version.json'), bundleVersion: 1, buildNumber: '1' },
      }).bundle('game')

      const qpkFile = (await readdir(root)).find(p => p.endsWith('.qpk'))!
      const { manifest, assets } = await new QPKBundler().readBundle(join(root, qpkFile))

      expect(Object.keys(manifest.assets.video)).toEqual([fileName])
      const entry = manifest.assets.video[fileName]!
      expect(entry.mimeType).toBe(QLX_MIME_TYPE)
      expect(entry.mediaMetadata?.codec).toBe('qlx')
      expect(entry.mediaMetadata?.format).toBe('QLX')

      const qpkVideoBytes = assets.get(`assets/video/${fileName}`)!
      expect(isQuaLix(qpkVideoBytes)).toBe(true)

      await rm(source, { recursive: true })
      const toBuildLog: BuildLog = JSON.parse(await readFile(join(root, '.quack-logs', '1.json'), 'utf8'))
      const patchPath = join(root, 'patch.qpk')
      await new PatchGenerator(root).generatePatch({
        fromVersion: 0,
        toVersion: 1,
        fromBuildLog: { ...toBuildLog, assets: {}, bundleVersion: 0 },
        toBuildLog,
        output: patchPath,
        format: 'qpk',
      })
      expect((await new QPKBundler().readBundle(patchPath)).assets).toEqual(assets)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)

  it('supports qualixVideo: false opt-out and inspects .qlx v8 headers directly', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-qualix-optout-'))
    try {
      const cli = await resolveQuaLixCliBinary()
      const raw = join(root, 'probe.raw')
      const qlxPath = join(root, 'probe.qlx')
      execFileSync(cli, ['synth', raw, '40', '28', '8', 'srgb8', 'ui'])
      execFileSync(cli, ['encode-raw', raw, qlxPath, '40', '28', '24', 'srgb8', '4', '0', 'fast'])

      const extracted = await new MediaMetadataExtractor().extractMetadata(qlxPath)
      expect(extracted).toMatchObject({
        width: 40,
        height: 28,
        format: 'QLX',
        codec: 'qlx',
        frameRate: 24,
        hasAudio: false,
      })

      const source = join(root, 'assets')
      await mkdir(join(source, 'video'), { recursive: true })
      if (existsSync(DEMO_MOTION_MP4)) {
        const original = await readFile(DEMO_MOTION_MP4)
        await writeFile(join(source, 'video', 'clip.mp4'), original)

        await new QuackBundler({
          source,
          output: join(root, 'raw.qpk'),
          format: 'qpk',
          qualixVideo: false,
          compatibility: { minGameVersion: '1.0.0' },
          compression: { algorithm: 'none' },
          versioning: { incrementVersion: false, versionFile: join(root, 'version.json'), bundleVersion: 1, buildNumber: '1' },
        }).bundle('raw')

        const qpkFile = (await readdir(root)).find(p => p.endsWith('.qpk'))!
        const { assets } = await new QPKBundler().readBundle(join(root, qpkFile))
        expect(isQuaLix(assets.get('assets/video/clip.mp4')!)).toBe(false)
        expect(assets.get('assets/video/clip.mp4')).toEqual(original)
      }
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)
})
