import type { AssetData, AssetType, QuaAssets } from '@quajs/assets'
import type { QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import { assetLookupScopes, runtimePackageCandidatesFromMetadata } from '../assets'

export interface Dynamic2DSourceMetadata {
  assetType?: AssetType
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface Dynamic2DTransformLike {
  visible?: boolean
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

export interface Dynamic2DCharacterVisualLike {
  offsetX?: number
  offsetY?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
}

export function collectDynamicAssetTypes(explicit?: AssetType): AssetType[] {
  const candidates: AssetType[] = []
  for (const type of [explicit, 'characters', 'data', 'images'] as Array<AssetType | undefined>) {
    if (type && !candidates.includes(type)) {
      candidates.push(type)
    }
  }
  return candidates
}

export function prioritizeDynamicAssetTypes(primary: AssetType, all: readonly AssetType[]): AssetType[] {
  return [primary, ...all.filter(type => type !== primary)]
}

export function collectDynamicPackageCandidates(
  source: Readonly<Dynamic2DSourceMetadata>,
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

export function isDynamicAssetNotFound(error: unknown): boolean {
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

export async function loadFirstDynamicAssetMatch(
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
        if (!isDynamicAssetNotFound(error)) {
          throw error
        }
        lastError = error
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} asset not found: ${name}`)
}

export async function loadFirstDynamicJsonMatch(
  assets: QuaAssets,
  types: readonly AssetType[],
  name: string,
  targetPackages: readonly string[] | undefined,
  label: string,
): Promise<unknown> {
  let lastError: unknown
  for (const candidate of assetLookupScopes(targetPackages)) {
    for (const type of types) {
      try {
        return await assets.getJSON(type, name, candidate ? { targetPackageId: candidate } : undefined)
      }
      catch (error) {
        if (!isDynamicAssetNotFound(error)) {
          throw error
        }
        lastError = error
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} JSON asset not found: ${name}`)
}

export function applyDynamicStageInstanceStyles(
  element: HTMLElement,
  instance: Readonly<Dynamic2DTransformLike>,
  logicalStageWidth: number,
  logicalStageHeight: number,
  width: number,
  height: number,
): void {
  const anchorX = instance.anchorX ?? 0.5
  const anchorY = instance.anchorY ?? 0.5
  const left = instance.xPercent !== undefined ? `${instance.xPercent}%` : `${instance.x ?? (logicalStageWidth / 2)}px`
  const top = instance.yPercent !== undefined ? `${instance.yPercent}%` : `${instance.y ?? (logicalStageHeight / 2)}px`
  const scaleX = (instance.scale ?? 1) * (instance.scaleX ?? 1) * (instance.flipX ? -1 : 1)
  const scaleY = (instance.scale ?? 1) * (instance.scaleY ?? 1) * (instance.flipY ? -1 : 1)
  const rotation = instance.rotation ?? 0

  element.style.position = 'absolute'
  element.style.left = left
  element.style.top = top
  element.style.width = `${width}px`
  element.style.height = `${height}px`
  element.style.opacity = String(instance.opacity ?? 1)
  element.style.visibility = instance.visible === false ? 'hidden' : 'visible'
  if (instance.zIndex !== undefined) {
    element.style.zIndex = String(instance.zIndex)
  }
  element.style.transformOrigin = `${anchorX * 100}% ${anchorY * 100}%`
  element.style.transform = `translate(${-anchorX * 100}%, ${-anchorY * 100}%) scale(${scaleX}, ${scaleY}) rotate(${rotation}deg)`
}

export function applyDynamicCharacterContainerStyles(
  container: HTMLElement,
  model: Readonly<Dynamic2DCharacterVisualLike>,
  width: number,
  height: number,
): void {
  container.style.position = 'relative'
  container.style.width = `${width}px`
  container.style.height = `${height}px`
  const transforms: string[] = []
  if (model.offsetX || model.offsetY) {
    transforms.push(`translate(${model.offsetX ?? 0}px, ${model.offsetY ?? 0}px)`)
  }
  const sx = (model.scale ?? 1) * (model.scaleX ?? 1) * (model.flipX ? -1 : 1)
  const sy = (model.scale ?? 1) * (model.scaleY ?? 1) * (model.flipY ? -1 : 1)
  if (sx !== 1 || sy !== 1) {
    transforms.push(`scale(${sx}, ${sy})`)
  }
  if (transforms.length > 0) {
    container.style.transform = transforms.join(' ')
    container.style.transformOrigin = `${(model.anchorX ?? 0.5) * 100}% ${(model.anchorY ?? 0.5) * 100}%`
  }
}

export function resolveDynamicSpeakingCharacter(
  view: Readonly<QuaViewProjection>,
  targetCharacterId?: string,
  speakingCharacterId?: string,
): ViewCharacterProjection | undefined {
  const targetId = targetCharacterId ?? speakingCharacterId
  if (!targetId) {
    return undefined
  }
  return view.characters.find(character => character.id === targetId)
}

export function findDynamicCanvasByKey(
  root: Node | Element | null | undefined,
  keyAttr: string,
  key: string,
): HTMLCanvasElement | undefined {
  if (!(root instanceof Element)) {
    return undefined
  }
  for (const candidate of root.querySelectorAll(`canvas[${keyAttr}]`)) {
    if (candidate instanceof HTMLCanvasElement && candidate.getAttribute(keyAttr) === key) {
      return candidate
    }
  }
  return undefined
}

export function collectDynamicCanvasesInSubtree(root: Node, keyAttr: string): HTMLCanvasElement[] {
  if (root instanceof HTMLCanvasElement) {
    return root.hasAttribute(keyAttr) ? [root] : []
  }
  if (!(root instanceof Element)) {
    return []
  }
  return [...root.querySelectorAll(`canvas[${keyAttr}]`)].filter(
    (node): node is HTMLCanvasElement => node instanceof HTMLCanvasElement,
  )
}

/** Give a canvas one bitmap pixel per screen pixel. Changing the size clears the canvas. */
export function sizeDynamicCanvas(canvas: HTMLCanvasElement, width: number, height: number, pixelRatio: number): void {
  const pixelWidth = Math.max(1, Math.round(width * pixelRatio))
  const pixelHeight = Math.max(1, Math.round(height * pixelRatio))
  if (canvas.width !== pixelWidth)
    canvas.width = pixelWidth
  if (canvas.height !== pixelHeight)
    canvas.height = pixelHeight
}

export function escapeDynamicAttrSelector(value: string): string {
  return value.replace(/"/g, '\\"')
}
