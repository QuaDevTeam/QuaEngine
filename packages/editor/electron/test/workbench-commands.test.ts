import { describe, expect, it } from 'vitest'
import { NavigationHistory } from '../../ui/src/app/documents/history'
import { matchRanges, textScore } from '../../ui/src/features/search/match'
import { keyLabel, matchesKey } from '../../ui/src/workbench/keys'

function press(key: string, modifiers: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}, code = '') {
  return { key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...modifiers }
}

describe('workbench keys', () => {
  it('maps Mod to the platform modifier and requires exact modifiers', () => {
    expect(matchesKey('Mod+B', press('b', { metaKey: true }), true)).toBe(true)
    // Control+B moves the caret in macOS text fields.
    expect(matchesKey('Mod+B', press('b', { ctrlKey: true }), true)).toBe(false)
    expect(matchesKey('Mod+B', press('b', { ctrlKey: true }), false)).toBe(true)
    expect(matchesKey('Mod+P', press('P', { metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(matchesKey('Mod+Shift+P', press('P', { metaKey: true, shiftKey: true }), true)).toBe(true)
  })

  it('uses physical keys where a modifier changes the character', () => {
    expect(matchesKey('Mod+Alt+B', press('∫', { metaKey: true, altKey: true }, 'KeyB'), true)).toBe(true)
    expect(matchesKey('Ctrl+Shift+-', press('_', { ctrlKey: true, shiftKey: true }, 'Minus'), true)).toBe(true)
    expect(matchesKey('Ctrl+`', press('·', { ctrlKey: true }, 'Backquote'), true)).toBe(true)
  })

  it('labels chords in each platform\'s own form', () => {
    expect(keyLabel('Mod+Shift+P', true)).toBe('⇧⌘P')
    expect(keyLabel('Mod+Shift+P', false)).toBe('Ctrl+Shift+P')
    expect(keyLabel('Alt+Left', false)).toBe('Alt+←')
  })
})

describe('navigation history', () => {
  it('merges nearby positions, moves both ways and drops the abandoned branch', () => {
    const history = new NavigationHistory()
    history.visit({ path: 'a.qs', line: 1, column: 1 })
    history.visit({ path: 'a.qs', line: 4, column: 2 })
    expect(history.canGoBack).toBe(false)
    history.visit({ path: 'a.qs', line: 80, column: 1 })
    history.visit({ path: 'b.qs', line: 1, column: 1 })
    expect(history.go(-1)).toMatchObject({ path: 'a.qs', line: 80 })
    expect(history.go(-1)).toMatchObject({ path: 'a.qs', line: 4 })
    expect(history.go(1)).toMatchObject({ line: 80 })
    history.visit({ path: 'c.qs', line: 1, column: 1 })
    expect(history.canGoForward).toBe(false)
  })

  it('follows renamed folders and forgets deleted files', () => {
    const history = new NavigationHistory()
    for (const path of ['old/a.qs', 'gone.qs', 'b.qs']) history.visit({ path, line: 1, column: 1 })
    history.rename('old', 'new')
    history.remove('gone.qs')
    expect(history.go(-1)?.path).toBe('new/a.qs')
    expect(history.go(1)?.path).toBe('b.qs')
  })
})

describe('quick open matching', () => {
  it('highlights contiguous text first, then the fuzzy subsequence', () => {
    expect(matchRanges('chapter-01.qs', 'TER')).toEqual([[4, 7]])
    expect(matchRanges('chapter-01.qs', 'c01')).toEqual([[0, 1], [8, 10]])
    expect(matchRanges('chapter.qs', 'xyz')).toEqual([])
  })

  it('matches command words in any order', () => {
    expect(textScore('停止预览 预览 stop', '预览 stop')).toBeGreaterThan(0)
    expect(textScore('停止预览 预览 stop', '保存')).toBe(-1)
  })
})
