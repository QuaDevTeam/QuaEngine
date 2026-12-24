import type { QuaScriptAction, QuaScriptDialogue, QuaScriptStep } from './types'
import { stableHash } from './stable-hash'

/**
 * Returns the ids of a module's steps, in order. Saves, rewind and read progress refer to
 * them, so a step keeps its id for as long as its own source stays the same, whatever
 * changes around it and whichever version of the module it ships in. `@LineId` keeps the
 * id even when the text is edited. Repeated steps are numbered.
 */
export function createStepIdentifier(moduleId: string): (step: QuaScriptStep) => string {
  const occurrences = new Map<string, number>()
  return (step) => {
    const lineId = readLineId(step)
    const id = `qs:${moduleId}:${stableHash(lineId ? `line-id|${step.type}|${lineId}` : `${step.type}|${step.source}`)}`
    const occurrence = (occurrences.get(id) || 0) + 1
    occurrences.set(id, occurrence)
    return occurrence === 1 ? id : `${id}:${occurrence}`
  }
}

function readLineId(step: QuaScriptStep): string | undefined {
  if (step.type === 'choice')
    return undefined
  const decorator = (step.content as QuaScriptDialogue | QuaScriptAction).decorators.find(item => item.name === 'LineId')
  const value = decorator?.args[0]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
