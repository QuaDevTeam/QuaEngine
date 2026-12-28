import { describe, expect, it } from 'vitest'
import { effectiveAssetKind, isPairedModelJsonPath, isServableAssetEntry } from '../src/index.js'

describe('model asset admission', () => {
  const entries = ['assets/hero.atlas', 'assets/face.MOC3', 'assets/rig.skel'].map(path => ({ path }))

  it('requires a matching model stem in the same directory for generic JSON', () => {
    for (const path of ['assets/hero.json', 'assets/face.JSON', 'assets/rig.json']) {
      expect(isPairedModelJsonPath(path, entries)).toBe(true)
      expect(effectiveAssetKind({ path, kind: 'document' }, entries)).toBe('model')
    }
    for (const path of ['package.json', 'qua.project.json', 'hero.json', 'assets/config.json', 'assets/nested/hero.json']) {
      const entry = { path, kind: 'document' as const, size: 32 }
      expect(effectiveAssetKind(entry, entries)).toBe('document')
      expect(isServableAssetEntry(entry, entries)).toBe(false)
    }
  })

  it('applies the preview budget to binary models, model manifests and paired documents', () => {
    const size = 64 * 1024 * 1024
    for (const entry of [
      { path: 'assets/rig.skel', kind: 'model' },
      { path: 'assets/face.model3.json', kind: 'document' },
      { path: 'assets/hero.json', kind: 'document' },
    ] as const) {
      expect(isServableAssetEntry({ ...entry, size }, entries)).toBe(true)
      expect(isServableAssetEntry({ ...entry, size: size + 1 }, entries)).toBe(false)
    }
    expect(isServableAssetEntry({ path: 'movie.mp4', kind: 'video', size: size * 2 }, entries)).toBe(true)
  })
})
