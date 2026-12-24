import type { AssetInfo, RuntimePackageManifest, RuntimePackageScriptManifest } from '../core/types'

/**
 * Path of an asset without its locale markers, so every localized file shares the path of its
 * default version: `scripts/ja/intro.qs` and `scripts/intro.ja.qs` both become `scripts/intro.qs`.
 */
export function stripLocaleFromRelativePath(relativePath: string, locale: string): string {
  if (!locale || locale === 'default')
    return relativePath

  const target = normalizeLocale(locale)
  const isLocale = (part: string) => normalizeLocale(part) === target
  const parts = relativePath.split('/')
  const [stem, ...suffixes] = parts.pop()!.split('.')
  const extension = suffixes.pop()
  return [
    ...parts.filter(part => !isLocale(part)),
    [stem, ...suffixes.filter(part => !isLocale(part)), ...(extension === undefined ? [] : [extension])].join('.'),
  ].join('/')
}

/** Key of an asset inside its type's manifest group. */
export function manifestAssetKey(asset: Pick<AssetInfo, 'type' | 'relativePath'>, locale: string): string {
  const relativePath = stripLocaleFromRelativePath(asset.relativePath, locale)
  const [first, ...rest] = relativePath.split('/')
  return asset.type === 'characters' || first?.toLowerCase() === asset.type
    ? rest.join('/')
    : relativePath
}

/** `assetName` of a compiled QuaScript. It equals the manifest key, so equal file names in different folders stay apart. */
export function quaScriptAssetName(asset: Pick<AssetInfo, 'type' | 'relativePath'>, locale: string): string {
  return manifestAssetKey(asset, locale).replace(/\.qs$/i, '.js')
}

export function defaultScriptModuleId(packageId: string, assetName: string): string {
  return `${packageId}.${assetName.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '.')}`
}

/**
 * Find the manifest entry that declares a compiled script. An entry may name the script by its full
 * path, or by its file name alone while only one script has that name.
 */
export function findScriptEntry(
  runtimePackage: Pick<RuntimePackageManifest, 'scripts'> | undefined,
  assetName: string,
  allAssetNames: Iterable<string>,
): RuntimePackageScriptManifest | undefined {
  const entries = (runtimePackage?.scripts || []).map(script => ({
    script,
    name: script.assetName.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/^scripts\//i, '').replace(/\.qs$/i, '.js'),
  }))
  const exact = entries.find(entry => entry.name === assetName)
  if (exact)
    return exact.script

  const names = new Set(allAssetNames)
  const fileName = assetName.split('/').pop()!
  const loose = entries.find(entry => entry.name === fileName && !names.has(entry.name))
  if (!loose)
    return undefined
  const matches = [...names].filter(name => name.split('/').pop() === fileName)
  if (matches.length > 1)
    throw new Error(`Script "${loose.script.id}" names "${loose.script.assetName}", which matches ${matches.sort().join(' and ')}. Use the path below scripts/.`)
  return loose.script
}

function normalizeLocale(locale: string): string {
  return locale.toLowerCase().replace(/_/g, '-')
}
