import type { NativeQssDocument, NativeUiRange } from '@quajs/quaui/compiler'
import { isSafeNativeAssetType, isSafePackageAssetName } from '@quajs/quaui/compiler'
import { rangeFromRelativeOffsets } from '../shared/source-ranges'

export type NativeUiProjectAssetReferenceSource = 'qss-asset' | 'qui-prop'

export interface NativeUiProjectAssetReference {
  assetName: string
  assetType: string
  pathRange: NativeUiRange
  range: NativeUiRange
  source: NativeUiProjectAssetReferenceSource
}

export function isQssAssetProperty(name: string): boolean {
  return name === 'background-image' || name === 'border-image-source'
}

export function collectNativeUiProjectAssetReferences(document: NativeQssDocument): NativeUiProjectAssetReference[] {
  return document.rules.flatMap(rule => rule.declarations.flatMap((declaration): NativeUiProjectAssetReference[] => {
    if (!isQssAssetProperty(declaration.name))
      return []
    const match = /^asset\(\s*(?:"([^"]+)"|'([^']+)')\s*(?:,\s*(?:"([^"]+)"|'([^']+)')\s*)?\)$/i.exec(declaration.value)
    if (!match)
      return []
    const assetName = (match[1] ?? match[2]).trim()
    const assetType = (match[3] ?? match[4] ?? 'images').trim()
    if (!isSafePackageAssetName(assetName) || !isSafeNativeAssetType(assetType))
      return []
    const start = declaration.value.indexOf(assetName, declaration.value.search(/["']/) + 1)
    return [{
      assetName,
      assetType,
      pathRange: rangeFromRelativeOffsets(declaration.valueRange.start, declaration.value, start, start + assetName.length),
      range: declaration.range,
      source: 'qss-asset',
    }]
  })).sort(compareAssetReferences)
}

export function isSafeNativeUiProjectAssetName(value: string): boolean {
  return isSafePackageAssetName(value)
}

function compareAssetReferences(left: NativeUiProjectAssetReference, right: NativeUiProjectAssetReference): number {
  return left.assetName.localeCompare(right.assetName)
    || left.assetType.localeCompare(right.assetType)
    || left.source.localeCompare(right.source)
    || left.range.start.line - right.range.start.line
    || left.range.start.character - right.range.start.character
}
