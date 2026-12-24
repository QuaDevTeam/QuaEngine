import type { DisabledTargetRecord, QuaEngine } from '@quajs/engine'
import { storageDetail } from './storage.js'

export type PreviewRuntimePackageActionKind
  = | 'snapshot'
    | 'load'
    | 'upgrade'
    | 'disable'
    | 'enable'
    | 'wake'
    | 'evict'
    | 'simulate-fault'
    | 'recover-fault'
    | 'extract-context'

export type PreviewRuntimePackageRequest
  = | { kind: 'snapshot' }
    | { kind: 'load', url?: string, bytesBase64?: string, bundleName?: string, activate?: boolean }
    | { kind: 'upgrade', packageId: string, url?: string, bytesBase64?: string }
    | { kind: 'disable', targetKind: DisabledTargetRecord['targetKind'], targetId: string, reason?: string }
    | { kind: 'enable', targetKind: DisabledTargetRecord['targetKind'], targetId: string, reason?: string }
    | { kind: 'wake', packageId: string }
    | { kind: 'evict', maxActive?: number, keepPackageIds?: string[] }
    | { kind: 'simulate-fault', packageId: string, phase?: string, message?: string }
    | { kind: 'recover-fault', packageId: string }
    | { kind: 'extract-context', disclosurePolicy?: 'full' | 'player-safe' }

export interface PreviewRuntimePackageEntry {
  id: string
  version: string
  state: string
  bundleName?: string
  executionMode?: string
  contentMode?: string
  activationMode?: string
  dependencies: string[]
  uiSurfaceIds: string[]
  hasContract: boolean
  hasSourceSnapshot: boolean
  incompatibilityReasons?: string[]
  migrationLineage?: Record<string, unknown>
}

export interface PreviewRuntimeSurfaceOverlayEntry {
  overlayId: string
  surfaceKey: string
  contentPackageId?: string
  requiredRuntimePackages: string[]
  overlayStack?: string
  modal?: boolean
}

export interface PreviewRuntimePackageSnapshot {
  packages: PreviewRuntimePackageEntry[]
  surfaces: PreviewRuntimeSurfaceOverlayEntry[]
  scopes: Array<{
    id: string
    ownerPackageId?: string
    version: number
    externalAccess: string
  }>
  disabledTargets: Array<{
    targetKind: DisabledTargetRecord['targetKind']
    targetId: string
    disabledBy: string
    source: string
    reason?: string
    disabledAt: number
  }>
  faults: Array<{
    packageId: string
    phase: string
    message: string
    timestamp: number
  }>
}

export interface PreviewRuntimePackageResult {
  snapshot: PreviewRuntimePackageSnapshot
  contextDetail?: ReturnType<typeof storageDetail>
  evictedPackageIds?: string[]
  message: string
}

const VALID_KINDS = new Set<string>([
  'snapshot',
  'load',
  'upgrade',
  'disable',
  'enable',
  'wake',
  'evict',
  'simulate-fault',
  'recover-fault',
  'extract-context',
])

export function validateRuntimePackageRequest(value: unknown): PreviewRuntimePackageRequest {
  const request = value as PreviewRuntimePackageRequest
  if (!request || typeof request !== 'object' || !VALID_KINDS.has(String((request as any).kind))) {
    throw new Error('无效的运行时包调试请求。')
  }
  const requiredText = (field: string, input: unknown) => {
    if (typeof input !== 'string' || !input.trim())
      throw new Error(`无效的运行时包参数 ${field}。`)
  }
  if (['upgrade', 'wake', 'simulate-fault', 'recover-fault'].includes(request.kind))
    requiredText('packageId', (request as { packageId?: unknown }).packageId)
  if (request.kind === 'load' || request.kind === 'upgrade') {
    if (Boolean(request.url) === Boolean(request.bytesBase64))
      throw new Error('请提供 url 或 bytesBase64。')
    requiredText('source', request.url || request.bytesBase64)
    if (request.kind === 'load' && request.activate !== undefined && typeof request.activate !== 'boolean')
      throw new Error('无效的 activate。')
  }
  if (request.kind === 'enable' || request.kind === 'disable') {
    if (!['package', 'script', 'scene', 'plugin', 'ui-surface', 'slot-contribution', 'story-node'].includes(request.targetKind))
      throw new Error('无效的 targetKind。')
    requiredText('targetId', request.targetId)
  }
  if (request.kind === 'evict') {
    if (request.maxActive !== undefined && (!Number.isSafeInteger(request.maxActive) || request.maxActive < 0))
      throw new Error('无效的 maxActive。')
    if (request.keepPackageIds !== undefined && (!Array.isArray(request.keepPackageIds) || request.keepPackageIds.some(id => typeof id !== 'string')))
      throw new Error('无效的 keepPackageIds。')
  }
  if (request.kind === 'extract-context' && request.disclosurePolicy !== undefined && !['full', 'player-safe'].includes(request.disclosurePolicy))
    throw new Error('无效的 disclosurePolicy。')
  return request
}

export function readRuntimePackageSnapshot(engine: QuaEngine): PreviewRuntimePackageSnapshot {
  const packages: PreviewRuntimePackageEntry[] = engine.getRuntimePackages().map((record) => {
    const manifest = engine.getRuntimePackageManifest(record.id)
    return {
      id: record.id,
      version: record.version,
      state: record.state,
      bundleName: record.bundleName,
      executionMode: record.executionMode,
      contentMode: record.contentMode,
      activationMode: record.activationMode,
      dependencies: [...record.dependencies],
      uiSurfaceIds: (manifest?.uiSurfaces || []).map(surface => surface.id),
      hasContract: Boolean(manifest?.contract),
      hasSourceSnapshot: Boolean(manifest?.sourceSnapshotAssetName),
      ...(record.incompatibilityReasons?.length ? { incompatibilityReasons: [...record.incompatibilityReasons] } : {}),
      ...(manifest?.migrationLineage ? { migrationLineage: manifest.migrationLineage as unknown as Record<string, unknown> } : {}),
    }
  })

  const surfaces: PreviewRuntimeSurfaceOverlayEntry[] = []
  const overlays = engine.getViewState().ui?.overlays || {}
  for (const [overlayId, overlay] of Object.entries(overlays)) {
    const raw = overlay as Record<string, unknown>
    const surface = raw?.surface as { key?: string } | undefined
    if (!surface?.key)
      continue
    surfaces.push({
      overlayId,
      surfaceKey: surface.key,
      contentPackageId: typeof raw.contentPackageId === 'string' ? raw.contentPackageId : undefined,
      requiredRuntimePackages: Array.isArray(raw.requiredRuntimePackages)
        ? raw.requiredRuntimePackages.filter((item): item is string => typeof item === 'string')
        : [],
      overlayStack: typeof raw.overlayStack === 'string' ? raw.overlayStack : undefined,
      modal: typeof raw.modal === 'boolean' ? raw.modal : undefined,
    })
  }

  const scopes = engine.getScopeDescriptors().map(desc => ({
    id: desc.id,
    ownerPackageId: desc.ownerPackageId,
    version: desc.version,
    externalAccess: desc.externalAccess,
  }))

  const disabledTargets = engine.getDisabledTargets().map(target => ({
    targetKind: target.targetKind,
    targetId: target.targetId,
    disabledBy: target.disabledBy,
    source: target.source,
    reason: target.reason,
    disabledAt: target.disabledAt,
  }))

  const faults = engine.getRuntimePackageFaults().map(fault => ({
    packageId: fault.packageId,
    phase: fault.phase,
    message: fault.message,
    timestamp: fault.timestamp,
  }))

  return {
    packages,
    surfaces,
    scopes,
    disabledTargets,
    faults,
  }
}

export async function executeRuntimePackageCommand(
  engine: QuaEngine,
  input: PreviewRuntimePackageRequest,
): Promise<PreviewRuntimePackageResult> {
  const request = validateRuntimePackageRequest(input)

  switch (request.kind) {
    case 'snapshot':
      return {
        message: '运行时包快照已更新',
        snapshot: readRuntimePackageSnapshot(engine),
      }

    case 'load': {
      if (request.bytesBase64) {
        const bytes = decodeBase64(request.bytesBase64)
        await engine.loadRuntimePackageFromBytes(bytes, 'editor-hotload.qpk', {
          bundleName: request.bundleName,
          activate: request.activate ?? true,
        })
      }
      else if (request.url) {
        await engine.loadRuntimePackage(request.url, {
          bundleName: request.bundleName,
          activate: request.activate ?? true,
        })
      }
      else {
        throw new Error('热加载运行时包需要提供 url 或 bytesBase64。')
      }
      return {
        message: '已热加载运行时包',
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'upgrade': {
      if (!request.packageId)
        throw new Error('升级运行时包需要指定 packageId。')
      const source = request.bytesBase64 ? decodeBase64(request.bytesBase64) : request.url
      if (!source)
        throw new Error('升级运行时包需要提供 url 或 bytesBase64。')
      await engine.upgradeRuntimePackage(request.packageId, source)
      return {
        message: `已原子升级运行时包 ${request.packageId}`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'disable': {
      await engine.disableRuntimeTarget({
        targetKind: request.targetKind,
        targetId: request.targetId,
        reason: request.reason || 'editor-preview',
      })
      return {
        message: `已禁用 ${request.targetKind}:${request.targetId}`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'enable': {
      await engine.enableRuntimeTarget({
        targetKind: request.targetKind,
        targetId: request.targetId,
      })
      return {
        message: `已恢复启用 ${request.targetKind}:${request.targetId}`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'wake': {
      await engine.wakeRuntimePackage(request.packageId)
      return {
        message: `已唤醒运行时包 ${request.packageId}`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'evict': {
      const evictedPackageIds = await engine.evictDormantPackages({
        maxActive: request.maxActive,
        keepPackageIds: request.keepPackageIds,
      })
      return {
        message: `已驱逐 ${evictedPackageIds.length} 个休眠包`,
        evictedPackageIds,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'simulate-fault': {
      await engine.quarantineRuntimePackage(
        request.packageId,
        request.phase || 'editor-simulation',
        new Error(request.message || 'Editor simulated runtime package fault'),
        { simulated: true },
      )
      return {
        message: `已触发 ${request.packageId} 故障隔离`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'recover-fault': {
      await engine.recoverFromFaultedPackage(request.packageId)
      return {
        message: `已恢复故障包 ${request.packageId}`,
        snapshot: readRuntimePackageSnapshot(engine),
      }
    }

    case 'extract-context': {
      const policy = request.disclosurePolicy ?? 'player-safe'
      const snapshot = readRuntimePackageSnapshot(engine)
      const scopes = engine.getScopeDescriptors()
        .filter(desc => policy === 'full' || desc.externalAccess !== 'private')
        .map(desc => ({
          ...desc,
          data: engine.getScopeState(desc.id),
        }))
      const contextPayload = {
        schemaVersion: 1,
        disclosurePolicy: policy,
        compatibility: engine.getCompatibilityContext(),
        locale: engine.getLocale(),
        packages: snapshot.packages,
        surfaces: snapshot.surfaces,
        scopes,
        disabledTargets: snapshot.disabledTargets,
        faults: snapshot.faults,
      }
      return {
        message: `已导出生成上下文 (${policy})`,
        snapshot,
        contextDetail: storageDetail(contextPayload),
      }
    }
  }
}

function decodeBase64(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, '')
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(cleaned)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  }
  const BufferCtor = (globalThis as { Buffer?: { from: (value: string, encoding: string) => Uint8Array } }).Buffer
  if (BufferCtor) {
    return new Uint8Array(BufferCtor.from(cleaned, 'base64'))
  }
  throw new Error('当前环境不支持 base64 解码。')
}
