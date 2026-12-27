import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { QPKBundler } from '../src/bundlers/qpk-bundler'
import { defineConfig } from '../src/core/bundler'
import { readQpkSummary } from '../src/qpk-reader'
import { computeAssetMerkleRoot } from '../src/security/merkle'
import { generateP384KeyPair, signQpkFile, verifyQpkFile } from '../src/security/signature'
import { WorkspaceManager } from '../src/workspace/workspace'

describe('quack review regressions', () => {
  it('loads wrapped defineConfig({ workspace }) configurations produced by workspace:init', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-ws-unwrap-'))
    try {
      await mkdir(join(root, 'assets/core'), { recursive: true })
      const sample = defineConfig({
        name: 'WrappedWorkspace',
        version: '1.0.0',
        bundles: [
          {
            name: 'core',
            source: './assets/core',
            format: 'qpk',
            solidAudio: false,
            qualixVideo: false,
          },
        ],
        output: join(root, 'dist'),
      })
      const manager = new WorkspaceManager(root)
      const loaded = await manager.loadConfig({ workspace: sample })
      expect(loaded.name).toBe('WrappedWorkspace')
      const bundleConfig = manager.createBundleConfig('core')
      expect(bundleConfig.solidAudio).toBe(false)
      expect(bundleConfig.qualixVideo).toBe(false)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('preserves LZMA manifest compression when signing a QPK file and verifies multi-locale single-file assets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'quack-sign-lzma-'))
    try {
      const dataFile = join(root, 'note.json')
      const payload = Buffer.from('{"hello":"world"}', 'utf8')
      await writeFile(dataFile, payload)
      const hash = (await import('node:crypto')).createHash('sha256').update(payload).digest('hex')
      const asset = {
        name: 'note.json',
        path: 'data/note.json',
        relativePath: 'data/note.json',
        size: payload.length,
        hash,
        type: 'data' as const,
        locales: ['default', 'en-us'],
        mtime: 1,
        content: payload,
        variants: {
          'default': {
            locale: 'default',
            path: 'data/note.json',
            relativePath: 'data/note.json',
            size: payload.length,
            hash,
          },
          'en-us': {
            locale: 'en-us',
            path: 'data/note.json',
            relativePath: 'data/note.json',
            size: payload.length,
            hash,
          },
        },
      }
      const merkleRoot = computeAssetMerkleRoot([asset])
      const manifest = {
        name: 'dlc',
        version: '1.0.0',
        bundler: 'quack',
        created: new Date().toISOString(),
        createdAt: Date.now(),
        format: 'qpk' as const,
        bundleVersion: 1,
        compression: { algorithm: 'lzma' as const, level: 3 },
        encryption: { enabled: false, algorithm: 'none' as const },
        locales: ['default', 'en-us'],
        defaultLocale: 'default',
        merkleRoot,
        assets: {
          images: {},
          characters: {},
          audio: {},
          video: {},
          fonts: {},
          scripts: {},
          data: { 'note.json': asset },
        },
        totalSize: payload.length,
        totalFiles: 1,
        runtimePackage: {
          id: 'dlc.test',
          version: '1.0.0',
          compatibility: { minGameVersion: '0.1.0' },
          integrity: { algorithm: 'sha256' as const, hash: merkleRoot },
        },
      }

      const qpkPath = join(root, 'dlc.qpk')
      const bundler = new QPKBundler()
      await bundler.createBundle([{ ...asset, path: dataFile }], manifest, qpkPath, {
        compress: true,
        encrypt: false,
        compressionLevel: 3,
      })

      const { privateKeyPem, publicKeyPem } = generateP384KeyPair()
      await signQpkFile(qpkPath, { keyId: 'test-key', privateKey: privateKeyPem })

      const summary = await readQpkSummary(qpkPath)
      expect(summary.header.compressed).toBe(true)

      const verified = await verifyQpkFile(qpkPath, {
        expectedKeyId: 'test-key',
        publicKey: publicKeyPem,
        requireSignature: true,
      })
      expect(verified).toEqual({ valid: true, errors: [] })
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
