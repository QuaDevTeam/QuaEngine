import type { QuaStore } from '@quajs/store'
import { isJsonEqual } from '../core/runtime-primitives'

type StateRecord = Record<string, unknown>

interface StateChange {
  path: readonly string[]
  /** `undefined` means the key did not exist. */
  before: unknown
  after: unknown
}

/** Maps whose entries belong to different owners, so each entry is undone on its own. */
const ENGINE_CONTAINERS = new Set([
  'engine',
  'engine.checkpoints',
  'engine.flowControlProgress',
  'engine.runtime',
  'engine.runtime.disabledTargets',
  'engine.runtime.faults',
  'engine.runtime.randomStreams',
  'engine.runtime.runtimePackages',
  'engine.scopes',
  'engine.view',
  'engine.view.plugins',
  'engine.view.ui',
  'engine.view.ui.overlays',
])

/**
 * Records the store writes made on behalf of one runtime package so a failed
 * activation or upgrade can undo exactly those writes.
 *
 * The player keeps playing while a package streams in. Restoring a full state
 * snapshot would also discard their progress and the state of other packages
 * activated in the meantime, so a value is only undone while it is still the
 * one the package wrote.
 */
export class RuntimeStateJournal {
  private readonly changes: StateChange[] = []
  private closed = false
  /** Forwards to the real store and records commits. Never use it as an identity key. */
  readonly store: QuaStore

  constructor(private readonly target: QuaStore) {
    this.store = new Proxy(target, {
      get: (store, property, receiver) => {
        if (property === 'commit')
          return (key: string, payload?: unknown) => this.record(() => store.commit(key, payload))
        if (property === 'dispatch')
          return (key: string, payload?: unknown) => store.dispatch.call(receiver, key, payload)
        const value = Reflect.get(store, property, store)
        return typeof value === 'function' ? value.bind(store) : value
      },
      set: (store, property, value) => Reflect.set(store, property, value, store),
    })
  }

  record<T>(mutate: () => T): T {
    if (this.closed)
      return mutate()
    const before = cloneState(this.target.state)
    try {
      return mutate()
    }
    finally {
      collectChanges(before, this.target.state, [], this.changes)
    }
  }

  /**
   * Record a short asynchronous cleanup. Anything written while it runs is
   * attributed to the package, so never wrap module loading or package code.
   */
  async recordAsync(mutate: () => Promise<void> | void): Promise<void> {
    if (this.closed) {
      await mutate()
      return
    }
    const before = cloneState(this.target.state)
    try {
      await mutate()
    }
    finally {
      collectChanges(before, this.target.state, [], this.changes)
    }
  }

  /** Stop recording. Package code may keep the recording store for its whole lifetime. */
  close(): void {
    this.closed = true
  }

  revert(): void {
    this.closed = true
    for (const change of this.changes.splice(0).reverse())
      revertChange(this.target.state as StateRecord, change)
  }
}

function isContainer(path: readonly string[]): boolean {
  if (path.length === 0)
    return true
  if (path[0] !== 'engine')
    return path.length === 1
  // Scope fields are undone individually: a package and the player can share a scope.
  if (path[1] === 'scopes')
    return path.length <= 3 || (path.length === 4 && path[3] === 'data')
  return ENGINE_CONTAINERS.has(path.join('.'))
}

function collectChanges(before: unknown, after: unknown, path: readonly string[], output: StateChange[]): void {
  if (isContainer(path) && isRecord(before) && isRecord(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      collectChanges(before[key], after[key], [...path, key], output)
    return
  }
  if (!isJsonEqual(before, after))
    output.push({ path, before, after: cloneState(after) })
}

function revertChange(state: StateRecord, change: StateChange): void {
  const key = change.path[change.path.length - 1]
  if (key === undefined)
    return
  let parent = state
  for (const segment of change.path.slice(0, -1)) {
    const child = parent[segment]
    if (!isRecord(child))
      return
    const copy = { ...child }
    parent[segment] = copy
    parent = copy
  }
  const current = parent[key]
  if (isJsonEqual(current, change.after)) {
    if (change.before === undefined)
      delete parent[key]
    else
      parent[key] = cloneState(change.before)
    return
  }
  if (Array.isArray(current) && Array.isArray(change.after))
    parent[key] = revertList(Array.isArray(change.before) ? change.before : [], change.after, current)
}

/** Undo list edits entry by entry when someone else has changed the list since. */
function revertList(before: readonly unknown[], after: readonly unknown[], current: readonly unknown[]): unknown[] {
  if (![before, after, current].every(list => list.every(hasId)))
    return current.filter(item => before.some(value => isJsonEqual(value, item)) || !after.some(value => isJsonEqual(value, item)))

  const byId = (list: readonly unknown[]) => new Map((list as Array<{ id: string }>).map(item => [item.id, item]))
  const previous = byId(before)
  const written = byId(after)
  const result = (current as Array<{ id: string }>).flatMap((item) => {
    const change = written.get(item.id)
    if (!change || !isJsonEqual(item, change))
      return [item]
    const original = previous.get(item.id)
    return original ? [cloneState(original)] : []
  })
  before.forEach((item, index) => {
    const { id } = item as { id: string }
    if (!written.has(id) && !result.some(entry => entry.id === id))
      result.splice(Math.min(index, result.length), 0, cloneState(item as { id: string }))
  })
  return result
}

function hasId(value: unknown): value is { id: string } {
  return isRecord(value) && typeof value.id === 'string'
}

function isRecord(value: unknown): value is StateRecord {
  if (!value || typeof value !== 'object')
    return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function cloneState<T>(value: T): T {
  if (Array.isArray(value))
    return value.map(cloneState) as T
  if (isRecord(value))
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneState(item)])) as T
  return value
}
