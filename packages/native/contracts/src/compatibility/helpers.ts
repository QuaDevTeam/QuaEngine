import type { RendererTargetCapability } from '../host/capabilities'
import type { RuntimePackageNativeRendererCompatibility } from './index'
import { isCapabilityCompatible } from '../host/capabilities'

export function normalizeNativeRendererCompatibility(
  compatibility: RuntimePackageNativeRendererCompatibility | undefined,
): RuntimePackageNativeRendererCompatibility | undefined {
  if (!compatibility)
    return undefined

  return {
    ...compatibility,
    packageName: compatibility.packageName || compatibility.rendererPackage || compatibility.renderer,
    versionRange: compatibility.versionRange || compatibility.rendererVersion || compatibility.version,
    capabilities: uniqueStrings([
      ...(compatibility.capabilities || []),
      ...(compatibility.capabilityIds || []),
    ]),
    optionalCapabilities: uniqueStrings([
      ...(compatibility.optionalCapabilities || []),
      ...(compatibility.optionalCapabilityIds || []),
    ]),
  }
}

export function hasCompatibleCapability(capabilities: readonly RendererTargetCapability[], required: string): boolean {
  return capabilities.some(capability => isCapabilityCompatible(required, capability.id))
}

export function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values))
}

export function hasCapabilityFieldValue(
  capabilities: readonly RendererTargetCapability[],
  field: 'assetKinds' | 'intentEvents' | 'qssFeatures' | 'quiComponents',
  required: string,
): boolean {
  return capabilities.some(capability => (capability[field] || []).includes(required))
}

export function satisfiesNativeRendererVersionRange(version: string, range: string): boolean {
  const normalized = range.trim()
  if (!normalized || normalized === '*')
    return true

  const actual = parseSemver(version)
  if (normalized.startsWith('^')) {
    const target = parseSemver(normalized.slice(1))
    if (!actual || !target)
      return false
    if (compareParsedSemver(actual, target) < 0)
      return false
    if (target.major > 0)
      return actual.major === target.major
    if (target.minor > 0)
      return actual.major === 0 && actual.minor === target.minor
    return actual.major === 0 && actual.minor === 0 && actual.patch === target.patch
  }

  if (normalized.startsWith('>=')) {
    const target = parseSemver(normalized.slice(2))
    if (!actual || !target)
      return false
    return compareParsedSemver(actual, target) >= 0
  }

  const exactTarget = parseSemver(normalized)
  if (actual && exactTarget)
    return compareParsedSemver(actual, exactTarget) === 0
  return version.trim() === normalized
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

function parseSemver(input: string): ParsedSemver | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim())
  if (!match)
    return undefined
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

function compareParsedSemver(left: ParsedSemver, right: ParsedSemver): number {
  if (left.major !== right.major)
    return left.major - right.major
  if (left.minor !== right.minor)
    return left.minor - right.minor
  if (left.patch !== right.patch)
    return left.patch - right.patch
  if (left.prerelease.length === 0 && right.prerelease.length === 0)
    return 0
  if (left.prerelease.length === 0)
    return 1
  if (right.prerelease.length === 0)
    return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const a = left.prerelease[index]
    const b = right.prerelease[index]
    if (a === undefined)
      return -1
    if (b === undefined)
      return 1
    if (a === b)
      continue
    const aNum = /^\d+$/.test(a) ? Number.parseInt(a, 10) : undefined
    const bNum = /^\d+$/.test(b) ? Number.parseInt(b, 10) : undefined
    if (aNum !== undefined && bNum !== undefined)
      return aNum - bNum
    if (aNum !== undefined)
      return -1
    if (bNum !== undefined)
      return 1
    return a.localeCompare(b)
  }
  return 0
}
