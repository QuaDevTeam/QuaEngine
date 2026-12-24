import type { AssetData, AssetType, QuaAssets } from '@quajs/assets'
import type { SceneHostNode, SceneHostTransform } from '@quajs/scene-host'
import type { SceneRendererHostContext } from '../types'
import { observeAssetReads, SceneAssetLookups } from '../asset-lookups'
import { assetLookupScopes, runtimePackageCandidatesFromMetadata } from '../utils'

export interface SceneDynamic2DSourceMetadata {
  assetType?: AssetType
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface SceneDynamic2DTransformLike {
  x?: number
  y?: number
  xPercent?: number
  yPercent?: number
  width?: number
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  opacity?: number
  zIndex?: number
}

export function collectSceneDynamicAssetTypes(explicit?: AssetType): AssetType[] {
  const candidates: AssetType[] = []
  for (const type of [explicit, 'characters', 'data', 'images'] as Array<AssetType | undefined>) {
    if (type && !candidates.includes(type)) {
      candidates.push(type)
    }
  }
  return candidates
}

export function prioritizeSceneDynamicAssetTypes(primary: AssetType, all: readonly AssetType[]): AssetType[] {
  return [primary, ...all.filter(type => type !== primary)]
}

export function collectSceneDynamicPackageCandidates(
  source: Readonly<SceneDynamic2DSourceMetadata>,
  extraPackages: readonly string[] = [],
): readonly string[] | undefined {
  const merged = new Set<string>()
  for (const pkg of extraPackages) {
    if (pkg) {
      merged.add(pkg)
    }
  }
  for (const pkg of source.requiredRuntimePackages || []) {
    if (pkg) {
      merged.add(pkg)
    }
  }
  if (source.contentPackageId) {
    merged.add(source.contentPackageId)
  }
  for (const pkg of runtimePackageCandidatesFromMetadata(source.metadata) || []) {
    merged.add(pkg)
  }
  return merged.size > 0 ? [...merged] : undefined
}

export function isSceneAssetNotFound(error: unknown): boolean {
  if (
    error
    && typeof error === 'object'
    && 'code' in error
    && (error as { code?: unknown }).code === 'ASSET_NOT_FOUND'
  ) {
    return true
  }
  const message = error instanceof Error ? error.message : String(error)
  return /not found/i.test(message)
}

/** Reads the files of one model and tells whether another read got the same ones. */
export interface SceneBundleReader {
  asset: (types: readonly AssetType[], name: string) => Promise<{ type: AssetType, asset: AssetData }>
  json: (types: readonly AssetType[], name: string) => Promise<unknown>
  /** Undefined when a file has no hash. */
  contentHash: () => string | undefined
}

export function createSceneBundleReader(assets: QuaAssets, targetPackages: readonly string[] | undefined, label: string): SceneBundleReader {
  const hashes = new Map<string, string | undefined>()
  const read: SceneBundleReader['asset'] = async (types, name) => {
    const match = await getSceneAssetMatch(assets, types, name, targetPackages, label)
    hashes.set(name, match.asset.hash || undefined)
    return match
  }
  return {
    asset: read,
    json: async (types, name) => JSON.parse(new TextDecoder().decode((await read(types, name)).asset.data)),
    contentHash: () => [...hashes.values()].includes(undefined) ? undefined : JSON.stringify([...hashes].sort()),
  }
}

/**
 * Keeps loaded models. A model is read again when one of its files may have changed, and replaced
 * only when one did, so callers can remount on a new object and otherwise leave the model running.
 */
export function createSceneBundleCache<T extends { contentHash?: string }>() {
  interface Entry { bundle: Promise<T>, lookups: SceneAssetLookups }
  const entries = new Map<string, Entry>()

  function start(scene: SceneRendererHostContext, assets: QuaAssets, key: string, read: (assets: QuaAssets) => Promise<T>): Entry {
    const previous = entries.get(key)
    const lookups = new SceneAssetLookups()
    const observed = observeAssetReads(assets, (type, name) => {
      const revision = scene.trackAsset(type, name)
      lookups.add(type, name, revision)
      return revision
    })
    const bundle = read(observed).then(async (next) => {
      const last = next.contentHash ? await previous?.bundle.catch(() => undefined) : undefined
      return last && last.contentHash === next.contentHash ? last : next
    })
    const entry = { bundle, lookups }
    entries.set(key, entry)
    bundle.catch(() => {
      if (entries.get(key) === entry)
        entries.delete(key)
    })
    return entry
  }

  return {
    clear: () => entries.clear(),
    async load(scene: SceneRendererHostContext, assets: QuaAssets, key: string, read: (assets: QuaAssets) => Promise<T>): Promise<T> {
      let entry = entries.get(key)
      while (true) {
        if (!entry?.lookups.isCurrent(scene.trackAsset))
          entry = start(scene, assets, key, read)
        const bundle = await entry.bundle
        // An earlier render may have started this read, so its files are followed here as well.
        if (entry.lookups.isCurrent(scene.trackAsset))
          return bundle
      }
    },
  }
}

async function getSceneAssetMatch(
  assets: QuaAssets,
  types: readonly AssetType[],
  name: string,
  targetPackages: readonly string[] | undefined,
  label: string,
): Promise<{ type: AssetType, asset: AssetData }> {
  let lastError: unknown
  for (const candidate of assetLookupScopes(targetPackages)) {
    for (const type of types) {
      try {
        const asset = await assets.getAsset(type, name, candidate ? { targetPackageId: candidate } : undefined)
        return { type, asset }
      }
      catch (error) {
        if (!isSceneAssetNotFound(error)) {
          throw error
        }
        lastError = error
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} asset not found: ${name}`)
}

export function projectSceneDynamicTransform(
  scene: SceneRendererHostContext,
  instance: Readonly<SceneDynamic2DTransformLike>,
  defaultWidth = 512,
  defaultHeight = 512,
): SceneHostTransform {
  const layout = scene.getStageLayout()
  const width = instance.width ?? defaultWidth
  const height = instance.height ?? defaultHeight
  return {
    x: instance.xPercent !== undefined ? (layout.logicalWidth * instance.xPercent) / 100 : (instance.x ?? (layout.logicalWidth / 2)),
    y: instance.yPercent !== undefined ? (layout.logicalHeight * instance.yPercent) / 100 : (instance.y ?? (layout.logicalHeight / 2)),
    width,
    height,
    scaleX: (instance.scale ?? 1) * (instance.scaleX ?? 1) * (instance.flipX ? -1 : 1),
    scaleY: (instance.scale ?? 1) * (instance.scaleY ?? 1) * (instance.flipY ? -1 : 1),
    rotation: instance.rotation ?? 0,
    anchorX: instance.anchorX ?? 0.5,
    anchorY: instance.anchorY ?? 0.5,
    opacity: instance.opacity ?? 1,
    zIndex: instance.zIndex,
  }
}

export function projectSceneCharacterDynamicNodeTransform(
  nodeTransformTarget: {
    width?: number
    height?: number
    offsetX?: number
    offsetY?: number
    scale?: number
    scaleX?: number
    scaleY?: number
    anchorX?: number
    anchorY?: number
    flipX?: boolean
    flipY?: boolean
  },
  scene: SceneRendererHostContext,
  node: SceneHostNode,
  boxSize?: { width: number, height: number },
): { width: number, height: number } {
  const width = nodeTransformTarget.width ?? boxSize?.width ?? 512
  const height = nodeTransformTarget.height ?? boxSize?.height ?? 768
  scene.host.nodes.setNodeTransform(node, {
    x: nodeTransformTarget.offsetX ?? 0,
    y: nodeTransformTarget.offsetY ?? 0,
    width,
    height,
    scaleX: (nodeTransformTarget.scale ?? 1) * (nodeTransformTarget.scaleX ?? 1) * (nodeTransformTarget.flipX ? -1 : 1),
    scaleY: (nodeTransformTarget.scale ?? 1) * (nodeTransformTarget.scaleY ?? 1) * (nodeTransformTarget.flipY ? -1 : 1),
    anchorX: nodeTransformTarget.anchorX ?? 0.5,
    anchorY: nodeTransformTarget.anchorY ?? 0.5,
  })
  return { width, height }
}
