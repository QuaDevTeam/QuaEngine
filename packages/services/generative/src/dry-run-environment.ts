import { strFromU8, strToU8 } from 'fflate'

/** The only two functions the host lends the guest. Draft code never sees them. */
interface HostFunctions {
  quaHostSha256: (buffer: ArrayBufferLike, offset: number, length: number) => string
  quaHostProgress: (label: string) => void
}

const host = globalThis as unknown as HostFunctions
const { quaHostSha256, quaHostProgress } = host
delete (host as Partial<HostFunctions>).quaHostSha256
delete (host as Partial<HostFunctions>).quaHostProgress

/** Hashing megabytes of media in interpreted code would use up the execution limit. */
export async function hostSha256(data: Uint8Array): Promise<string> {
  return quaHostSha256(data.buffer, data.byteOffset, data.byteLength)
}

/** Names the unit that runs next and restarts the execution limit for it. */
export function progress(label: string): void {
  quaHostProgress(label)
}

// The guest event loop advances timers only after pending jobs drain.
interface GuestTimer { at: number, repeat?: number, callback: () => void }
const timers = new Map<number, GuestTimer>()
let clock = 0
let nextTimer = 0

type TimerCallback = (...args: unknown[]) => void

function schedule(callback: TimerCallback, delay: number, repeat: number | undefined, args: unknown[]): number {
  timers.set(++nextTimer, { at: clock + Math.max(0, delay), callback: () => callback(...args), repeat })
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
  setTimeout: (callback: TimerCallback, delay = 0, ...args: unknown[]) => schedule(callback, delay, undefined, args),
  setInterval: (callback: TimerCallback, delay = 0, ...args: unknown[]) => schedule(callback, delay, delay, args),
  clearTimeout: (id: number) => timers.delete(id),
  clearInterval: (id: number) => timers.delete(id),
  queueMicrotask: (callback: () => void) => Promise.resolve().then(callback),
})
