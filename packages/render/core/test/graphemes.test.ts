import { afterEach, describe, expect, it, vi } from 'vitest'
import { splitGraphemes } from '../src'

const samples = [
  '',
  'Plain ASCII, twice.\r\nNew line\n\ttab',
  '日本語とカタカナ、ﾊﾟﾋﾟﾌﾟ half-width marks',
  'e\u0301a\u0308\u0323 decomposed か\u3099 が',
  '한국어 조합 \u1112\u1161\u11AB\u1100\u1173\u11AF',
  '👩‍💻👨‍👩‍👧‍👦❤️‍🔥 👍🏽👩🏾‍🚀 1️⃣#️⃣',
  '🇯🇵🇰🇷🇨 flags 🏴󠁧󠁢󠁳󠁣󠁴󠁿',
  'กำลังใจ ภาษาไทย ที่นี่',
  'שָׁלוֹם مُحَمَّد',
  '\u200Bzero\u200Bwidth\uFEFF\u00AD \u0301leading mark',
]

describe('splitGraphemes', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('matches Intl.Segmenter when the runtime has no Intl', () => {
    const expected = samples.map(splitGraphemes)
    vi.stubGlobal('Intl', undefined)
    expect(samples.map(splitGraphemes)).toEqual(expected)
  })

  it('keeps joined emoji, flags and accents whole', () => {
    vi.stubGlobal('Intl', undefined)
    expect(splitGraphemes('A👩‍💻🇯🇵e\u0301한')).toEqual(['A', '👩‍💻', '🇯🇵', 'e\u0301', '한'])
  })
})
