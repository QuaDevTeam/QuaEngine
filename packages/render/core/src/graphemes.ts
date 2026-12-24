// Extended grapheme clusters for engines without Intl.Segmenter, such as Hermes and QuickJS.
// Follows UAX #29 except for prepended marks and Indic conjuncts, which split more finely.
const EXTEND = String.raw`[\u200D\u200C\p{M}\p{Emoji_Modifier}\u0E33\u0EB3\uFF9E\uFF9F\u{E0020}-\u{E007F}]`
const CLUSTER = new RegExp([
  String.raw`\r\n`,
  // Controls never combine. Joiners and tag characters are format characters that do.
  String.raw`(?![\u200D\u200C\u{E0020}-\u{E007F}])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]`,
  `(?:${[
    // Flags are pairs of regional indicators.
    String.raw`[\u{1F1E6}-\u{1F1FF}]{2}`,
    // Hangul syllables, precomposed or built from jamo.
    String.raw`[\u1100-\u115F\uA960-\uA97C]*(?:[\uAC00-\uD7A3]|[\u1160-\u11A7\uD7B0-\uD7C6]+)[\u11A8-\u11FF\uD7CB-\uD7FB]*`,
    // Emoji joined by zero-width joiners.
    String.raw`\p{Extended_Pictographic}(?:${EXTEND}*\u200D\p{Extended_Pictographic})*`,
    '.',
  ].join('|')})${EXTEND}*`,
].join('|'), 'gsu')

interface GraphemeSegmenter {
  segment: (text: string) => Iterable<{ segment: string }>
}

/** Splits text into user-perceived characters, so reveals never show half an emoji or accent. */
export function splitGraphemes(text: string): string[] {
  const Segmenter = (globalThis.Intl as { Segmenter?: new () => GraphemeSegmenter } | undefined)?.Segmenter
  return Segmenter
    ? Array.from(new Segmenter().segment(text), part => part.segment)
    : text.match(CLUSTER) ?? []
}
