/** Thrown when a newer view replaced the one being rendered, or its renderer was closed. */
export class CancelledProjection extends Error {}

/**
 * Render every item even when some fail, so one broken asset does not hide the rest.
 * Returns the failures for `throwProjectionFailures` once cleanup is done. A cancelled pass stops at once.
 */
export async function renderEach<T>(items: Iterable<T>, render: (item: T) => Promise<void> | void): Promise<unknown[]> {
  const failures: unknown[] = []
  for (const item of items) {
    try {
      await render(item)
    }
    catch (error) {
      if (error instanceof CancelledProjection)
        throw error
      failures.push(error)
    }
  }
  return failures
}

export function throwProjectionFailures(failures: readonly unknown[]): void {
  if (failures.length === 0)
    return
  if (failures.length === 1)
    throw failures[0]
  throw new Error(failures.map(error => error instanceof Error ? error.message : String(error)).join('\n'))
}
