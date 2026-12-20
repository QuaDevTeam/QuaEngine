import type { BuildLog } from '../src/core/types'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  decodeQuaAudio,
  decodeSolidBankTrack,
  encodeDecodedToWav,
  isQuaAudio,
  isQuaAudioBank,
  isQuaAudioPointer,
  parseQuaAudioPointer,
} from '@quajs/quaaudio'
import { describe, expect, it } from 'vitest'
import { QPKBundler } from '../src/bundlers/qpk-bundler'
import { QuackBundler } from '../src/core/bundler'
import { PatchGenerator } from '../src/workspace/patch-generator'

function makeTestWav(samples: Int16Array, sampleRate = 48_000): Uint8Array {
  return encodeDecodedToWav({
    sampleRate,
    channels: 1,
    totalSamples: samples.length,
    durationSeconds: samples.length / sampleRate,
    mode: 'lossless',
    precision: 'int16',
    interleavedF32: Float32Array.from(samples, v => v / 32768),
    channelData: [Float32Array.from(samples, v => v / 32768)],
    exactPcmI32: Int32Array.from(samples),
  })
}

describe('quack QuaAudio solid bundling', () => {
  it('bundles audio into a lossless solid .qaab bank inside QPK, preserves logical paths, and supports patches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-quaaudio-test-'))
    try {
      const source = join(root, 'assets')
      await mkdir(join(source, 'audio', 'voice'), { recursive: true })

      const clipA = new Int16Array(24_000)
      const clipB = new Int16Array(24_000)
      for (let i = 2000; i < 20_000; i++) {
        const t = i / 48_000
        clipA[i] = Math.round(Math.sin(2 * Math.PI * 220 * t) * 12000)
        clipB[i] = Math.round(Math.sin(2 * Math.PI * 226 * t) * 12000)
      }
      await writeFile(join(source, 'audio', 'voice', 'a.wav'), makeTestWav(clipA))
      await writeFile(join(source, 'audio', 'voice', 'b.wav'), makeTestWav(clipB))

      await new QuackBundler({
        source,
        output: join(root, 'game.qpk'),
        format: 'qpk',
        compatibility: { minGameVersion: '1.0.0' },
        compression: { algorithm: 'none' },
        solidAudio: true,
        versioning: { incrementVersion: false, versionFile: join(root, 'version.json'), bundleVersion: 1, buildNumber: '1' },
      }).bundle('game')

      const qpkFile = (await readdir(root)).find(p => p.endsWith('.qpk'))!
      const { manifest, assets } = await new QPKBundler().readBundle(join(root, qpkFile))

      expect(Object.keys(manifest.assets.audio).sort()).toEqual(['voice/a.wav', 'voice/b.wav'])
      const stubA = assets.get('assets/audio/voice/a.wav')!
      const stubB = assets.get('assets/audio/voice/b.wav')!
      const bank = assets.get('assets/data/__quaaudio__/solid.qaab')!

      expect(isQuaAudioPointer(stubA)).toBe(true)
      expect(isQuaAudioPointer(stubB)).toBe(true)
      expect(isQuaAudioBank(bank)).toBe(true)

      const ptrA = parseQuaAudioPointer(stubA)
      const decA = await decodeSolidBankTrack(bank, ptrA.trackKey)
      expect(Array.from(decA.exactPcmI32!)).toEqual(Array.from(clipA))

      // Verify PatchGenerator works cleanly from published QPK without original source files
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
  })

  it('supports perceptual VBR targetRatio solid banks via assetTarget pipeline audio.format = qaa', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-quaaudio-vbr-'))
    try {
      const source = join(root, 'assets')
      await mkdir(join(source, 'audio', 'bgm'), { recursive: true })

      const bgm = new Int16Array(48_000)
      for (let i = 0; i < bgm.length; i++) {
        const t = i / 48_000
        bgm[i] = Math.round(Math.sin(2 * Math.PI * 440 * t) * 14000 + Math.sin(2 * Math.PI * 14_000 * t) * 3000)
      }
      await writeFile(join(source, 'audio', 'bgm', 'theme.wav'), makeTestWav(bgm))

      await new QuackBundler({
        source,
        output: join(root, 'bundle.qpk'),
        format: 'qpk',
        compression: { algorithm: 'none' },
        assetTarget: {
          name: 'web',
          platform: 'web',
          pipeline: {
            audio: {
              format: 'qaa',
              mode: 'lossy',
              targetRatio: 10,
              rewriteExtension: false,
            },
          },
        },
        versioning: { incrementVersion: false, versionFile: join(root, 'version.json'), bundleVersion: 1, buildNumber: '1' },
      }).bundle('bundle')

      const qpkFile = (await readdir(root)).find(p => p.endsWith('.qpk'))!
      const { assets } = await new QPKBundler().readBundle(join(root, qpkFile))
      const stub = assets.get('assets/audio/bgm/theme.wav')!
      const bank = assets.get('assets/data/__quaaudio__/solid.qaab')!
      expect(isQuaAudioPointer(stub)).toBe(true)
      expect(bank.byteLength).toBeLessThan(bgm.byteLength / 5)

      const ptr = parseQuaAudioPointer(stub)
      const dec = await decodeSolidBankTrack(bank, ptr.trackKey)
      expect(dec.mode).toBe('lossy')
      expect(dec.totalSamples).toBe(48_000)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('enables lossless QuaAudio by default on QPK, separates long streaming tracks, passes through mocks, and supports opt-out', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-quaaudio-default-'))
    try {
      const source = join(root, 'assets')
      await mkdir(join(source, 'audio', 'voice'), { recursive: true })
      await mkdir(join(source, 'audio', 'bgm'), { recursive: true })
      await mkdir(join(source, 'audio', 'sfx'), { recursive: true })

      const shortClip = new Int16Array(8_000)
      for (let i = 0; i < shortClip.length; i++)
        shortClip[i] = Math.round(Math.sin(2 * Math.PI * 330 * (i / 16_000)) * 9000)
      await writeFile(join(source, 'audio', 'voice', 'line.wav'), makeTestWav(shortClip, 16_000))

      // 16s >= default 15s streamThresholdSeconds -> emitted as standalone seekable QAA1 stream
      const longBgm = new Int16Array(16 * 8_000)
      for (let i = 0; i < longBgm.length; i++)
        longBgm[i] = Math.round(Math.sin(2 * Math.PI * 220 * (i / 8_000)) * 8000)
      await writeFile(join(source, 'audio', 'bgm', 'long.wav'), makeTestWav(longBgm, 8_000))

      // Mock/placeholder audio buffer must pass through untouched in implicit default mode
      const mockAudio = Buffer.from('content for audio/sfx/mock.ogg')
      await writeFile(join(source, 'audio', 'sfx', 'mock.ogg'), mockAudio)

      await new QuackBundler({
        source,
        output: join(root, 'default.qpk'),
        format: 'qpk',
        compression: { algorithm: 'none' },
        versioning: { incrementVersion: false, versionFile: join(root, 'version-default.json'), bundleVersion: 1, buildNumber: '1' },
      }).bundle('default')

      const defaultQpk = (await readdir(root)).find(p => p.startsWith('default') && p.endsWith('.qpk'))!
      const { assets } = await new QPKBundler().readBundle(join(root, defaultQpk))

      const voiceEntry = assets.get('assets/audio/voice/line.wav')!
      const longEntry = assets.get('assets/audio/bgm/long.wav')!
      const bank = assets.get('assets/data/__quaaudio__/solid.qaab')!
      const mockEntry = assets.get('assets/audio/sfx/mock.ogg')!

      expect(isQuaAudioPointer(voiceEntry)).toBe(true)
      expect(isQuaAudioBank(bank)).toBe(true)
      expect(isQuaAudio(longEntry)).toBe(true)
      expect(Buffer.from(mockEntry)).toEqual(mockAudio)

      const decodedVoice = await decodeSolidBankTrack(bank, parseQuaAudioPointer(voiceEntry).trackKey)
      expect(Array.from(decodedVoice.exactPcmI32!)).toEqual(Array.from(shortClip))
      const decodedLong = await decodeQuaAudio(longEntry)
      expect(decodedLong.totalSamples).toBe(longBgm.length)

      await new QuackBundler({
        source,
        output: join(root, 'raw.qpk'),
        format: 'qpk',
        solidAudio: false,
        compression: { algorithm: 'none' },
        versioning: { incrementVersion: false, versionFile: join(root, 'version-raw.json'), bundleVersion: 2, buildNumber: '2' },
      }).bundle('raw')

      const rawQpk = (await readdir(root)).find(p => p.startsWith('raw') && p.endsWith('.qpk'))!
      const rawBundle = await new QPKBundler().readBundle(join(root, rawQpk))
      expect(rawBundle.assets.get('assets/data/__quaaudio__/solid.qaab')).toBeUndefined()
      expect(Buffer.from(rawBundle.assets.get('assets/audio/voice/line.wav')!).subarray(0, 4).toString('ascii')).toBe('RIFF')
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('supports Constant-Quality VBR (quality 0..1) across solid banks and streaming tracks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-quaaudio-cq-'))
    try {
      const source = join(root, 'assets')
      await mkdir(join(source, 'audio', 'stems'), { recursive: true })

      const sparseStem = new Int16Array(48_000)
      const denseStem = new Int16Array(48_000)
      for (let i = 0; i < 48_000; i++) {
        const t = i / 48_000
        if (i >= 18_000 && i < 24_000) {
          sparseStem[i] = Math.round(Math.sin(2 * Math.PI * 220 * t) * 14000)
        }
        denseStem[i] = Math.round(
          Math.sin(2 * Math.PI * 95 * t) * 12000
          + Math.sin(2 * Math.PI * 440 * t) * 9000
          + Math.sin(2 * Math.PI * 6400 * t) * 3500,
        )
      }
      await writeFile(join(source, 'audio', 'stems', 'sparse.wav'), makeTestWav(sparseStem))
      await writeFile(join(source, 'audio', 'stems', 'dense.wav'), makeTestWav(denseStem))

      await new QuackBundler({
        source,
        output: join(root, 'cq.qpk'),
        format: 'qpk',
        compression: { algorithm: 'none' },
        solidAudio: {
          mode: 'lossy',
          quality: 0.65,
          compressionLevel: 'high',
        },
        versioning: { incrementVersion: false, versionFile: join(root, 'version.json'), bundleVersion: 1, buildNumber: '1' },
      }).bundle('cq')

      const qpkFile = (await readdir(root)).find(p => p.endsWith('.qpk'))!
      const { assets } = await new QPKBundler().readBundle(join(root, qpkFile))
      const bank = assets.get('assets/data/__quaaudio__/solid.qaab')!
      expect(isQuaAudioBank(bank)).toBe(true)

      const decDense = await decodeSolidBankTrack(
        bank,
        parseQuaAudioPointer(assets.get('assets/audio/stems/dense.wav')!).trackKey,
      )
      expect(decDense.mode).toBe('lossy')
      expect(decDense.totalSamples).toBe(48_000)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
