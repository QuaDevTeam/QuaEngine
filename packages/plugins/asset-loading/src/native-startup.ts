import type { AssetLoadingPluginOptions, AssetLoadingProjection, NativeStartupOptions, NativeStartupProjection } from './contracts'

/** The window owns the clock. Each new id authorizes exactly one check on that clock. */
export class NativeStartupPolicy {
  private sequence = 0
  private readonly timing: NativeStartupProjection = {}
  private readonly strategy?: NativeStartupOptions['strategy']

  constructor(options: NonNullable<AssetLoadingPluginOptions['nativeStartup']>) {
    if (options === 'skip') {
      this.timing.skip = true
      return
    }
    for (const key of ['revealAfterMs', 'minVisibleMs', 'handoffGraceMs'] as const) {
      const value = options[key]
      if (value === undefined)
        continue
      if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError(`nativeStartup.${key} must be a non-negative whole number of milliseconds`)
      this.timing[key] = value
    }
    if (options.strategy !== undefined && typeof options.strategy !== 'function')
      throw new TypeError('nativeStartup.strategy must be a function')
    this.strategy = options.strategy
  }

  start(): NativeStartupProjection {
    return this.strategy ? { ...this.timing, checkId: ++this.sequence } : { ...this.timing }
  }

  decide(view: AssetLoadingProjection, payload: unknown): NativeStartupProjection | undefined {
    const current = view.nativeStartup
    if (!this.strategy || !current?.checkId || !payload || typeof payload !== 'object')
      return
    const { checkId, elapsedMs, finishing } = payload as Record<string, unknown>
    if (checkId !== current.checkId || typeof finishing !== 'boolean'
      || typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || elapsedMs < (current.revealAfterMs ?? 0)) {
      return
    }
    try {
      const { title, attempt, phase, progress } = view
      const decision = this.strategy({ title, attempt, phase, progress, elapsedMs, finishing })
      if (decision === 'skip')
        return { ...this.timing, skip: true }
      if (decision === 'show')
        return { ...this.timing }
      // Untyped projects may accidentally supply an async hook. Never let its
      // rejection escape or make window visibility depend on a pending promise.
      if (decision instanceof Promise) {
        void decision.catch(() => {})
        throw new TypeError('nativeStartup.strategy must be synchronous')
      }
      const wait = decision?.waitMs
      if (Number.isSafeInteger(wait) && wait > 0 && Number.isSafeInteger(elapsedMs + wait))
        return { ...this.timing, revealAfterMs: elapsedMs + wait, checkId: ++this.sequence }
      throw new RangeError('Expected "show", "skip", or a positive whole waitMs')
    }
    catch (error) {
      // A presentation hook must never fail or retry the resource task.
      const { console } = globalThis as { console?: { warn: (message: string, error: unknown) => void } }
      console?.warn('[quajs:asset-loading] Native startup strategy failed. Using normal reveal timing.', error)
      return { ...this.timing }
    }
  }
}
