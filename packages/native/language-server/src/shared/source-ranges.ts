import type { NativeUiRange } from '@quajs/quaui/compiler'

export function offsetAtPosition(source: string, position: NativeUiRange['start']): number {
  const lineStarts = createLineStartOffsets(source)
  const line = Math.max(0, Math.min(position.line, lineStarts.length - 1))
  const nextLineStart = lineStarts[line + 1]
  const lineEnd = nextLineStart === undefined
    ? source.length
    : Math.max(lineStarts[line], nextLineStart - 1)
  return Math.min(lineEnd, lineStarts[line] + Math.max(0, position.character))
}

export function rangeFromOffsets(source: string, startOffset: number, endOffset: number): NativeUiRange {
  return {
    start: positionAtOffset(source, startOffset),
    end: positionAtOffset(source, endOffset),
  }
}

export function rangeFromRelativeOffsets(
  startPosition: NativeUiRange['start'],
  text: string,
  startOffset: number,
  endOffset: number,
): NativeUiRange {
  return {
    start: positionFromRelativeOffset(startPosition, text, startOffset),
    end: positionFromRelativeOffset(startPosition, text, endOffset),
  }
}

export function positionAtOffset(source: string, offset: number): NativeUiRange['start'] {
  const lineStarts = createLineStartOffsets(source)
  const safeOffset = Math.max(0, Math.min(source.length, offset))
  let line = 0
  while (line + 1 < lineStarts.length && lineStarts[line + 1] <= safeOffset) {
    line += 1
  }
  return {
    line,
    character: safeOffset - lineStarts[line],
  }
}

function createLineStartOffsets(source: string): number[] {
  const starts = [0]
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10)
      starts.push(index + 1)
  }
  return starts
}

function positionFromRelativeOffset(
  startPosition: NativeUiRange['start'],
  text: string,
  offset: number,
): NativeUiRange['start'] {
  const before = text.slice(0, Math.max(0, offset))
  const lines = before.split(/\r?\n/)
  const lineDelta = lines.length - 1
  return {
    line: startPosition.line + lineDelta,
    character: lineDelta === 0
      ? startPosition.character + before.length
      : lines[lines.length - 1].length,
  }
}
