import type { AssetChange, AssetChangeTarget, AssetType, StoredBundle } from './types'

const targetIndexes = new WeakMap<AssetChange, ReadonlySet<string>>()

/**
 * Whether a change can alter what looking up `type`/`name` returns.
 *
 * Changes that do not say which assets they cover, such as a locale switch,
 * count as affecting everything.
 */
export function isAssetAffectedByChange(change: AssetChange, type: AssetType, name: string): boolean {
  const index = readTargetIndex(change)
  return !index || index.has(targetKey(type, name))
}

/** The logical assets of several bundles, without duplicates. */
export function collectBundleChangeTargets(
  bundles: readonly (StoredBundle | undefined)[],
  aliases: Readonly<Record<string, string>> = {},
): AssetChangeTarget[] {
  const targets = new Map<string, AssetChangeTarget>()
  const add = (type: AssetType, name: string, path?: string) => {
    targets.set(JSON.stringify([type, name, path]), path && path !== name ? { type, name, path } : { type, name })
  }
  for (const bundle of bundles) {
    for (const [type, records] of Object.entries(bundle?.manifest.assets || {})) {
      for (const [key, asset] of Object.entries(records || {})) {
        add(type as AssetType, asset.name || key, asset.path)
        for (const name of [key, asset.relativePath]) {
          if (name && name !== asset.name && !matchesPath(asset.path, name))
            add(type as AssetType, name)
        }
      }
    }
  }
  addAliasTargets(targets, aliases, add)
  return [...targets.values()]
}

/** An alias resolves to its target only while no asset has the alias name itself, so either can change it. */
function addAliasTargets(
  targets: ReadonlyMap<string, AssetChangeTarget>,
  aliases: Readonly<Record<string, string>>,
  add: (type: AssetType, name: string) => void,
): void {
  const entries = Object.entries(aliases)
  if (entries.length === 0)
    return
  // Aliases may point at other aliases, up to the depth the asset lookup follows.
  for (let depth = 0; depth < 4; depth++) {
    const known = [...targets.values()]
    for (const [from, to] of entries) {
      for (const target of known) {
        if (to !== target.name && to !== `${target.type}/${target.name}` && !matchesPath(target.path, to))
          continue
        add(target.type, from.startsWith(`${target.type}/`) ? from.slice(target.type.length + 1) : from)
      }
    }
    if (targets.size === known.length)
      return
  }
}

function matchesPath(path: string | undefined, name: string): boolean {
  return path === name || path?.endsWith(`/${name}`) === true
}

function readTargetIndex(change: AssetChange): ReadonlySet<string> | undefined {
  const cached = targetIndexes.get(change)
  if (cached)
    return cached
  const targets = change.assets || readSingleTarget(change)
  if (!targets)
    return undefined
  const index = new Set<string>()
  for (const target of targets) {
    for (const value of [target.name, target.path]) {
      if (!value)
        continue
      index.add(targetKey(target.type, value))
      // Lookups match any trailing part of a path that starts at a slash.
      for (let slash = value.indexOf('/'); slash !== -1; slash = value.indexOf('/', slash + 1))
        index.add(targetKey(target.type, value.slice(slash + 1)))
    }
  }
  targetIndexes.set(change, index)
  return index
}

function readSingleTarget(change: AssetChange): AssetChangeTarget[] | undefined {
  return change.record
    ? [{ type: change.record.type, name: change.record.name, path: change.record.path }]
    : undefined
}

function targetKey(type: AssetType, name: string): string {
  return `${type}\0${name}`
}
