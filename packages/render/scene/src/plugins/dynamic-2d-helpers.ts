import type { AssetData, AssetType, QuaAssets } from '@quajs/assets'
import type { SceneHostNode, SceneHostTransform } from '@quajs/scene-host'
import type { SceneRendererHostContext } from '../types'
import { runtimePackageCandidatesFromMetadata } from '../utils'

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

export async function getSceneAssetMatch(
  assets: QuaAssets,
  types: readonly AssetType[],
  name: string,
  targetPackages: readonly string[] | undefined,
  label: string,
): Promise<{ type: AssetType, asset: AssetData }> {
  let lastError: unknown
  for (const type of types) {
    if (targetPackages && targetPackages.length > 0) {
      for (const candidate of targetPackages) {
        try {
          const asset = await assets.getAsset(type, name, { targetPackageId: candidate })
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
    else {
      try {
        const asset = await assets.getAsset(type, name)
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

export async function getSceneJsonMatch(
  assets: QuaAssets,
  types: readonly AssetType[],
  name: string,
  targetPackages: readonly string[] | undefined,
  label: string,
): Promise<unknown> {
  const { asset } = await getSceneAssetMatch(assets, types, name, targetPackages, label)
  return JSON.parse(new TextDecoder().decode(asset.data))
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
