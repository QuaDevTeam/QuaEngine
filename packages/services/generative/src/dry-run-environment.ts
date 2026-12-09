import { strFromU8, strToU8 } from 'fflate'

// The guest has no host callbacks. Its event loop advances timers only after pending jobs drain.
interface GuestTimer { at: number, repeat?: number, callback: () => void }
const timers = new Map<number, GuestTimer>()
let clock = 0
let nextTimer = 0

function schedule(callback: () => void, delay = 0, repeat?: number): number {
  timers.set(++nextTimer, { at: clock + Math.max(0, delay), callback, repeat })
  return nextTimer
}

export function advanceTimer(): number {
  const next = [...timers].reduce<[number, GuestTimer] | undefined>(
    (first, entry) => !first || entry[1].at < first[1].at ? entry : first,
    undefined,
  )
  if (!next)
    return 0
  const [id, timer] = next
  clock = timer.at
  if (timer.repeat === undefined)
    timers.delete(id)
  else
    timer.at += Math.max(1, timer.repeat)
  timer.callback()
  return 1
}

Object.assign(globalThis, {
  TextEncoder: class { encode(value = '') { return strToU8(value) } },
  TextDecoder: class { decode(value = new Uint8Array()) { return strFromU8(value) } },
  AbortController: class {
    readonly signal = { aborted: false, reason: undefined as unknown }
    abort(reason?: unknown) {
      this.signal.aborted = true
      this.signal.reason = reason
    }
  },
  console: Object.fromEntries(['log', 'info', 'debug', 'trace', 'warn', 'error'].map(key => [key, () => {}])),
  setTimeout: schedule,
  setInterval: (callback: () => void, delay = 0) => schedule(callback, delay, delay),
  clearTimeout: (id: number) => timers.delete(id),
  clearInterval: (id: number) => timers.delete(id),
  queueMicrotask: (callback: () => void) => Promise.resolve().then(callback),
})
