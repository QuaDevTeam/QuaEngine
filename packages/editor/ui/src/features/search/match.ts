/** Character ranges to emphasize: a contiguous match first, then the fuzzy subsequence. */
export function matchRanges(text: string, query: string): [number, number][] {
  const needle = query.trim().toLocaleLowerCase()
  const value = text.toLocaleLowerCase()
  // Case folding can change length; never highlight the wrong characters.
  if (!needle || value.length !== text.length)
    return []
  const start = value.indexOf(needle)
  if (start >= 0)
    return [[start, start + needle.length]]
  const ranges: [number, number][] = []
  let cursor = 0
  for (const character of needle) {
    const index = value.indexOf(character, cursor)
    if (index < 0)
      return []
    const last = ranges.at(-1)
    if (last?.[1] === index)
      last[1]++
    else ranges.push([index, index + 1])
    cursor = index + 1
  }
  return ranges
}

/** Match commands by words in any order, so “预览 停止” and “stop prev” both work. */
export function textScore(text: string, query: string): number {
  const value = text.toLocaleLowerCase()
  let score = 0
  for (const word of query.trim().toLocaleLowerCase().split(/\s+/u)) {
    const index = value.indexOf(word)
    if (index < 0)
      return -1
    score += index === 0 ? 100 : 50 - Math.min(40, index)
  }
  return score
}
