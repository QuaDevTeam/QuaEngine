import type { BackgroundIntent, EffectIntent, ReplacedBackgrounds } from './types'
import { cloneUnknownRecord, cloneUnknownValue, isJsonEqual } from './runtime-primitives'

type Metadata = Readonly<Record<string, unknown>>
type Editable = object & { metadata?: Metadata }

interface RuntimePackageEdit {
  packageId: string
  /** Value before this edit. Absent when the field was not set. */
  previous?: unknown
}

type RuntimePackageEdits = Record<string, RuntimePackageEdit[]>

const EDITS_KEY = 'runtimePackageEdits'
/** Transition state is owned by the running transition, so it is never restored. */
const TRANSIENT_BACKGROUND_FIELDS = ['transition', 'transitionTarget', 'shaderTransition', 'crossfade', 'preparationId'] as const
const UNTRACKED_BACKGROUND_FIELDS = [...TRANSIENT_BACKGROUND_FIELDS, 'layers', 'mode', 'video']

/**
 * Apply a change to content that already exists. A package that changes content it does not
 * own is recorded as an editor, so removing it undoes its changes and keeps the content.
 * Without `packageId` the host made the change, which settles earlier edits to those fields.
 */
export function editContent<T extends Editable>(
  existing: T,
  next: T,
  packageId: string | undefined,
  untracked: readonly string[] = [],
): T {
  const owner = readPackageId(existing.metadata)
  const declared = readPackageId(next.metadata)
  const editor = declared && declared !== owner ? declared : packageId
  const isOwnerEdit = !editor || editor === owner

  const edits = readEdits(existing.metadata)
  const editorsBefore = listEditors(edits)
  let changed = false
  for (const field of new Set([...Object.keys(existing), ...Object.keys(next)])) {
    if (field === 'id' || field === 'metadata' || untracked.includes(field))
      continue
    const previous = (existing as Record<string, unknown>)[field]
    if (isJsonEqual(previous, (next as Record<string, unknown>)[field]))
      continue
    changed = true
    if (isOwnerEdit) {
      delete edits[field]
      continue
    }
    const history = edits[field] || []
    if (history[history.length - 1]?.packageId !== editor) {
      edits[field] = [...history, { packageId: editor, ...(previous === undefined ? {} : { previous: cloneUnknownValue(previous) }) }]
    }
  }

  if (isOwnerEdit) {
    const remainingEditors = listEditors(edits)
    const settled = editorsBefore.filter(id => id !== owner && !remainingEditors.includes(id))
    if (!owner) {
      return withMetadata(next, writeEdits(removeRequiredPackages(next.metadata, settled), edits))
    }
    const mergedOwnerMeta = mergeRuntimePackageMetadata(
      removeRequiredPackages({ ...existing.metadata, ...next.metadata }, settled),
      owner,
    )
    return withMetadata(next, writeEdits(mergedOwnerMeta, edits))
  }
  const { contentPackageId: _declared, ...details } = next.metadata || {}
  const metadata: Record<string, unknown> = {
    ...existing.metadata,
    ...details,
    ...(owner ? { contentPackageId: owner } : {}),
  }
  const required = mergeRequiredRuntimePackages(
    getMetadataRequiredRuntimePackages(existing.metadata),
    getMetadataRequiredRuntimePackages(next.metadata),
  )
  if (required.length > 0)
    metadata.requiredRuntimePackages = required
  return withMetadata(next, writeEdits(changed ? requirePackage(metadata, editor) : metadata, edits))
}

/** Undo what a package changed on content it does not own. Its own content is returned as is. */
export function revertRuntimePackageEdits<T extends Editable>(value: T, packageId: string): T {
  const edits = readEdits(value.metadata)
  if (!listEditors(edits).includes(packageId))
    return value
  const restored = { ...value } as Record<string, unknown>
  for (const [field, history] of Object.entries(edits)) {
    const kept: RuntimePackageEdit[] = []
    let carried: RuntimePackageEdit | undefined
    for (const edit of history) {
      if (edit.packageId === packageId) {
        carried ||= edit
        continue
      }
      // A later package edited on top of the removed one, so it now starts from the older value.
      kept.push(carried ? { ...carried, packageId: edit.packageId } : edit)
      carried = undefined
    }
    if (carried) {
      if ('previous' in carried)
        restored[field] = cloneUnknownValue(carried.previous)
      else
        delete restored[field]
    }
    if (kept.length > 0)
      edits[field] = kept
    else
      delete edits[field]
  }
  return withMetadata(restored as T, writeEdits(removeRequiredPackages(value.metadata, [packageId]), edits))
}

/**
 * Same tracking for overlay configs and effect options, which keep their owner next to
 * their own fields instead of in `metadata`.
 */
export function editRecord(
  existing: Metadata,
  next: Metadata,
  packageId: string | undefined,
): Record<string, unknown> {
  return fromEditable(editContent(toEditable(existing), toEditable(next), packageId))
}

export function revertRuntimePackageRecordEdits(value: Metadata, packageId: string): Metadata {
  const editable = toEditable(value)
  const restored = revertRuntimePackageEdits(editable, packageId)
  return restored === editable ? value : fromEditable(restored)
}

export function editEffect(existing: EffectIntent, next: EffectIntent, packageId: string | undefined): EffectIntent {
  return fromEffectRecord(editRecord(toEffectRecord(existing), toEffectRecord(next), packageId))
}

export function revertEffectEdits(effect: EffectIntent, packageId: string): EffectIntent {
  const record = toEffectRecord(effect)
  const restored = revertRuntimePackageRecordEdits(record, packageId)
  return restored === record ? effect : fromEffectRecord(restored)
}

/** An effect keeps its owner in `options`, together with what the options say. */
function toEffectRecord({ options, ...effect }: EffectIntent): Metadata {
  const { own, provenance } = splitProvenance(options || {})
  return { ...effect, ...(options ? { options: own } : {}), ...provenance }
}

function fromEffectRecord(record: Metadata): EffectIntent {
  const { own, provenance } = splitProvenance(record)
  const { options, ...effect } = own as Record<string, unknown> & { options?: Metadata }
  const nextOptions = { ...options, ...provenance }
  return { ...effect, ...(options || Object.keys(provenance).length > 0 ? { options: nextOptions } : {}) } as unknown as EffectIntent
}

const PROVENANCE_KEYS = ['contentPackageId', 'requiredRuntimePackages', EDITS_KEY]
/** `editContent` skips these names, but a config may use them for content of its own. */
const RENAMED_FIELDS = { id: 'record:id', metadata: 'record:metadata' } as const

function splitProvenance(record: Metadata): { own: Metadata, provenance: Metadata } {
  const entries = Object.entries(record)
  return {
    own: Object.fromEntries(entries.filter(([key]) => !PROVENANCE_KEYS.includes(key))),
    provenance: Object.fromEntries(entries.filter(([key]) => PROVENANCE_KEYS.includes(key))),
  }
}

function toEditable(record: Metadata): Editable {
  const { own, provenance } = splitProvenance(record)
  return {
    ...Object.fromEntries(Object.entries(own).map(([key, value]) => [RENAMED_FIELDS[key as keyof typeof RENAMED_FIELDS] ?? key, value])),
    metadata: provenance,
  }
}

function fromEditable(editable: Editable): Record<string, unknown> {
  const { metadata, ...fields } = editable as Record<string, unknown> & Editable
  const record: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    const original = Object.entries(RENAMED_FIELDS).find(([, renamed]) => renamed === key)?.[0]
    record[original ?? key] = value
  }
  return { ...record, ...metadata }
}

export function editBackground(
  current: BackgroundIntent | undefined,
  background: BackgroundIntent,
  packageId: string | undefined,
): BackgroundIntent {
  const samePicture = current !== undefined && isSamePicture(current, background)
  const next: BackgroundIntent = samePicture
    ? editContent(current, background, packageId, UNTRACKED_BACKGROUND_FIELDS)
    : packageId
      ? { ...background, metadata: mergeRuntimePackageMetadata(background.metadata, packageId) }
      : { ...background }
  if (packageId && background.video && !samePicture) {
    next.video = { ...background.video, metadata: tagUnscopedRuntimeMetadata(background.video.metadata, packageId) }
  }
  if (packageId && background.transitionTarget) {
    next.transitionTarget = {
      ...background.transitionTarget,
      metadata: tagUnscopedRuntimeMetadata(background.transitionTarget.metadata, packageId),
    }
  }
  if (background.layers) {
    const previousLayerPackages = new Set(
      (current?.layers || []).flatMap(layer => collectRuntimePackagesFromUnknown(layer)),
    )
    next.layers = background.layers.map((layer) => {
      const existing = current?.layers?.find(item => item.id === layer.id)
      if (existing)
        return editContent(existing, layer, packageId, ['transition'])
      return packageId
        ? { ...layer, metadata: tagUnscopedRuntimeMetadata(layer.metadata, packageId) }
        : layer
    })
    const activeLayerPackages = new Set(next.layers.flatMap(layer => collectRuntimePackagesFromUnknown(layer)))
    const activeEditors = new Set(listEditors(readEdits(next.metadata)))
    const owner = readPackageId(next.metadata)
    const droppedLayerPackages = [...previousLayerPackages].filter(id =>
      id !== owner
      && !activeLayerPackages.has(id)
      && !activeEditors.has(id)
      && !recordRequiresPackage(next.video?.metadata, id),
    )
    if (droppedLayerPackages.length > 0) {
      next.metadata = removeRequiredPackages(next.metadata, droppedLayerPackages)
    }
    if (packageId && next.layers.some(layer => recordRequiresPackage(layer.metadata, packageId)))
      next.metadata = requirePackage(next.metadata, packageId)
  }
  else if (current?.layers?.length) {
    const previousLayerPackages = new Set(
      current.layers.flatMap(layer => collectRuntimePackagesFromUnknown(layer)),
    )
    const activeEditors = new Set(listEditors(readEdits(next.metadata)))
    const owner = readPackageId(next.metadata)
    const droppedLayerPackages = [...previousLayerPackages].filter(id =>
      id !== owner
      && !activeEditors.has(id)
      && !recordRequiresPackage(next.video?.metadata, id),
    )
    if (droppedLayerPackages.length > 0) {
      next.metadata = removeRequiredPackages(next.metadata, droppedLayerPackages)
    }
  }
  return next
}

/** Returns `undefined` when the picture itself belongs to the package. */
export function removeRuntimePackageFromBackground(
  background: BackgroundIntent,
  packageId: string,
): BackgroundIntent | undefined {
  if (!recordRequiresPackage(background, packageId))
    return background
  const restored = revertRuntimePackageEdits(background, packageId)
  if (recordOwnedByPackage(restored.metadata, packageId) || recordRequiresPackage(restored.video?.metadata, packageId))
    return undefined
  const layers = restored.layers
    ?.map(layer => revertRuntimePackageEdits(layer, packageId))
    .filter(layer => !recordRequiresPackage(layer.metadata, packageId))
  const layersChanged = layers?.length !== restored.layers?.length
    || layers?.some((layer, index) => layer !== restored.layers?.[index])
  if (!layersChanged && recordRequiresPackage(restored.metadata, packageId))
    return undefined
  const next: BackgroundIntent = {
    ...restored,
    ...(layers ? { layers } : {}),
    metadata: removeRuntimePackageFromMetadata(restored.metadata, packageId),
  }
  for (const field of TRANSIENT_BACKGROUND_FIELDS)
    delete next[field]
  return next
}

/**
 * Remember what a package put its background over. The host replacing the background itself
 * settles this, and every package is remembered at most once.
 */
export function trackReplacedBackground(
  replaced: ReplacedBackgrounds | undefined,
  current: BackgroundIntent | undefined,
  next: BackgroundIntent | undefined,
  packageId: string | undefined,
): ReplacedBackgrounds | undefined {
  if (!packageId) {
    // A running transition may still fall back to the package's background.
    return next?.preparationId || readPackageId(next?.metadata) ? replaced : undefined
  }
  if (current && next && isSamePicture(current, next))
    return replaced

  const owner = current ? readPackageId(current.metadata) : replaced?.clearedBy
  const backgrounds = (replaced?.backgrounds || []).filter(item => item.packageId !== packageId && (!current || item.packageId !== owner))
  if (current && owner !== packageId) {
    const { ...background } = current.transitionTarget ?? current
    for (const field of TRANSIENT_BACKGROUND_FIELDS)
      delete background[field]
    backgrounds.push({ ...(owner ? { packageId: owner } : {}), background })
  }
  return backgrounds.length > 0 ? { ...(next ? {} : { clearedBy: packageId }), backgrounds } : undefined
}

/** Takes a package's changes off the screen and brings back the background below them. */
export function withdrawBackground(
  current: BackgroundIntent | undefined,
  replaced: ReplacedBackgrounds | undefined,
  packageId: string,
  isActive: (packageId: string) => boolean,
): { background?: BackgroundIntent, replaced?: ReplacedBackgrounds } {
  const backgrounds = (replaced?.backgrounds || []).flatMap((item) => {
    const background = item.packageId === packageId ? undefined : removeRuntimePackageFromBackground(item.background, packageId)
    return background ? [{ ...item, background }] : []
  })
  const rest = () => backgrounds.length > 0 ? { backgrounds } : undefined
  const background = current && removeRuntimePackageFromBackground(current, packageId)
  if (background || (!current && replaced?.clearedBy !== packageId)) {
    const below = rest()
    return { background, replaced: below && { ...replaced, ...below } }
  }
  while (backgrounds.length > 0) {
    const { background: previous } = backgrounds.pop()!
    if (collectRuntimePackagesFromUnknown(previous).every(isActive))
      return { background: previous, replaced: rest() }
  }
  return {}
}

function isSamePicture(current: BackgroundIntent, next: BackgroundIntent): boolean {
  if (current.assetName !== next.assetName || current.video?.assetName !== next.video?.assetName)
    return false
  return Boolean(current.assetName || current.video?.assetName)
    || Boolean(next.layers?.some(layer => current.layers?.some(item => item.id === layer.id)))
}

function readPackageId(metadata: Metadata | undefined): string | undefined {
  return typeof metadata?.contentPackageId === 'string' ? metadata.contentPackageId : undefined
}

function readEdits(metadata: Metadata | undefined): RuntimePackageEdits {
  const edits = metadata?.[EDITS_KEY]
  return edits && typeof edits === 'object' ? { ...edits as RuntimePackageEdits } : {}
}

function writeEdits(metadata: Metadata | undefined, edits: RuntimePackageEdits): Record<string, unknown> | undefined {
  const { [EDITS_KEY]: _edits, ...rest } = metadata || {}
  const next = Object.keys(edits).length > 0 ? { ...rest, [EDITS_KEY]: edits } : rest
  return Object.keys(next).length > 0 ? next : undefined
}

function listEditors(edits: RuntimePackageEdits): string[] {
  return [...new Set(Object.values(edits).flatMap(history => history.map(edit => edit.packageId)))]
}

/** Depend on a package without making it the owner. */
function requirePackage(metadata: Metadata | undefined, packageId: string): Metadata {
  return readPackageId(metadata)
    ? mergeRuntimePackageMetadata(metadata, packageId)
    : {
        ...metadata,
        requiredRuntimePackages: mergeRequiredRuntimePackages(getMetadataRequiredRuntimePackages(metadata), [packageId]),
      }
}

function removeRequiredPackages(metadata: Metadata | undefined, packageIds: readonly string[]): Metadata | undefined {
  if (!metadata || packageIds.length === 0)
    return metadata
  const { requiredRuntimePackages: _required, ...rest } = metadata
  const required = getMetadataRequiredRuntimePackages(metadata).filter(id => !packageIds.includes(id))
  return required.length > 0 ? { ...rest, requiredRuntimePackages: required } : rest
}

function withMetadata<T extends Editable>(value: T, metadata: Metadata | undefined): T {
  const { metadata: _metadata, ...rest } = value
  return (metadata ? { ...rest, metadata } : rest) as T
}

export function getMetadataRequiredRuntimePackages(metadata?: Record<string, unknown>): string[] {
  const value = metadata?.requiredRuntimePackages
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

export function getRecordRuntimePackages(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return []
  }
  const record = value as Record<string, unknown>
  return mergeRequiredRuntimePackages(
    typeof record.contentPackageId === 'string' ? [record.contentPackageId] : [],
    typeof record.runtimePackageId === 'string' ? [record.runtimePackageId] : [],
    getMetadataRequiredRuntimePackages(record),
  )
}

export function recordRequiresPackage(value: unknown, packageId: string): boolean {
  return collectRuntimePackagesFromUnknown(value).includes(packageId)
}

export function recordOwnedByPackage(value: unknown, packageId: string): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as Record<string, unknown>
  if (record.contentPackageId !== packageId) {
    return false
  }
  const nestedPackages = mergeRequiredRuntimePackages(
    ...Object.entries(record)
      .filter(([key]) => key !== 'contentPackageId' && key !== 'requiredRuntimePackages' && key !== 'revision')
      .map(([, item]) => collectRuntimePackagesFromUnknown(item)),
  )
  return nestedPackages.every(nestedPackage => nestedPackage === packageId)
    && recordHasNoPackageIndependentCollections(record)
}

export function recordHasNoPackageIndependentCollections(record: Record<string, unknown>): boolean {
  return Object.entries(record)
    .filter(([key]) => key !== 'contentPackageId' && key !== 'requiredRuntimePackages')
    .every(([, value]) => !containsRecordWithoutRuntimePackage(value))
}

function containsRecordWithoutRuntimePackage(value: unknown, seen = new Set<object>()): boolean {
  if (!value || typeof value !== 'object') {
    return false
  }
  if (seen.has(value)) {
    return false
  }
  seen.add(value)

  if (Array.isArray(value)) {
    return value.some(item => containsRecordWithoutRuntimePackage(item, seen))
  }

  const record = value as Record<string, unknown>
  if (isProjectionRecord(record) && getRecordRuntimePackages(record).length === 0) {
    return true
  }
  return Object.values(record).some(item => containsRecordWithoutRuntimePackage(item, seen))
}

function isProjectionRecord(record: Record<string, unknown>): boolean {
  return 'id' in record
    || 'assetKey' in record
    || 'assetName' in record
    || 'metadata' in record
    || 'contentPackageId' in record
    || 'requiredRuntimePackages' in record
}

export function collectRuntimePackagesFromUnknown(value: unknown, seen = new Set<object>()): string[] {
  if (!value || typeof value !== 'object') {
    return []
  }
  if (seen.has(value)) {
    return []
  }
  seen.add(value)

  const packages = new Set(getRecordRuntimePackages(value))
  if (Array.isArray(value)) {
    for (const item of value) {
      for (const packageId of collectRuntimePackagesFromUnknown(item, seen)) {
        packages.add(packageId)
      }
    }
    return [...packages]
  }

  for (const item of Object.values(value as Record<string, unknown>)) {
    for (const packageId of collectRuntimePackagesFromUnknown(item, seen)) {
      packages.add(packageId)
    }
  }
  return [...packages]
}

export function mergeRuntimePackageMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> {
  const next = metadata ? cloneUnknownRecord(metadata) : {}
  const currentPackageId = typeof next.contentPackageId === 'string' ? next.contentPackageId : undefined
  const requiredRuntimePackages = mergeRequiredRuntimePackages(
    currentPackageId ? [currentPackageId] : [],
    getMetadataRequiredRuntimePackages(next),
    [packageId],
  )

  if (!currentPackageId) {
    next.contentPackageId = packageId
  }
  else if (currentPackageId !== packageId) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  else if (getMetadataRequiredRuntimePackages(next).length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }

  return next
}

export function tagUnscopedRuntimeMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> {
  if (metadata && getRecordRuntimePackages(metadata).length > 0) {
    return cloneUnknownRecord(metadata)
  }
  return mergeRuntimePackageMetadata(metadata, packageId)
}

function removeRuntimePackageFromMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> | undefined {
  if (!metadata) {
    return undefined
  }
  if (metadata.contentPackageId === packageId) {
    return undefined
  }
  const next = cloneUnknownRecord(metadata)
  const requiredRuntimePackages = getMetadataRequiredRuntimePackages(next).filter(id => id !== packageId)
  if (requiredRuntimePackages.length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  else {
    delete next.requiredRuntimePackages
  }
  return Object.keys(next).length > 0 ? next : undefined
}

export function mergeRequiredRuntimePackages(...groups: Array<readonly string[] | undefined>): string[] {
  return Array.from(new Set(groups.flatMap(group => group || []).filter(Boolean)))
}
