import { describe, expect, it } from 'vitest'
import { deepMerge, flatten, padEnd, padStart, setPath, truncate, unflatten, validateLength } from '../src'

describe('@quajs/utils regressions', () => {
  it('round-trips flatten and unflatten with dot and regex-metacharacter separators', () => {
    const original = { a: { b: { c: 42 } }, x: 'hello' }
    expect(unflatten(flatten(original))).toEqual(original)
    expect(unflatten({ 'a$b.c$d': 7 }, '$')).toEqual({ a: { 'b.c': { d: 7 } } })
  })

  it('prevents prototype pollution in setPath and deepMerge', () => {
    const target: Record<string, unknown> = {}
    setPath(target, '__proto__.pollutedByUtils', true)
    setPath(target, 'constructor.prototype.pollutedByUtils', true)
    deepMerge(target, JSON.parse('{"__proto__":{"pollutedByMerge":true}}'))

    expect(({} as Record<string, unknown>).pollutedByUtils).toBeUndefined()
    expect(({} as Record<string, unknown>).pollutedByMerge).toBeUndefined()
  })

  it('handles zero and edge arguments in validateLength, truncate, padStart, and padEnd', () => {
    expect(validateLength('', 0, 0)).toBe(true)
    expect(validateLength('a', 0, 0)).toBe(false)
    expect(truncate('abcdef', 2)).toBe('..')
    expect(truncate('abcdef', 5)).toBe('ab...')
    expect(padStart('abc', 6, '')).toBe('abc')
    expect(padEnd('abc', 6, '')).toBe('abc')
  })
})
