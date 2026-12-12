import type { DirectorLineItem, TakeRecord } from '../contracts.js'

// A pin is a director's choice, not evidence that the recorded text is current.
export function matchesTake(line: DirectorLineItem, take?: TakeRecord | null): take is TakeRecord {
  return Boolean(take && line.content_hash && line.content_hash === take.content_hash
    && line.line_id === take.line_id && line.chapter_id === take.chapter_id && line.speaker === take.speaker)
}

export function preferredTake(line: DirectorLineItem): TakeRecord | undefined {
  const pin = line.pinned_take
  if (matchesTake(line, pin))
    return pin
  return line.takes.find(t => matchesTake(line, t)) ?? pin ?? line.takes[0]
}

export function exportOutdated(line: DirectorLineItem): boolean {
  const receipt = line.published_take
  return Boolean(receipt && (receipt.asset !== line.existing_play_voice
    || !receipt.content_hash || line.content_hash !== receipt.content_hash
    || line.speaker !== receipt.speaker || line.chapter_id !== receipt.chapter_id
    || (line.pinned_take && receipt.take_id !== line.pinned_take.take_id)))
}

export function needsUpdate(line: DirectorLineItem): boolean {
  if (line.pinned_take)
    return !matchesTake(line, line.pinned_take)
  if (line.published_take)
    return exportOutdated(line)
  return line.takes.length > 0 && !line.takes.some(t => matchesTake(line, t))
}

export function duplicateIds(lines: DirectorLineItem[]): Set<string> {
  const ids = new Set<string>()
  const conflicts = new Set<string>()
  for (const { line_id: id } of lines) {
    if (ids.has(id))
      conflicts.add(id)
    ids.add(id)
  }
  return conflicts
}

// Exported game audio is a project asset. It can be auditioned without the
// workstation's take database but cannot be pinned as if it were a master.
export function publishedAudio(line: DirectorLineItem) {
  const saved = line.published_take
  if (!saved || !/\.(?:mp3|wav|ogg|m4a|flac|aac|opus)$/iu.test(saved.asset)
    || saved.asset.split('/').some(part => !part || part === '.' || part === '..' || /[:\\]/u.test(part))) {
    return
  }
  return { take_id: `published:${saved.take_id}`, asset: `assets/audio/${saved.asset}` }
}
