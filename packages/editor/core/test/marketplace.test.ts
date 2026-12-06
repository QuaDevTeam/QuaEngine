import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isExactPackageVersion,
  isNpmPackageName,
  parsePluginMetadata,
} from '../src/plugins/marketplace'
import { declaredPlugin, validateEntrypoints } from '../src/plugins/package'

describe('plugin package metadata', () => {
  const metadata = (extension: unknown) =>
    parsePluginMetadata('@acme/qua-plugin', { quajs: { extension } })
  const base = { schemaVersion: 1, id: 'acme.plugin', title: 'Plugin' }
  it('accepts runtime, devtools and combined packages without importing source', () => {
    for (const features of [
      { runtime: { entry: '.' } },
      { devtools: { apiVersion: 1, entry: './dist/editor.js' } },
      {
        runtime: { entry: './dist/runtime.js' },
        devtools: {
          apiVersion: 1,
          entry: './dist/editor.js',
          indexer: './dist/indexer.mjs',
          style: './dist/style.css',
        },
      },
    ]) {
      expect(metadata({ ...base, ...features })).toMatchObject(features)
    }
    expect(
      parsePluginMetadata('@quajs/character', { quajs: { type: 'feature' } })
        ?.runtime
        ?.entry,
    ).toBe('.')
    expect(
      parsePluginMetadata('@quajs/web-core', { quajs: { type: 'core' } }),
    ).toBeUndefined()
  })
  it('rejects traversal, URLs, unsupported schema, malformed capabilities and empty plugins', () => {
    for (const entry of [
      '../editor.js',
      './dist/../editor.js',
      '/tmp/editor.js',
      'https://example.com/x.js',
      './node_modules/link/../../x.js',
    ]) {
      expect(() =>
        metadata({ ...base, devtools: { apiVersion: 1, entry } }),
      ).toThrow()
    }
    for (const extension of [
      true,
      {},
      base,
      { ...base, schemaVersion: 2, runtime: { entry: '.' } },
      { ...base, runtime: { entry: '.' }, devtools: 'invalid' },
    ])
      expect(() => metadata(extension)).toThrow()
  })
  it('only permits a package identity and exact version, never install flags or URLs', () => {
    for (const name of [
      '--global',
      'https://example.com/x',
      'file:../../x',
      '@acme/plugin@latest',
      'a;touch x',
      'a$(whoami)',
    ])
      expect(isNpmPackageName(name)).toBe(false)
    for (const version of ['latest', '^1.0.0', '1.0', '1.0.0 --global'])
      expect(isExactPackageVersion(version)).toBe(false)
    expect(isExactPackageVersion('1.0.0-beta.1+build.1')).toBe(true)
  })
  it('validates official live2d and spine plugin manifests and standalone devtools bundles', () => {
    const repoRoot = resolve(import.meta.dirname, '../../../..')
    for (const pluginDir of ['packages/plugins/live2d', 'packages/plugins/spine']) {
      const root = resolve(repoRoot, pluginDir)
      const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as Record<string, unknown>
      const declared = declaredPlugin(String(manifest.name), manifest)
      expect(declared.devtools?.apiVersion).toBe(1)
      expect(declared.devtools?.entry).toBe('./dist/editor.js')
      expect(declared.devtools?.indexer).toBe('./dist/indexer.js')
      expect(declared.devtools?.style).toBe('./dist/editor.css')

      const files = new Set<string>([
        'dist/index.js',
        'dist/editor.js',
        'dist/indexer.js',
        'dist/editor.css',
      ])
      for (const rel of files)
        expect(existsSync(resolve(root, rel)), `${pluginDir}/${rel} missing`).toBe(true)
      validateEntrypoints(manifest, files, String(manifest.name))

      for (const rel of ['dist/editor.js', 'dist/indexer.js']) {
        const js = readFileSync(resolve(root, rel), 'utf8')
        expect(js).not.toMatch(/\bchild_process\b|\bnode:vm\b|\beval\s*\(|\bnew\s+Function\s*\(/)
        expect(js).not.toMatch(/\.npmrc|\.ssh|AWS_SECRET_ACCESS_KEY|NPM_TOKEN|id_rsa/)
        // Devtools bundles loaded over qua-plugin:// must not retain unbundled bare imports.
        expect(js).not.toMatch(/^\s*import\s[^\n'"]*from\s*['"][^./]/m)
      }
    }
  })
})
