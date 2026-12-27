import { describe, expect, it } from 'vitest'
import { satisfiesNativeRendererVersionRange } from '../../src/compatibility/helpers'
import { normalizePackageSpecifier } from '../../src/target/core-specifiers'

describe('native compatibility semver and specifier normalization', () => {
  it('evaluates caret and gte semver ranges accurately including 0.y.z bounds', () => {
    expect(satisfiesNativeRendererVersionRange('1.0.0', '^1.5.0')).toBe(false)
    expect(satisfiesNativeRendererVersionRange('1.5.2', '^1.5.0')).toBe(true)
    expect(satisfiesNativeRendererVersionRange('2.0.0', '^1.5.0')).toBe(false)
    expect(satisfiesNativeRendererVersionRange('0.2.5', '^0.2.1')).toBe(true)
    expect(satisfiesNativeRendererVersionRange('0.3.0', '^0.2.1')).toBe(false)
    expect(satisfiesNativeRendererVersionRange('0.0.2', '^0.0.2')).toBe(true)
    expect(satisfiesNativeRendererVersionRange('0.0.3', '^0.0.2')).toBe(false)
    expect(satisfiesNativeRendererVersionRange('not-a-version', '^1.0.0')).toBe(false)
  })

  it('strips inline package versions from npm: specifiers during target isolation', () => {
    expect(normalizePackageSpecifier('npm:@quajs/renderer-web@0.2.1/qui')).toBe('@quajs/renderer-web')
    expect(normalizePackageSpecifier('npm:dexie@4.0.8/dist/dexie.mjs')).toBe('dexie')
    expect(normalizePackageSpecifier('\0/workspace/node_modules/@quajs/cocos-host/dist/index.js?commonjs-es-import')).toBe('@quajs/cocos-host')
  })
})
