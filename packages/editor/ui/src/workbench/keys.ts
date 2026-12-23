export const isMac = typeof navigator !== 'undefined' && /mac/iu.test(navigator.platform)

interface Chord { key: string, mod: boolean, ctrl: boolean, alt: boolean, shift: boolean }
type KeyInput = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

const codes: Record<string, string> = { '`': 'Backquote', '-': 'Minus' }
const symbols: Record<string, string> = { Enter: '↩', Left: '←', Right: '→', Up: '↑', Down: '↓', PageUp: 'PgUp', PageDown: 'PgDn' }

/** `Mod` is Command on macOS and Control elsewhere. `Ctrl` is always the Control key. */
function parse(chord: string): Chord {
  const parts = chord.split('+')
  return { key: parts.at(-1)!, mod: parts.includes('Mod'), ctrl: parts.includes('Ctrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift') }
}

export function matchesKey(chord: string, event: KeyInput, mac = isMac): boolean {
  const { key, mod, ctrl, alt, shift } = parse(chord)
  if (event.metaKey !== (mod && mac) || event.ctrlKey !== (ctrl || (mod && !mac)) || event.altKey !== alt || event.shiftKey !== shift)
    return false
  if (codes[key])
    return event.code === codes[key]
  if (['Left', 'Right', 'Up', 'Down'].includes(key))
    return event.key === `Arrow${key}`
  // Option composes characters on macOS, so letters fall back to their physical key.
  return event.key.toLowerCase() === key.toLowerCase() || (alt && /^[A-Z]$/u.test(key) && event.code === `Key${key}`)
}

export function keyLabel(chord: string, mac = isMac): string {
  const { key, mod, ctrl, alt, shift } = parse(chord)
  const name = symbols[key] ?? key
  return mac
    ? `${ctrl ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${mod ? '⌘' : ''}${name}`
    : [ctrl || mod ? 'Ctrl' : '', shift ? 'Shift' : '', alt ? 'Alt' : '', name].filter(Boolean).join('+')
}
