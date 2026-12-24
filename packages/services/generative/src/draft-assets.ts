import type { RuntimePackageDraft } from './types'
import { resolveRuntimeAssetPath } from '@quajs/quack'

/** Path of an asset in the built package, equal for every way to write the same asset. */
export function canonicalAssetPath(path: string): string {
  const { type, name } = resolveRuntimeAssetPath(path)
  return `${type}/${name}`
}

/** Add assets the draft does not provide itself. */
export function mergeDraftAssets(
  draft: RuntimePackageDraft,
  assets: ReadonlyMap<string, Uint8Array | string>,
): RuntimePackageDraft {
  const authored: unknown = draft.files ?? {}
  // The verifier reports malformed files.
  if (assets.size === 0 || typeof authored !== 'object' || Array.isArray(authored))
    return draft
  const files = { ...draft.files }
  const provided = new Set(Object.keys(files).map(canonicalAssetPath))
  for (const [path, content] of assets) {
    if (!provided.has(canonicalAssetPath(path)))
      files[path] = content
  }
  return { ...draft, files }
}
