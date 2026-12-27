import type { EventListener, Pipeline } from '@quajs/pipeline'
import type {
  DefineScopeOptions,
  EngineCompatibilityShims,
  EngineScopeRecord,
  EngineTimerHandle,
  EngineTimerManagerInterface,
  JsonSerializable,
  JsonSerializableRecord,
  PackageApiHandler,
  ScopeChangeListener,
  ScopeDescriptor,
  ScopedRandom,
} from './types'

export interface RegisteredScopeDefinition {
  id: string
  ownerPackageId?: string
  version: number
  initialState: JsonSerializableRecord
  externalAccess: EngineScopeRecord['externalAccess']
  lifecycle?: DefineScopeOptions['lifecycle']
  schema?: Record<string, unknown>
  description?: string
}

export class ScopeRegistry {
  private readonly definitions = new Map<string, RegisteredScopeDefinition>()
  private readonly listeners = new Map<string, Map<ScopeChangeListener<any>, string | undefined>>()

  private readonly ownedListeners = new Map<string, Set<() => void>>()

  /** Whoever writes a scope must not fail because of someone who watches it. */
  constructor(private readonly onListenerError: (error: unknown, scopeId: string, ownerPackageId?: string) => void) {}

  register(scopeId: string, definition: RegisteredScopeDefinition): void {
    this.definitions.set(scopeId, definition)
  }

  getDefinition(scopeId: string): RegisteredScopeDefinition | undefined {
    return this.definitions.get(scopeId)
  }

  getAllDefinitions(): RegisteredScopeDefinition[] {
    return Array.from(this.definitions.values())
  }

  getDescriptors(storedScopes: Readonly<Record<string, EngineScopeRecord>>): ScopeDescriptor[] {
    const ids = new Set<string>([
      ...this.definitions.keys(),
      ...Object.keys(storedScopes || {}),
    ])
    const result: ScopeDescriptor[] = []
    for (const id of ids) {
      const def = this.definitions.get(id)
      const stored = storedScopes?.[id]
      result.push({
        id,
        ownerPackageId: def?.ownerPackageId ?? stored?.ownerPackageId,
        version: def?.version ?? stored?.version ?? 1,
        externalAccess: def?.externalAccess ?? stored?.externalAccess ?? 'private',
        schema: def?.schema,
        description: def?.description,
      })
    }
    return result
  }

  onChange<T extends JsonSerializableRecord>(scopeId: string, listener: ScopeChangeListener<T>, owner?: string): () => void {
    let set = this.listeners.get(scopeId)
    if (!set) {
      set = new Map()
      this.listeners.set(scopeId, set)
    }
    set.set(listener as ScopeChangeListener<any>, owner)
    const dispose = () => {
      if (owner)
        this.ownedListeners.get(owner)?.delete(dispose)
      set?.delete(listener as ScopeChangeListener<any>)
      if (set && set.size === 0) {
        this.listeners.delete(scopeId)
      }
    }
    if (owner) {
      if (!this.ownedListeners.has(owner))
        this.ownedListeners.set(owner, new Set())
      this.ownedListeners.get(owner)!.add(dispose)
    }
    return dispose
  }

  releaseOwner(owner: string): void {
    this.ownedListeners.get(owner)?.forEach(dispose => dispose())
    this.ownedListeners.delete(owner)
    for (const definition of this.definitions.values()) {
      const policy = definition.lifecycle
      if (definition.ownerPackageId === owner && policy) {
        // Stored and historical scopes still need their save policy after code is detached.
        definition.lifecycle = {
          onSave: typeof policy.onSave === 'function' ? 'exclude' : policy.onSave,
          onLoad: typeof policy.onLoad === 'function' ? 'restore' : policy.onLoad,
          onRollback: typeof policy.onRollback === 'function' ? 'restore' : policy.onRollback,
        }
      }
    }
  }

  notifyChange(scopeId: string, next: JsonSerializableRecord, previous: JsonSerializableRecord | undefined): void {
    const set = this.listeners.get(scopeId)
    if (!set || set.size === 0) {
      return
    }
    for (const [listener, owner] of [...set]) {
      try {
        listener(cloneJsonValue(next) as JsonSerializableRecord, previous ? cloneJsonValue(previous) as JsonSerializableRecord : undefined, scopeId)
      }
      catch (error) {
        this.onListenerError(error, scopeId, owner)
      }
    }
  }

  clear(): void {
    this.definitions.clear()
    this.listeners.clear()
    this.ownedListeners.clear()
  }
}

export function getScopePathValue<T = unknown>(data: JsonSerializableRecord | undefined, path: string): T | undefined {
  if (!data || !path) {
    return undefined
  }
  const segments = path.split('.').filter(Boolean)
  let current: unknown = data
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return current === undefined ? undefined : cloneJsonValue(current) as T
}

export function assertJsonSerializableRecord(value: unknown, label: string): asserts value is JsonSerializableRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain JSON-serializable object.`)
  }
  try {
    JSON.stringify(value)
  }
  catch (error) {
    throw new TypeError(`${label} must be JSON-serializable: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function estimateJsonByteSize(value: unknown): number {
  const json = JSON.stringify(value)
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).byteLength
  }
  let bytes = 0
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    }
    else if (code < 0x800) {
      bytes += 2
    }
    else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < json.length) {
      const next = json.charCodeAt(i + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4
        i += 1
        continue
      }
      bytes += 3
    }
    else {
      bytes += 3
    }
  }
  return bytes
}

export function cloneJsonValue<T>(value: T): T {
  if (value === undefined || value === null) {
    return value
  }
  return JSON.parse(JSON.stringify(value)) as T
}

export function cloneUnknownRecord<T extends Readonly<Record<string, unknown>>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneUnknownValue(item)]))
}

export function cloneUnknownValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneUnknownValue)
  }
  if (value && typeof value === 'object') {
    return cloneUnknownRecord(value as Readonly<Record<string, unknown>>)
  }
  return value
}

export function isJsonEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right))
    return true
  if (Array.isArray(left) && Array.isArray(right))
    return left.length === right.length && left.every((item, index) => isJsonEqual(item, right[index]))
  if (isPlainRecord(left) && isPlainRecord(right))
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(key => isJsonEqual(left[key], right[key]))
  return false
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeSeed(seed?: number): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed >>> 0) || 0x6D2B79F5
  }
  return 0x6D2B79F5
}

export function hashScopeSeed(scopeId: string): number {
  let hash = 0x811C9DC5
  for (let i = 0; i < scopeId.length; i++) {
    hash ^= scopeId.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash || 0x6D2B79F5
}

export function createScopedRandomGenerator(
  scopeId: string,
  readState: () => number | undefined,
  writeState: (nextState: number) => void,
  initialSeed?: number,
): ScopedRandom {
  const ensureSeeded = (): number => {
    const existing = readState()
    if (typeof existing === 'number' && Number.isFinite(existing)) {
      return existing >>> 0
    }
    const seed = initialSeed !== undefined ? normalizeSeed(initialSeed) : hashScopeSeed(scopeId)
    writeState(seed)
    return seed
  }

  const next = (): number => {
    let t = (ensureSeeded() + 0x6D2B79F5) >>> 0
    writeState(t)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  return {
    next,
    int(min: number, max: number): number {
      const lo = Math.ceil(Math.min(min, max))
      const hi = Math.floor(Math.max(min, max))
      return lo + Math.floor(next() * (hi - lo + 1))
    },
    pick<T>(items: readonly T[]): T | undefined {
      if (items.length === 0) {
        return undefined
      }
      return items[Math.floor(next() * items.length)]
    },
    shuffle<T>(items: readonly T[]): T[] {
      const copy = [...items]
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        const tmp = copy[i]
        copy[i] = copy[j]
        copy[j] = tmp
      }
      return copy
    },
  }
}

interface ManagedTimerEntry {
  id: string
  ownerPackageId?: string
  kind: 'timeout' | 'interval'
  delayMs: number
  remainingMs: number
  callback: () => void | Promise<void>
  nativeHandle?: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>
  cleared: boolean
}

export interface EngineTimerManagerCallbacks {
  onPackageTimerError: (packageId: string, error: unknown, timerId: string) => void | Promise<void>
  onHostTimerError: (error: unknown, timerId: string) => void | Promise<void>
  getOwnerLimit?: (packageId: string) => number | undefined
  isPackageDisabled?: (packageId: string) => boolean
}

export class EngineTimerManager implements EngineTimerManagerInterface {
  private readonly entries = new Map<string, ManagedTimerEntry>()
  private counter = 0

  constructor(private readonly callbacks: EngineTimerManagerCallbacks) {}

  setTimeout(callback: () => void | Promise<void>, delayMs: number, ownerPackageId?: string): EngineTimerHandle {
    return this.createTimer('timeout', callback, delayMs, ownerPackageId)
  }

  setInterval(callback: () => void | Promise<void>, intervalMs: number, ownerPackageId?: string): EngineTimerHandle {
    return this.createTimer('interval', callback, intervalMs, ownerPackageId)
  }

  createScopedView(ownerPackageId: string): EngineTimerManagerInterface {
    return {
      setTimeout: (cb, ms) => this.setTimeout(cb, ms, ownerPackageId),
      setInterval: (cb, ms) => this.setInterval(cb, ms, ownerPackageId),
      clear: (handle) => {
        const id = typeof handle === 'string' ? handle : handle.id
        if (this.entries.get(id)?.ownerPackageId === ownerPackageId)
          this.clear(id)
      },
      clearByOwner: (id) => {
        if (id === ownerPackageId)
          this.clearByOwner(ownerPackageId)
      },
      getActiveCount: id => id && id !== ownerPackageId ? 0 : this.getActiveCount(ownerPackageId),
      advance: ms => this.advance(ms, ownerPackageId),
    }
  }

  clear(idOrHandle: string | EngineTimerHandle): void {
    const id = typeof idOrHandle === 'string' ? idOrHandle : idOrHandle.id
    const entry = this.entries.get(id)
    if (!entry) {
      return
    }
    entry.cleared = true
    if (entry.nativeHandle !== undefined) {
      if (entry.kind === 'timeout') {
        clearTimeout(entry.nativeHandle as ReturnType<typeof setTimeout>)
      }
      else {
        clearInterval(entry.nativeHandle as ReturnType<typeof setInterval>)
      }
    }
    this.entries.delete(id)
  }

  clearByOwner(ownerPackageId: string): void {
    for (const entry of [...this.entries.values()]) {
      if (entry.ownerPackageId === ownerPackageId) {
        this.clear(entry.id)
      }
    }
  }

  clearAll(): void {
    for (const id of [...this.entries.keys()]) {
      this.clear(id)
    }
  }

  getActiveCount(ownerPackageId?: string): number {
    if (!ownerPackageId) {
      return this.entries.size
    }
    let count = 0
    for (const entry of this.entries.values()) {
      if (entry.ownerPackageId === ownerPackageId) {
        count++
      }
    }
    return count
  }

  async advance(ms: number, owner?: string): Promise<void> {
    const delta = Math.max(0, ms)
    const snapshot = [...this.entries.values()]
    for (const entry of snapshot) {
      if (entry.cleared || !this.entries.has(entry.id) || (owner && owner !== entry.ownerPackageId)) {
        continue
      }
      if (entry.kind === 'timeout') {
        entry.remainingMs -= delta
        if (entry.remainingMs <= 0) {
          this.clear(entry.id)
          await this.invokeEntry(entry)
        }
      }
      else {
        entry.remainingMs -= delta
        const interval = Math.max(1, entry.delayMs)
        while (entry.remainingMs <= 0 && !entry.cleared && this.entries.has(entry.id)) {
          entry.remainingMs += interval
          await this.invokeEntry(entry)
        }
      }
    }
  }

  private createTimer(
    kind: 'timeout' | 'interval',
    callback: () => void | Promise<void>,
    rawDelayMs: number,
    ownerPackageId?: string,
  ): EngineTimerHandle {
    const delayMs = Math.max(0, Number.isFinite(rawDelayMs) ? rawDelayMs : 0)
    if (ownerPackageId) {
      const limit = this.callbacks.getOwnerLimit?.(ownerPackageId)
      if (typeof limit === 'number' && this.getActiveCount(ownerPackageId) >= limit) {
        throw new Error(`Runtime package "${ownerPackageId}" exceeded maxActiveTimers limit (${limit}).`)
      }
    }
    const id = `timer:${++this.counter}`
    const entry: ManagedTimerEntry = {
      id,
      ownerPackageId,
      kind,
      delayMs,
      remainingMs: delayMs,
      callback,
      cleared: false,
    }
    const trigger = () => {
      if (entry.cleared) {
        return
      }
      if (kind === 'timeout') {
        this.entries.delete(id)
        entry.cleared = true
      }
      void this.invokeEntry(entry)
    }
    entry.nativeHandle = kind === 'timeout'
      ? setTimeout(trigger, delayMs)
      : setInterval(trigger, Math.max(1, delayMs))
    // Avoid blocking Node process exit during headless tests if timer wasn't cleared yet.
    const maybeUnref = entry.nativeHandle as { unref?: () => void }
    maybeUnref?.unref?.()
    this.entries.set(id, entry)

    return {
      id,
      ownerPackageId,
      kind,
      clear: () => this.clear(id),
    }
  }

  private async invokeEntry(entry: ManagedTimerEntry): Promise<void> {
    if (entry.ownerPackageId && this.callbacks.isPackageDisabled?.(entry.ownerPackageId)) {
      return
    }
    try {
      await entry.callback()
    }
    catch (error) {
      if (entry.ownerPackageId) {
        await this.callbacks.onPackageTimerError(entry.ownerPackageId, error, entry.id)
      }
      else {
        await this.callbacks.onHostTimerError(error, entry.id)
      }
    }
  }
}

export class PackageApiRegistry {
  private readonly apis = new Map<string, Map<string, PackageApiHandler>>()

  register(packageId: string, apiName: string, handler: PackageApiHandler): () => void {
    let pkgMap = this.apis.get(packageId)
    if (!pkgMap) {
      pkgMap = new Map()
      this.apis.set(packageId, pkgMap)
    }
    pkgMap.set(apiName, handler)
    return () => {
      const current = this.apis.get(packageId)
      if (current?.get(apiName) === handler) {
        current.delete(apiName)
        if (current.size === 0) {
          this.apis.delete(packageId)
        }
      }
    }
  }

  unregisterPackage(packageId: string): void {
    this.apis.delete(packageId)
  }

  resolve(packageId: string, apiName: string, shims?: EngineCompatibilityShims): PackageApiHandler | undefined {
    const direct = this.apis.get(packageId)?.get(apiName)
    if (direct) {
      return direct
    }
    return shims?.apiShims?.[`${packageId}.${apiName}`] ?? shims?.apiShims?.[`${packageId}:${apiName}`]
  }

  listByPackage(packageId: string): string[] {
    return Array.from(this.apis.get(packageId)?.keys() || [])
  }

  clear(): void {
    this.apis.clear()
  }
}

export class PackagePipelineListenerTracker {
  private readonly listenersByPackage = new Map<string, Array<{ event: string, listener: EventListener<any> }>>()

  createScopedPipeline(
    pipeline: Pipeline,
    packageId: string,
    options: {
      maxEventListeners?: number
      isDisabled?: () => boolean
      onError?: (error: unknown, event: string) => void | Promise<void>
    },
  ): Pipeline {
    const recordListener = (event: string, wrapped: EventListener<any>, original: EventListener<any>) => {
      let list = this.listenersByPackage.get(packageId)
      if (!list) {
        list = []
        this.listenersByPackage.set(packageId, list)
      }
      if (typeof options.maxEventListeners === 'number' && list.length >= options.maxEventListeners) {
        throw new Error(`Runtime package "${packageId}" exceeded maxEventListeners limit (${options.maxEventListeners}).`)
      }
      ;(wrapped as EventListener<any> & { __original?: EventListener<any> }).__original = original
      list.push({ event, listener: wrapped })
    }

    const wrapListener = (event: string, listener: EventListener<any>): EventListener<any> => {
      return async (ctx: any) => {
        if (options.isDisabled?.()) {
          return
        }
        try {
          return await listener(ctx)
        }
        catch (error) {
          if (options.onError) {
            await options.onError(error, event)
            return
          }
          throw error
        }
      }
    }

    const FORBIDDEN_PIPELINE_MUTATORS = new Set([
      'addMiddleware',
      'removeMiddleware',
      'clearMiddlewares',
      'removeAllListeners',
      'setTransport',
      'use',
    ])

    const scopedPipeline: Pipeline = new Proxy(pipeline, {
      get: (target, property, receiver) => {
        if (typeof property === 'string' && FORBIDDEN_PIPELINE_MUTATORS.has(property)) {
          return () => {
            throw new Error(`Runtime package "${packageId}" is not allowed to call pipeline.${property}().`)
          }
        }
        if (property === 'on') {
          return (event: string, listener: EventListener<any>, ...rest: unknown[]) => {
            const wrapped = wrapListener(event, listener)
            recordListener(event, wrapped, listener)
            ;(target.on as (...args: unknown[]) => unknown)(event, wrapped, ...rest)
            return scopedPipeline
          }
        }
        if (property === 'once' && typeof (target as unknown as Record<string, unknown>).once === 'function') {
          return (event: string, listener: EventListener<any>, ...rest: unknown[]) => {
            const wrapped = wrapListener(event, async (ctx: any) => {
              this.removeRecord(packageId, event, wrapped)
              return await listener(ctx)
            })
            recordListener(event, wrapped, listener)
            ;((target as unknown as Record<string, (...args: unknown[]) => unknown>).once)(event, wrapped, ...rest)
            return scopedPipeline
          }
        }
        if (property === 'off') {
          return (event: string, listener?: EventListener<any>, ...rest: unknown[]) => {
            const list = this.listenersByPackage.get(packageId)
            if (!listener) {
              if (!list) {
                return scopedPipeline
              }
              const toRemove = list.filter(entry => entry.event === event)
              for (const entry of toRemove) {
                this.removeRecord(packageId, event, entry.listener)
                ;(target.off as (...args: unknown[]) => unknown)(event, entry.listener, ...rest)
              }
              return scopedPipeline
            }
            const matched = list?.find(entry =>
              entry.event === event
              && (entry.listener === listener || (entry.listener as EventListener<any> & { __original?: EventListener<any> }).__original === listener),
            )
            if (matched) {
              this.removeRecord(packageId, event, matched.listener)
              ;(target.off as (...args: unknown[]) => unknown)(event, matched.listener, ...rest)
            }
            return scopedPipeline
          }
        }
        const value = Reflect.get(target, property, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    return scopedPipeline
  }

  disposePackage(pipeline: Pipeline, packageId: string): void {
    const list = this.listenersByPackage.get(packageId)
    if (!list) {
      return
    }
    for (const entry of [...list]) {
      try {
        pipeline.off(entry.event, entry.listener)
      }
      catch {
        // Ignore teardown errors during cleanup
      }
    }
    this.listenersByPackage.delete(packageId)
  }

  getActiveCount(packageId: string): number {
    return this.listenersByPackage.get(packageId)?.length || 0
  }

  clear(): void {
    this.listenersByPackage.clear()
  }

  private removeRecord(packageId: string, event: string, wrapped: EventListener<any>): void {
    const list = this.listenersByPackage.get(packageId)
    if (!list) {
      return
    }
    const idx = list.findIndex(entry => entry.event === event && entry.listener === wrapped)
    if (idx !== -1) {
      list.splice(idx, 1)
    }
  }
}

export function createDisabledTargetKey(targetKind: string, targetId: string): string {
  return `${targetKind}:${targetId}`
}

export type ScopeAppendItem = JsonSerializable
