import type { QuiIntent } from '@quajs/quaui'
import { makeIntent } from '@quajs/quaui'

/**
 * Actions for the `choice` namespace (story-graph choices).
 */
export const choice = {
  select: (choiceId: string): QuiIntent =>
    makeIntent('choice/select', undefined, choiceId),
} as const

/**
 * Actions for the `save` namespace.
 */
export const save = {
  select: (slotId: string): QuiIntent =>
    makeIntent('ui/intent', 'save.select', undefined, { arg0: slotId }),

  delete: (slotId: string): QuiIntent =>
    makeIntent('ui/intent', 'save.delete', undefined, { arg0: slotId }),
} as const

/**
 * Actions for the `settings` namespace.
 */
export const settings = {
  open: (): QuiIntent =>
    makeIntent('ui/intent', 'settings/open'),

  close: (): QuiIntent =>
    makeIntent('ui/intent', 'settings/close'),

  /** Set a setting value by id and numeric index. */
  set: (settingId: string, index: number): QuiIntent =>
    makeIntent('ui/intent', 'settings/set', undefined, { arg0: settingId, value: index }),
} as const
