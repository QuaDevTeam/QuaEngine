import type { DirectorLineItem, TakeRecord } from '../src/contracts.js'
import { describe, expect, it } from 'vitest'
import { duplicateIds, exportOutdated, matchesTake, needsUpdate, preferredTake, publishedAudio } from '../src/editor/matching.js'

const identity = { chapter_id: 'harbor', line_id: 'call-opt0', speaker: '神代凛（電話）', content_hash: 'v2' }
const old = { ...identity, take_id: 'old', content_hash: 'v1', pinned: true, qc_status: 'green' } as TakeRecord
const current = { ...identity, take_id: 'new', pinned: false, qc_status: 'yellow' } as TakeRecord
const line = { ...identity, takes: [old], pinned_take: old } as DirectorLineItem

describe('voice studio script matching', () => {
  it('retains the historical take for audition, irrespective of QC', () => {
    expect(needsUpdate(line)).toBe(true)
    expect(preferredTake(line)).toBe(old)
    expect(matchesTake(line, old)).toBe(false)
    expect(needsUpdate({ ...line, takes: [], pinned_take: null })).toBe(false)
    expect(needsUpdate({ ...line, pinned_take: null })).toBe(true)
  })

  it('prefers a new candidate but requires an explicit replacement of a stale pin', () => {
    const refreshed = { ...line, takes: [old, current] }
    expect(preferredTake(refreshed)).toBe(current)
    expect(needsUpdate(refreshed)).toBe(true)
    expect(needsUpdate({ ...refreshed, pinned_take: null })).toBe(false)
    expect(needsUpdate({ ...refreshed, pinned_take: current })).toBe(false)
  })

  it('checks exported audio even without a local take database and flags new pins for export', () => {
    const asset = 'voice/ja/call-opt0.mp3'
    const exported = { ...line, takes: [], pinned_take: null, existing_play_voice: asset, published_take: { ...current, asset } }
    expect(publishedAudio(exported)?.asset).toBe('assets/audio/voice/ja/call-opt0.mp3')
    for (const invalid of ['../../outside.mp3', 'C:/outside.mp3', '/outside.mp3', 'voice/ja/card.json'])
      expect(publishedAudio({ ...exported, published_take: { ...current, asset: invalid } })).toBeUndefined()
    expect(needsUpdate(exported)).toBe(false)
    expect(needsUpdate({ ...exported, content_hash: 'revised' })).toBe(true)
    expect(needsUpdate({ ...exported, existing_play_voice: 'voice/ja/call-opt1.mp3' })).toBe(true)
    const replaced = { ...exported, pinned_take: { ...current, take_id: 'alternate' } }
    expect(needsUpdate(replaced)).toBe(false)
    expect(exportOutdated(replaced)).toBe(true)
    expect(exportOutdated({ ...exported, pinned_take: current })).toBe(false)
  })

  it('matches a stable anchor after insertion and rejects a different branch, speaker, chapter or missing hash', () => {
    const moved = { ...line, line_number: 70 }
    expect(matchesTake(moved, current)).toBe(true)
    for (const change of [{ speaker: 'マーラ' }, { chapter_id: 'beach' }, { line_id: 'call-opt1' }])
      expect(matchesTake(moved, { ...current, ...change })).toBe(false)
    expect(matchesTake({ ...line, content_hash: '' }, { ...current, content_hash: '' })).toBe(false)
    expect(duplicateIds([line, moved, { ...line, line_id: 'call-opt1' }])).toEqual(new Set(['call-opt0']))
  })
})
