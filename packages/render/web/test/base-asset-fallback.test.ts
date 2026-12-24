import type { AssetType, QuaAssets } from '@quajs/assets'
import { describe, expect, it } from 'vitest'
import { getAssetWithTargetPackages, getJSONWithTargetPackages } from '../src/assets'
import { loadFirstDynamicAssetMatch } from '../src/plugins/dynamic-2d-helpers'

/** Keys are `package:type/name`; `*` is the unscoped lookup. */
function createAssets(files: string[], failure?: Error): QuaAssets {
  const find = async (type: AssetType, name: string, options?: { targetPackageId?: string }) => {
    const key = `${options?.targetPackageId ?? '*'}:${type}/${name}`
    if (files.includes(key))
      return { id: key }
    throw failure ?? Object.assign(new Error(`Asset not found: ${key}`), { code: 'ASSET_NOT_FOUND' })
  }
  return { getAsset: find, getJSON: find } as unknown as QuaAssets
}

describe('package asset lookup', () => {
  it('uses the package copy first and falls back to the base game', async () => {
    const assets = createAssets(['pack:images/own.png', '*:images/own.png', '*:images/base.png'])
    await expect(getAssetWithTargetPackages(assets, 'images', 'own.png', ['pack'])).resolves.toEqual({ id: 'pack:images/own.png' })
    await expect(getAssetWithTargetPackages(assets, 'images', 'base.png', ['pack', 'other'])).resolves.toEqual({ id: '*:images/base.png' })
    await expect(getJSONWithTargetPackages(assets, 'images', 'base.png', 'pack')).resolves.toEqual({ id: '*:images/base.png' })
    await expect(getAssetWithTargetPackages(assets, 'images', 'missing.png', 'pack')).rejects.toMatchObject({ code: 'ASSET_NOT_FOUND' })
  })

  it('does not hide a package asset that failed to load', async () => {
    const assets = createAssets(['*:images/own.png'], new Error('Corrupt asset'))
    await expect(getAssetWithTargetPackages(assets, 'images', 'own.png', 'pack')).rejects.toThrow('Corrupt asset')
  })

  it('prefers a package model of any type over a base model', async () => {
    const assets = createAssets(['*:characters/hero.json', 'pack:data/hero.json'])
    await expect(loadFirstDynamicAssetMatch(assets, ['characters', 'data'], 'hero.json', ['pack'], 'Live2D'))
      .resolves
      .toEqual({ type: 'data', asset: { id: 'pack:data/hero.json' } })
  })
})
