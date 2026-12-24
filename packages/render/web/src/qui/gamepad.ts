import type { Pipeline } from '@quajs/pipeline'
import type { RendererInputCommandDispatch } from '../input'

// DOM ownership follows the same pipeline as the projection and its intents.
// Multiple renderer instances in one document must keep their controls separate.
const hosts = new WeakMap<Pipeline, Set<HTMLElement>>()

export function registerQuiGamepadHost(pipeline: Pipeline, host: HTMLElement) {
  let owned = hosts.get(pipeline)
  if (!owned) {
    owned = new Set()
    hosts.set(pipeline, owned)
  }
  owned.add(host)
  return () => owned.delete(host)
}

// QuaUI marks what a controller can activate or adjust, whatever its role.
// Content a host mounted in an Embed is found by its own elements.
const controls = '[data-qui-control], :is(button, [role="button"][tabindex], [role="switch"], input[type="range"], select):not([data-qui-id])'

function hitVisible(element: HTMLElement): boolean {
  if (element.matches(':disabled, [aria-disabled="true"]') || (typeof element.checkVisibility === 'function' && !element.checkVisibility()))
    return false
  // Hit the *painted* result. A second modal in the same authored surface
  // can cover controls that are still connected, enabled and laid out.
  const rect = element.getBoundingClientRect()
  const hit = element.ownerDocument.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
  return hit !== null && element.contains(hit)
}

export function navigateQuiGamepad(pipeline: Pipeline, input: RendererInputCommandDispatch, storyChoices: boolean): boolean {
  if (!['choice:next', 'choice:previous', 'choice:confirm'].includes(input.command))
    return false
  const owned = hosts.get(pipeline)
  if (!owned)
    return false
  const multipleDocuments = new Set(Array.from(owned, host => host.ownerDocument)).size > 1
  let current: HTMLElement | undefined
  let dialog: HTMLElement | undefined
  for (const host of owned) {
    if (multipleDocuments && !host.ownerDocument.hasFocus())
      continue
    for (const layer of host.querySelectorAll<HTMLElement>(':scope > [data-qui-surface]')) {
      if (!layer.isConnected)
        continue
      // An open modal comes before a surface stacked over it, such as a notice.
      const open = layer.querySelector<HTMLElement>('[data-qui-modal]') ?? undefined
      if (!current || (!dialog && open) || (!dialog === !open && Number(layer.style.zIndex) >= Number(current.style.zIndex))) {
        current = layer
        dialog = open
      }
    }
  }
  if (!current)
    return false
  const modal = !!dialog || current.hasAttribute('data-qui-gamepad-modal')
  if (!modal && storyChoices)
    return false
  const buttons = Array.from((dialog ?? current).querySelectorAll<HTMLElement>(controls)).filter(hitVisible)
  const active = current.ownerDocument.activeElement
  const index = buttons.findIndex(element => element === active)
  const confirm = input.command === 'choice:confirm'
  if (!modal && confirm && index < 0)
    return false
  if (!buttons.length || input.repeat || input.pressed === false)
    return modal || index >= 0
  const delta = input.command === 'choice:previous' ? -1 : 1
  const focused = buttons[index]
  const horizontal = input.metadata?.button === 14 || input.metadata?.button === 15
  const realm = current.ownerDocument.defaultView
  const adjustable = realm && focused?.matches('input[type="range"],select')
  if (realm && adjustable && (focused instanceof realm.HTMLInputElement || focused instanceof realm.HTMLSelectElement)) {
    if (horizontal) {
      const previous = focused.value
      if (focused instanceof realm.HTMLSelectElement) {
        focused.selectedIndex = Math.min(focused.options.length - 1, Math.max(0, focused.selectedIndex + delta))
      }
      else {
        // The browser keeps the value on a step and within the limits.
        const { max, min, step } = focused
        focused.valueAsNumber += delta * (step === 'any' ? (Number(max || 100) - Number(min || 0)) / 100 : Number(step || 1))
      }
      if (previous !== focused.value) {
        // A slider moves, then rests.
        for (const type of ['input', 'change'])
          focused.dispatchEvent(new realm.Event(type, { bubbles: true }))
      }
      return true
    }
    if (confirm)
      return true
  }
  if (confirm) {
    const target = focused ?? buttons[0]!
    target.focus({ preventScroll: true })
    // Confirming a text field only focuses it, to type into.
    if (!target.matches('select,textarea,input:not([type="checkbox"],[type="radio"])'))
      target.click()
  }
  else {
    const next = index < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (index + delta + buttons.length) % buttons.length
    buttons[next]!.focus({ preventScroll: true })
  }
  return true
}
