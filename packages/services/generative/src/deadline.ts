/** Longest delay `setTimeout` accepts. A larger one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** Calls back after `ms`. Zero, a negative value or `Infinity` means no limit. */
export function startDeadline(ms: number, onExpire: () => void): () => void {
  if (!(ms > 0) || ms === Number.POSITIVE_INFINITY)
    return () => {}
  const timer = setTimeout(onExpire, Math.min(ms, MAX_TIMER_MS))
  return () => clearTimeout(timer)
}

/** Resolves with `expired: true` when `promise` is still pending after `ms`. */
export async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<{ expired: false, value: T } | { expired: true }> {
  let stop = () => {}
  try {
    return await Promise.race([
      promise.then(value => ({ expired: false as const, value })),
      new Promise<{ expired: true }>((resolve) => {
        stop = startDeadline(ms, () => resolve({ expired: true }))
      }),
    ])
  }
  finally {
    stop()
  }
}
