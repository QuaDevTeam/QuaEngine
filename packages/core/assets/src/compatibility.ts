import type {
  CompatibilityEvaluation,
  CompatibilityFailure,
  RuntimeCompatibilityContext,
  VersionCompatibility,
} from './types'
import { compareSemverVersions, isSemverAtLeast, isValidSemverVersion, parseSemverVersion } from '@quajs/utils'

const COMPARATOR_PATTERN = /^(>=|<=|[><^~=])?(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)$/i

export function isValidSemverConstraint(constraint: string): boolean {
  const parts = constraint.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) {
    return false
  }
  return parts.every(part => COMPARATOR_PATTERN.test(part))
}

export function satisfiesSemverConstraint(version: string, constraint: string): boolean {
  if (!isValidSemverVersion(version) || !isValidSemverConstraint(constraint)) {
    return false
  }
  const parts = constraint.trim().split(/\s+/).filter(Boolean)
  return parts.every(part => satisfiesSingleComparator(version, part))
}

function satisfiesSingleComparator(version: string, comparator: string): boolean {
  const match = COMPARATOR_PATTERN.exec(comparator)
  if (!match) {
    return false
  }
  const operator = match[1] || '='
  const target = match[2]
  if (operator === '=') {
    return compareSemverVersions(version, target) === 0
  }
  if (operator === '>=') {
    return compareSemverVersions(version, target) >= 0
  }
  if (operator === '<=') {
    return compareSemverVersions(version, target) <= 0
  }
  if (operator === '>') {
    return compareSemverVersions(version, target) > 0
  }
  if (operator === '<') {
    return compareSemverVersions(version, target) < 0
  }
  const targetParsed = parseSemverVersion(target)
  const actualParsed = parseSemverVersion(version)
  if (compareSemverVersions(version, target) < 0) {
    return false
  }
  if (operator === '^') {
    if (targetParsed.major > 0) {
      return actualParsed.major === targetParsed.major
    }
    if (targetParsed.minor > 0) {
      return actualParsed.major === 0 && actualParsed.minor === targetParsed.minor
    }
    return actualParsed.major === 0 && actualParsed.minor === 0 && actualParsed.patch === targetParsed.patch
  }
  // '~' allows patch-level changes within the same major.minor
  return actualParsed.major === targetParsed.major && actualParsed.minor === targetParsed.minor
}

export function assertValidAppVersion(appVersion: string | undefined): void {
  if (appVersion !== undefined && !isValidSemverVersion(appVersion)) {
    throw new Error(`Invalid appVersion "${appVersion}".`)
  }
}

export function assertValidCompatibility(
  compatibility: VersionCompatibility | undefined,
  subject = 'Resource',
): void {
  if (!compatibility) {
    return
  }
  if (compatibility.minGameVersion && !isValidSemverVersion(compatibility.minGameVersion)) {
    throw new Error(`${subject} has invalid minGameVersion "${compatibility.minGameVersion}".`)
  }
  if (compatibility.maxGameVersion && !isValidSemverVersion(compatibility.maxGameVersion)) {
    throw new Error(`${subject} has invalid maxGameVersion "${compatibility.maxGameVersion}".`)
  }
  if (
    compatibility.minGameVersion
    && compatibility.maxGameVersion
    && compareSemverVersions(compatibility.minGameVersion, compatibility.maxGameVersion) > 0
  ) {
    throw new Error(`${subject} has minGameVersion "${compatibility.minGameVersion}" greater than maxGameVersion "${compatibility.maxGameVersion}".`)
  }
  if (compatibility.engineContractVersion && !isValidSemverConstraint(compatibility.engineContractVersion)) {
    throw new Error(`${subject} has invalid engineContractVersion "${compatibility.engineContractVersion}".`)
  }
  if (compatibility.hostContractVersion && !isValidSemverConstraint(compatibility.hostContractVersion)) {
    throw new Error(`${subject} has invalid hostContractVersion "${compatibility.hostContractVersion}".`)
  }
  for (const [pluginId, constraint] of Object.entries(compatibility.pluginContracts || {})) {
    if (!isValidSemverConstraint(constraint)) {
      throw new Error(`${subject} has invalid plugin contract "${pluginId}: ${constraint}".`)
    }
  }
}

function normalizeCompatibilityContext(
  appVersionOrContext: string | RuntimeCompatibilityContext | undefined,
): RuntimeCompatibilityContext {
  if (typeof appVersionOrContext === 'string' || appVersionOrContext === undefined) {
    return { appVersion: appVersionOrContext }
  }
  return appVersionOrContext
}

export function evaluateCompatibility(
  compatibility: VersionCompatibility | undefined,
  appVersionOrContext: string | RuntimeCompatibilityContext | undefined,
  subject = 'Resource',
): CompatibilityEvaluation {
  if (!compatibility) {
    return { compatible: true, upgradeCandidate: false, failures: [] }
  }

  const context = normalizeCompatibilityContext(appVersionOrContext)
  const appVersion = context.appVersion
  const failures: CompatibilityFailure[] = []

  const minGameVersion = compatibility.minGameVersion
  const maxGameVersion = compatibility.maxGameVersion
  if (minGameVersion && !isValidSemverVersion(minGameVersion)) {
    failures.push({
      reason: 'invalid-min-game-version',
      message: `${subject} has invalid minGameVersion "${minGameVersion}".`,
      expected: minGameVersion,
    })
  }
  if (maxGameVersion && !isValidSemverVersion(maxGameVersion)) {
    failures.push({
      reason: 'invalid-max-game-version',
      message: `${subject} has invalid maxGameVersion "${maxGameVersion}".`,
      expected: maxGameVersion,
    })
  }

  if (minGameVersion || maxGameVersion) {
    if (!appVersion) {
      if (minGameVersion) {
        failures.push({
          reason: 'missing-app-version',
          message: `${subject} requires game version ${minGameVersion} or newer, but no appVersion was provided.`,
          expected: minGameVersion,
        })
      }
      else if (maxGameVersion) {
        failures.push({
          reason: 'missing-app-version',
          message: `${subject} requires game version at most ${maxGameVersion}, but no appVersion was provided.`,
          expected: maxGameVersion,
        })
      }
    }
    else if (!isValidSemverVersion(appVersion)) {
      failures.push({
        reason: 'invalid-app-version',
        message: `Invalid appVersion "${appVersion}".`,
        actual: appVersion,
      })
    }
    else {
      if (minGameVersion && isValidSemverVersion(minGameVersion) && !isSemverAtLeast(appVersion, minGameVersion)) {
        failures.push({
          reason: 'game-version-too-old',
          message: `${subject} requires game version ${minGameVersion} or newer. Current appVersion is ${appVersion}; upgrade the game before upgrading resources.`,
          expected: `>=${minGameVersion}`,
          actual: appVersion,
        })
      }
      if (maxGameVersion && isValidSemverVersion(maxGameVersion) && compareSemverVersions(appVersion, maxGameVersion) > 0) {
        failures.push({
          reason: 'game-version-too-new',
          message: `${subject} supports game version up to ${maxGameVersion}, but current appVersion is ${appVersion}. Package migration is required.`,
          expected: `<=${maxGameVersion}`,
          actual: appVersion,
        })
      }
    }
  }

  if (compatibility.engineContractVersion) {
    if (!isValidSemverConstraint(compatibility.engineContractVersion)) {
      failures.push({
        reason: 'invalid-contract-constraint',
        contract: 'engine',
        expected: compatibility.engineContractVersion,
        message: `${subject} has invalid engineContractVersion "${compatibility.engineContractVersion}".`,
      })
    }
    else if (context.engineContractVersion && !satisfiesSemverConstraint(context.engineContractVersion, compatibility.engineContractVersion)) {
      failures.push({
        reason: 'engine-contract-mismatch',
        contract: 'engine',
        expected: compatibility.engineContractVersion,
        actual: context.engineContractVersion,
        message: `${subject} requires engine contract ${compatibility.engineContractVersion}, but current engine contract is ${context.engineContractVersion}.`,
      })
    }
  }

  if (compatibility.hostContractVersion) {
    if (!isValidSemverConstraint(compatibility.hostContractVersion)) {
      failures.push({
        reason: 'invalid-contract-constraint',
        contract: 'host',
        expected: compatibility.hostContractVersion,
        message: `${subject} has invalid hostContractVersion "${compatibility.hostContractVersion}".`,
      })
    }
    else if (context.hostContractVersion && !satisfiesSemverConstraint(context.hostContractVersion, compatibility.hostContractVersion)) {
      failures.push({
        reason: 'host-contract-mismatch',
        contract: 'host',
        expected: compatibility.hostContractVersion,
        actual: context.hostContractVersion,
        message: `${subject} requires host contract ${compatibility.hostContractVersion}, but current host contract is ${context.hostContractVersion}.`,
      })
    }
  }

  if (compatibility.pluginContracts && context.pluginContracts) {
    for (const [pluginId, constraint] of Object.entries(compatibility.pluginContracts)) {
      if (!isValidSemverConstraint(constraint)) {
        failures.push({
          reason: 'invalid-contract-constraint',
          contract: `plugin:${pluginId}`,
          expected: constraint,
          message: `${subject} has invalid plugin contract "${pluginId}: ${constraint}".`,
        })
        continue
      }
      const actual = context.pluginContracts[pluginId]
      if (!actual) {
        failures.push({
          reason: 'plugin-contract-mismatch',
          contract: `plugin:${pluginId}`,
          expected: constraint,
          message: `${subject} requires plugin "${pluginId}" contract ${constraint}, but that plugin is not installed.`,
        })
      }
      else if (!satisfiesSemverConstraint(actual, constraint)) {
        failures.push({
          reason: 'plugin-contract-mismatch',
          contract: `plugin:${pluginId}`,
          expected: constraint,
          actual,
          message: `${subject} requires plugin "${pluginId}" contract ${constraint}, but active version is ${actual}.`,
        })
      }
    }
  }

  const upgradeCandidate = failures.length > 0 && failures.every(failure =>
    failure.reason === 'game-version-too-new'
    || failure.reason === 'engine-contract-mismatch'
    || failure.reason === 'host-contract-mismatch'
    || failure.reason === 'plugin-contract-mismatch',
  )

  return {
    compatible: failures.length === 0,
    upgradeCandidate,
    failures,
  }
}

export function getCompatibilityErrors(
  compatibility: VersionCompatibility | undefined,
  appVersionOrContext: string | RuntimeCompatibilityContext | undefined,
  subject = 'Resource',
): string[] {
  return evaluateCompatibility(compatibility, appVersionOrContext, subject).failures.map(failure => failure.message)
}

export function assertCompatibleGameVersion(
  compatibility: VersionCompatibility | undefined,
  appVersionOrContext: string | RuntimeCompatibilityContext | undefined,
  subject = 'Resource',
): void {
  const errors = getCompatibilityErrors(compatibility, appVersionOrContext, subject)
  if (errors.length > 0) {
    throw new Error(errors.join(' '))
  }
}

export function isCompatibleWithGameVersion(
  compatibility: VersionCompatibility | undefined,
  appVersionOrContext: string | RuntimeCompatibilityContext | undefined,
): boolean {
  return evaluateCompatibility(compatibility, appVersionOrContext).compatible
}
