import type { AssetChange, AssetData, AssetType, LoadAssetOptions, QuaAssets } from '@quajs/assets'
import type { QuaLixVideoElementAttachment } from '@quajs/qualix/web'
import { isAssetAffectedByChange } from '@quajs/assets'
import { createObjectURL, revokeObjectURL } from '@quajs/assets-web'
import { isQuaAudioPayload, isQuaAudioPointer } from '@quajs/quaaudio'
import { resolveQuaAudioToWavBytes } from '@quajs/quaaudio/assets'
import { isQuaLix } from '@quajs/qualix/header'
import { attachQuaLixToVideoElement } from '@quajs/qualix/web'

export type WebAssetTargetPackageId = string | readonly string[]

export interface WebAssetUrlState {
  url?: string
  loading: boolean
  error?: Error
}

export interface WebAssetUrlHandleOptions {
  getAssets: () => QuaAssets | undefined
  getType: () => AssetType
  getName: () => string | undefined
  getTargetPackageId?: () => WebAssetTargetPackageId | undefined
  onChange?: (state: Readonly<WebAssetUrlState>) => void
}

export interface WebAssetUrlDisposeOptions {
  defer?: boolean
  /** Do not report the cleared URL, for a consumer that rebinds the same element. */
  silent?: boolean
}

interface CachedAssetUrl {
  url: string
  refs: number
  estimatedBytes: number
  /** Content identity, when the asset source provides one. */
  identity?: string
  /** The asset may have changed since it was read; keep showing it until that is checked. */
  stale: boolean
  revokeTimer?: ReturnType<typeof setTimeout>
}

interface ActiveCachedAssetUrl {
  assets: QuaAssets
  key: string
  entry: CachedAssetUrl
}

const ASSET_URL_REVOKE_GRACE_MS = 250
// Bounds only idle transition resources. Visible assets remain pinned by users.
const MAX_IDLE_URLS = 16
const MAX_IDLE_BYTES = 32 * 1024 * 1024
const MAX_ASSET_READS = 4
const MAX_JSON_ENTRIES = 64
interface PendingRead {
  consumers: Array<() => boolean>
  promise: Promise<AssetData | undefined>
  run: () => void
}
interface AssetChangeHub {
  /** Changes so far. Reads that began before the latest one may hold outdated bytes. */
  revision: number
  listeners: Set<(change: AssetChange) => void>
  seen: WeakSet<object>
  /** Lookups that found nothing. A render should not repeat them until an asset change can help. */
  missing: Map<string, Error>
  json: Map<string, CachedJson>
  unsubscribe: () => void
}
interface CachedJson {
  value: unknown
  current: boolean
}
interface AssetReadQueue {
  active: number
  pending: Map<string, PendingRead>
  queue: PendingRead[]
}
const assetReads = new WeakMap<QuaAssets, AssetReadQueue>()
const assetUrlCache = new WeakMap<QuaAssets, Map<string, CachedAssetUrl>>()
const assetChangeHubs = new WeakMap<QuaAssets, AssetChangeHub>()
const qualixBytesByUrl = new Map<string, Uint8Array>()

/**
 * Listen for asset changes after cached URLs that they affect were marked for a
 * new read. Listeners can therefore reload everything they show: unaffected
 * assets keep their URL and are not read again.
 */
export function subscribeWebAssetChanges(assets: QuaAssets, listener: (change: AssetChange) => void): () => void {
  let hub = assetChangeHubs.get(assets)
  if (!hub) {
    const receive = (change: AssetChange) => publishWebAssetChange(assets, change)
    assets.on?.('asset:changed', receive)
    hub = { revision: 0, listeners: new Set(), seen: new WeakSet(), missing: new Map(), json: new Map(), unsubscribe: () => assets.off?.('asset:changed', receive) }
    assetChangeHubs.set(assets, hub)
  }
  const current = hub
  current.listeners.add(listener)
  return () => {
    current.listeners.delete(listener)
    if (current.listeners.size === 0 && assetChangeHubs.get(assets) === current) {
      current.unsubscribe()
      assetChangeHubs.delete(assets)
    }
  }
}

/**
 * Handle a change the pipeline forwarded. The engine forwards the same object
 * the local assets emit, so a change already handled here is not handled twice.
 */
export function publishWebAssetChange(assets: QuaAssets, payload: unknown): void {
  const hub = assetChangeHubs.get(assets)
  if (!hub)
    return
  if (payload && typeof payload === 'object') {
    if (hub.seen.has(payload))
      return
    hub.seen.add(payload)
  }
  const change = isAssetChange(payload)
    ? payload
    : { type: 'changed', assetId: 'unknown', timestamp: Date.now() } satisfies AssetChange
  hub.revision += 1
  const isAffected = (key: string) => {
    const { type, name } = JSON.parse(key) as { type: AssetType, name: string }
    return isAssetAffectedByChange(change, type, name)
  }
  for (const [key, entry] of assetUrlCache.get(assets) || []) {
    if (isAffected(key))
      entry.stale = true
  }
  for (const [key, entry] of hub.json) {
    if (isAffected(key))
      entry.current = false
  }
  for (const key of [...hub.missing.keys()]) {
    if (isAffected(key))
      hub.missing.delete(key)
  }
  for (const listener of [...hub.listeners])
    listener(change)
}

/** A JSON asset loaded earlier. `current` is false once it may have changed. */
export function peekWebAssetJson<T>(
  assets: QuaAssets,
  type: AssetType,
  name: string,
  targetPackageId?: WebAssetTargetPackageId,
): { value: T | undefined, current: boolean } | undefined {
  return assetChangeHubs.get(assets)?.json.get(createAssetUrlCacheKey(type, name, targetPackageId)) as { value: T | undefined, current: boolean } | undefined
}

/** Load a JSON asset for repeated renders. Resolves to `undefined` when it cannot be read. */
export async function loadWebAssetJson<T>(
  assets: QuaAssets,
  type: AssetType,
  name: string,
  targetPackageId?: WebAssetTargetPackageId,
): Promise<T | undefined> {
  const hub = assetChangeHubs.get(assets)
  const revision = hub?.revision
  const key = createAssetUrlCacheKey(type, name, targetPackageId)
  let value: T | undefined
  let known = true
  try {
    value = await getJSONWithTargetPackages<T>(assets, type, name, targetPackageId)
  }
  catch (error) {
    known = isAssetNotFoundError(error)
  }
  if (hub && known && hub === assetChangeHubs.get(assets)) {
    hub.json.delete(key)
    hub.json.set(key, { value, current: hub.revision === revision })
    if (hub.json.size > MAX_JSON_ENTRIES)
      hub.json.delete(hub.json.keys().next().value!)
  }
  return value
}

function isAssetChange(value: unknown): value is AssetChange {
  return Boolean(value && typeof value === 'object' && typeof (value as { assetId?: unknown }).assetId === 'string')
}

/**
 * Identifies an asset's bytes, or `undefined` when they cannot be compared. A
 * pointer into a solid audio bank says nothing about the audio stored there.
 */
export function assetContentIdentity(asset: Readonly<AssetData>): string | undefined {
  return asset.hash && !isQuaAudioPointer(asset.data) ? asset.hash : undefined
}

interface ActiveVideoBinding {
  url?: string
  attachment?: QuaLixVideoElementAttachment
  pending?: { url: string, cancelled: boolean }
}

const activeVideoBindings = new WeakMap<HTMLVideoElement, ActiveVideoBinding>()

export function isQuaLixAssetUrl(url: string | undefined): boolean {
  return Boolean(url && qualixBytesByUrl.has(url))
}

export function getQuaLixBytesForAssetUrl(url: string | undefined): Uint8Array | undefined {
  return url ? qualixBytesByUrl.get(url) : undefined
}

export function detachWebVideoElementSource(video: HTMLVideoElement): void {
  const existing = activeVideoBindings.get(video)
  if (!existing)
    return
  if (existing.pending)
    existing.pending.cancelled = true
  existing.attachment?.detach()
  activeVideoBindings.delete(video)
}

export async function bindWebVideoElementSource(video: HTMLVideoElement, url: string | undefined): Promise<void> {
  const existing = activeVideoBindings.get(video)
  if (url && existing?.url === url && (existing.attachment || existing.pending))
    return

  if (!url) {
    detachWebVideoElementSource(video)
    if (video.hasAttribute('src'))
      video.removeAttribute('src')
    return
  }

  const qualixBytes = qualixBytesByUrl.get(url)
  if (qualixBytes) {
    detachWebVideoElementSource(video)
    if (video.hasAttribute('src'))
      video.removeAttribute('src')
    const pending = { url, cancelled: false }
    const binding: ActiveVideoBinding = { url, pending }
    activeVideoBindings.set(video, binding)
    try {
      const attachment = await attachQuaLixToVideoElement(video, qualixBytes)
      if (pending.cancelled || activeVideoBindings.get(video) !== binding) {
        attachment.detach()
        return
      }
      binding.pending = undefined
      binding.attachment = attachment
    }
    catch {
      if (!pending.cancelled && activeVideoBindings.get(video) === binding) {
        activeVideoBindings.delete(video)
        video.dispatchEvent(new Event('error'))
      }
    }
    return
  }

  detachWebVideoElementSource(video)
  if (video.getAttribute('src') !== url)
    video.setAttribute('src', url)
  activeVideoBindings.set(video, { url })
}

export function runtimePackageCandidatesFromMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  fallback?: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  const contentPackageId = typeof metadata?.contentPackageId === 'string' && metadata.contentPackageId.length > 0
    ? metadata.contentPackageId
    : undefined
  const requiredRuntimePackages = Array.isArray(metadata?.requiredRuntimePackages)
    ? metadata.requiredRuntimePackages.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
  const candidates = [...requiredRuntimePackages].reverse()
  if (contentPackageId && !candidates.includes(contentPackageId)) {
    candidates.push(contentPackageId)
  }
  if (fallback) {
    for (const candidate of runtimePackageCandidatesFromMetadata(fallback) ?? []) {
      if (!candidates.includes(candidate))
        candidates.push(candidate)
    }
  }
  return candidates.length > 0 ? candidates : undefined
}

export async function getAssetWithTargetPackages(
  assets: QuaAssets,
  type: AssetType,
  name: string,
  targetPackageId?: WebAssetTargetPackageId,
  options: Omit<LoadAssetOptions, 'targetPackageId'> = {},
): Promise<AssetData> {
  let lastNotFound: unknown
  for (const candidate of assetLookupScopes(targetPackageId)) {
    try {
      return await assets.getAsset(type, name, candidate ? { ...options, targetPackageId: candidate } : options)
    }
    catch (caught) {
      if (!isAssetNotFoundError(caught)) {
        throw caught
      }
      lastNotFound = caught
    }
  }

  throw lastNotFound || new Error(`Asset not found: ${type}/${name}`)
}

export async function getJSONWithTargetPackages<T = unknown>(
  assets: QuaAssets,
  type: AssetType,
  name: string,
  targetPackageId?: WebAssetTargetPackageId,
  options: Omit<LoadAssetOptions, 'targetPackageId'> = {},
): Promise<T> {
  let lastNotFound: unknown
  for (const candidate of assetLookupScopes(targetPackageId)) {
    try {
      return await assets.getJSON<T>(type, name, candidate ? { ...options, targetPackageId: candidate } : options)
    }
    catch (caught) {
      if (!isAssetNotFoundError(caught)) {
        throw caught
      }
      lastNotFound = caught
    }
  }

  throw lastNotFound || new Error(`Asset not found: ${type}/${name}`)
}

export class WebAssetUrlHandle {
  private state: WebAssetUrlState = { loading: false }
  private requestId = 0
  private active?: ActiveCachedAssetUrl

  constructor(private readonly options: WebAssetUrlHandleOptions) {}

  getState(): Readonly<WebAssetUrlState> {
    return this.state
  }

  async load(): Promise<void> {
    const currentRequestId = ++this.requestId
    const assetName = this.options.getName()
    const assets = this.options.getAssets()
    if (!assetName || !assets) {
      this.releaseActive({ defer: false })
      this.state = { loading: false }
      this.notify()
      return
    }

    const cacheKey = createAssetUrlCacheKey(
      this.options.getType(),
      assetName,
      this.options.getTargetPackageId?.(),
    )
    const cached = getCachedAssetUrl(assets, cacheKey)
    if (cached) {
      this.useCachedAssetUrl(assets, cacheKey, cached)
      if (!cached.stale)
        return
    }
    const missing = assetChangeHubs.get(assets)?.missing.get(cacheKey)
    if (missing) {
      this.fail(missing)
      return
    }

    if (!this.state.loading) {
      this.state = {
        url: this.state.url,
        loading: true,
      }
      this.notify()
    }

    const revision = assetChangeHubs.get(assets)?.revision
    try {
      const type = this.options.getType()
      const packages = this.options.getTargetPackageId?.()
      let asset = await readSharedAsset(assets, `${revision ?? 0}:${cacheKey}`, () => getAssetWithTargetPackages(assets, type, assetName, packages), () => currentRequestId === this.requestId)
      if (!asset || currentRequestId !== this.requestId) {
        return
      }
      const identity = assetContentIdentity(asset)
      if (type === 'audio' && isQuaAudioPayload(asset.data)) {
        const wavBytes = await resolveQuaAudioToWavBytes(asset.data, {
          loadDataAsset: async (dataAssetName) => {
            const bankAsset = await getAssetWithTargetPackages(assets, 'data', dataAssetName, packages)
            return bankAsset.data
          },
        })
        if (currentRequestId !== this.requestId) {
          return
        }
        asset = {
          ...asset,
          data: wavBytes,
          size: wavBytes.byteLength,
          mimeType: 'audio/wav',
        }
      }
      const upToDate = assetChangeHubs.get(assets)?.revision === revision
      const nextCached = getCachedAssetUrl(assets, cacheKey)
      if (nextCached?.stale && upToDate && identity !== undefined && nextCached.identity === identity)
        nextCached.stale = false
      this.useCachedAssetUrl(assets, cacheKey, nextCached && !nextCached.stale
        ? nextCached
        : createCachedAssetUrl(assets, cacheKey, asset, identity, !upToDate))
    }
    catch (caught) {
      if (currentRequestId === this.requestId) {
        if (cached?.stale)
          forgetCachedAssetUrl(assets, cacheKey, cached)
        const error = caught instanceof Error ? caught : new Error(String(caught))
        const hub = assetChangeHubs.get(assets)
        if (hub?.revision === revision && isAssetNotFoundError(caught))
          hub?.missing.set(cacheKey, error)
        this.fail(error)
      }
    }
  }

  private fail(error: Error): void {
    // A failed replacement (including an unloaded package) must not pin the
    // old image indefinitely under the identity of the requested resource.
    this.releaseActive({ defer: false })
    this.state = { loading: false, error }
    this.notify()
  }

  revoke(): void {
    this.requestId += 1
    this.releaseActive({ defer: false })
    this.state = {
      ...this.state,
      url: undefined,
      loading: false,
    }
    this.notify()
  }

  dispose(options: WebAssetUrlDisposeOptions = {}): void {
    this.requestId += 1
    this.releaseActive({ defer: options.defer === true })
    this.state = { loading: false }
    if (!options.silent)
      this.notify()
  }

  private useCachedAssetUrl(assets: QuaAssets, key: string, entry: CachedAssetUrl): void {
    const state = { url: entry.url, loading: entry.stale }
    if (this.active?.assets === assets && this.active.key === key && this.active.entry === entry) {
      this.state = state
      this.notify()
      return
    }

    const previous = this.active
    retainCachedAssetUrl(entry)
    this.active = { assets, key, entry }
    this.state = state
    this.notify()
    releaseCachedAssetUrl(previous, { defer: true })
  }

  private releaseActive(options: WebAssetUrlDisposeOptions): void {
    const active = this.active
    this.active = undefined
    releaseCachedAssetUrl(active, options)
  }

  private notify(): void {
    try {
      this.options.onChange?.(this.state)
    }
    catch {
      // Resource projection callbacks must not break renderer progress.
    }
  }
}

function createAssetUrlCacheKey(
  type: AssetType,
  name: string,
  targetPackageId: WebAssetTargetPackageId | undefined,
): string {
  return JSON.stringify({
    type,
    name,
    targetPackageIds: normalizeTargetPackageIds(targetPackageId),
  })
}

function getAssetUrlCache(assets: QuaAssets): Map<string, CachedAssetUrl> {
  let cache = assetUrlCache.get(assets)
  if (!cache) {
    cache = new Map()
    assetUrlCache.set(assets, cache)
  }
  return cache
}

function getCachedAssetUrl(assets: QuaAssets, key: string): CachedAssetUrl | undefined {
  return assetUrlCache.get(assets)?.get(key)
}

function createCachedAssetUrl(assets: QuaAssets, key: string, asset: AssetData, identity: string | undefined, stale: boolean): CachedAssetUrl {
  const width = Number(asset.mediaMetadata?.width)
  const height = Number(asset.mediaMetadata?.height)
  const pixels = width * height
  // RGBA estimate is not a promise about browser/GPU allocator usage.
  const decoded = Number.isFinite(pixels) && pixels > 0 ? pixels * 4 : 0
  const url = createObjectURL(asset)
  if (isQuaLix(asset.data)) {
    const bytes = asset.data instanceof Uint8Array
      ? asset.data
      : new Uint8Array(asset.data)
    qualixBytesByUrl.set(url, bytes)
  }
  const entry: CachedAssetUrl = { url, refs: 0, estimatedBytes: asset.data.byteLength + decoded, identity, stale }
  const replaced = getCachedAssetUrl(assets, key)
  if (replaced)
    forgetCachedAssetUrl(assets, key, replaced)
  getAssetUrlCache(assets).set(key, entry)
  return entry
}

/** Stop offering an entry to new users. Whoever still shows it releases its URL. */
function forgetCachedAssetUrl(assets: QuaAssets, key: string, entry: CachedAssetUrl): void {
  const cache = assetUrlCache.get(assets)
  if (cache?.get(key) !== entry)
    return
  cache.delete(key)
  if (entry.refs === 0)
    releaseCachedAssetUrl({ assets, key, entry }, { defer: true })
}

function retainCachedAssetUrl(entry: CachedAssetUrl): void {
  entry.refs += 1
  if (entry.revokeTimer) {
    clearTimeout(entry.revokeTimer)
    entry.revokeTimer = undefined
  }
}

function releaseCachedAssetUrl(
  active: ActiveCachedAssetUrl | undefined,
  options: WebAssetUrlDisposeOptions,
): void {
  if (!active) {
    return
  }

  active.entry.refs = Math.max(0, active.entry.refs - 1)
  if (active.entry.refs > 0) {
    return
  }

  const revoke = () => {
    if (active.entry.refs > 0) {
      return
    }
    if (active.entry.revokeTimer)
      clearTimeout(active.entry.revokeTimer)
    active.entry.revokeTimer = undefined
    const cache = assetUrlCache.get(active.assets)
    if (cache?.get(active.key) === active.entry)
      cache.delete(active.key)
    qualixBytesByUrl.delete(active.entry.url)
    try {
      revokeObjectURL(active.entry.url)
    }
    catch {
      // Object URL cleanup is best-effort and must not break renderer teardown.
    }
  }

  if (options.defer) {
    active.entry.revokeTimer = setTimeout(revoke, ASSET_URL_REVOKE_GRACE_MS)
    const idle = [...(assetUrlCache.get(active.assets)?.entries() || [])].filter(([, entry]) => entry.refs === 0)
    let bytes = idle.reduce((sum, [, entry]) => sum + entry.estimatedBytes, 0)
    let count = idle.length
    for (const [key, entry] of idle) {
      if (count <= MAX_IDLE_URLS && bytes <= MAX_IDLE_BYTES)
        break
      releaseCachedAssetUrl({ assets: active.assets, key, entry }, { defer: false })
      bytes -= entry.estimatedBytes
      count -= 1
    }
  }
  else {
    if (active.entry.revokeTimer) {
      clearTimeout(active.entry.revokeTimer)
      active.entry.revokeTimer = undefined
    }
    revoke()
  }
}

/** Named packages first, then an unscoped lookup, so packages can reuse base game assets without bundling them. */
export function assetLookupScopes(targetPackageId: WebAssetTargetPackageId | undefined): Array<string | undefined> {
  return [...normalizeTargetPackageIds(targetPackageId), undefined]
}

function normalizeTargetPackageIds(targetPackageId: WebAssetTargetPackageId | undefined): string[] {
  if (typeof targetPackageId === 'string') {
    return targetPackageId.length > 0 ? [targetPackageId] : []
  }
  if (!targetPackageId) {
    return []
  }
  return Array.from(new Set(targetPackageId.filter(packageId => packageId.length > 0)))
}

function isAssetNotFoundError(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && 'code' in error
    && (error as { code?: unknown }).code === 'ASSET_NOT_FOUND',
  )
}

// Share simultaneous reads before Blob creation, and avoid starting obsolete
// queued work during fast-forward/remounts. In-flight storage reads cannot be
// cancelled through the platform-neutral AssetStorage contract.
function readSharedAsset(assets: QuaAssets, key: string, read: () => Promise<AssetData>, current: () => boolean): Promise<AssetData | undefined> {
  let scheduler = assetReads.get(assets)
  if (!scheduler) {
    scheduler = { active: 0, pending: new Map(), queue: [] }
    assetReads.set(assets, scheduler)
  }
  const existing = scheduler.pending.get(key)
  if (existing) {
    existing.consumers.push(current)
    return existing.promise
  }
  const state = scheduler
  const drain = () => {
    while (state.active < MAX_ASSET_READS && state.queue.length)
      state.queue.shift()!.run()
  }
  let resolve!: (asset: AssetData | undefined) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<AssetData | undefined>((yes, no) => {
    resolve = yes
    reject = no
  })
  const entry: PendingRead = { consumers: [current], promise, run: () => {
    if (!entry.consumers.some(isCurrent => isCurrent())) {
      state.pending.delete(key)
      resolve(undefined)
      return
    }
    state.active += 1
    void read().then(resolve, reject).finally(() => {
      state.active -= 1
      state.pending.delete(key)
      drain()
    })
  } }
  state.pending.set(key, entry)
  state.queue.push(entry)
  drain()
  return promise
}

/** Transient resource accounting; estimates exclude browser/GPU internal caches. */
export function getWebAssetMemoryEntries(assets: QuaAssets) {
  const resources: { key: string, name: string, type: string, targetPackageIds: string[], refs: number, estimatedBytes: number }[] = []
  for (const [key, entry] of assetUrlCache.get(assets) ?? []) {
    if (resources.length === 10000)
      break
    const identity = JSON.parse(key)
    resources.push({ key, name: identity.name, type: identity.type, targetPackageIds: identity.targetPackageIds, refs: entry.refs, estimatedBytes: entry.estimatedBytes })
  }
  return resources
}

/** Transient resource accounting; estimates exclude browser/GPU internal caches. */
export function getWebAssetMemoryStats(assets: QuaAssets) {
  const entries = [...(assetUrlCache.get(assets)?.values() || [])]
  const idle = entries.filter(entry => entry.refs === 0)
  return {
    activeUrls: entries.length - idle.length,
    idleUrls: idle.length,
    estimatedResidentBytes: entries.reduce((sum, entry) => sum + entry.estimatedBytes, 0),
    estimatedIdleBytes: idle.reduce((sum, entry) => sum + entry.estimatedBytes, 0),
    activeReads: assetReads.get(assets)?.active || 0,
    queuedReads: assetReads.get(assets)?.queue.length || 0,
  }
}
