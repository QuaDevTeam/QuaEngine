import type { NativeTextureOptions } from './core/types'

export type QuaNativeDistributionJsExecution = 'aot' | 'jit' | 'auto'

export type QuaNativeDistributionPlatform = 'macos' | 'windows' | 'linux' | 'ios' | 'ios-simulator' | 'android'

export interface QuaProjectNativeDistribution {
  /**
   * Production JavaScript execution mode across Native targets.
   * Defaults to `'aot'` (Hermes bytecode compiled during the build, no JIT).
   * `'auto'` also selects `'aot'`. `'jit'` is strictly rejected on JIT-forbidden platforms
   * (`ios`, `ios-simulator`, and `macos` with `mac-app-store` or `allowJit: false`).
   */
  jsExecution?: QuaNativeDistributionJsExecution
  /** Override the common texture settings for desktop release packages. */
  desktopTextures?: NativeTextureOptions
  macos?: {
    minimumSystemVersion?: string
    /** Keychain identity name or SHA-1. No private key is stored in the project. */
    signing?: {
      mode: 'adhoc' | 'developer-id' | 'mac-app-store'
      identity?: string
      entitlements?: string
      allowJit?: boolean
    }
    /** A profile previously stored with xcrun notarytool store-credentials. */
    notarization?: { enabled: boolean, keychainProfile?: string }
  }
}

export function isNativePlatformJitForbidden(
  platform: QuaNativeDistributionPlatform,
  distribution?: QuaProjectNativeDistribution,
): boolean {
  if (platform === 'ios' || platform === 'ios-simulator')
    return true
  if (platform === 'macos') {
    const signing = distribution?.macos?.signing
    if (signing?.mode === 'mac-app-store' || signing?.allowJit === false)
      return true
  }
  return false
}

export function resolveNativeDistributionJsExecution(
  platform: QuaNativeDistributionPlatform,
  distribution?: QuaProjectNativeDistribution,
): 'aot' | 'jit' {
  const requested = distribution?.jsExecution ?? 'aot'
  const resolved = requested === 'auto' ? 'aot' : requested
  if (resolved === 'jit' && isNativePlatformJitForbidden(platform, distribution)) {
    throw new Error(
      `Native ${platform} distribution forbids runtime JIT execution; use targets.native.distribution.jsExecution: "aot".`,
    )
  }
  return resolved
}

export function normalizeNativeDistribution(value: unknown): QuaProjectNativeDistribution {
  if (value === undefined)
    return {}
  const fail = (): never => {
    throw new Error('Invalid targets.native.distribution: use jsExecution, desktopTextures, or macos with signing and notarization settings.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return fail()
  const { macos, desktopTextures, jsExecution } = value as QuaProjectNativeDistribution
  if (jsExecution !== undefined && !['aot', 'jit', 'auto'].includes(jsExecution)) {
    throw new Error('Invalid targets.native.distribution.jsExecution. Expected "aot", "jit", or "auto".')
  }
  if (desktopTextures !== undefined && (!desktopTextures || !['auto', 'astc', 'bc7'].includes(desktopTextures.format)
    || (desktopTextures.ktx !== undefined && (typeof desktopTextures.ktx !== 'string' || !desktopTextures.ktx.trim()))
    || (desktopTextures.paths !== undefined && (!Array.isArray(desktopTextures.paths) || desktopTextures.paths.some(path => typeof path !== 'string' || !path))))) {
    throw new Error('Invalid targets.native.distribution.desktopTextures. Use format auto, astc or bc7 and optional paths or ktx.')
  }
  const base: QuaProjectNativeDistribution = {
    ...(jsExecution !== undefined ? { jsExecution } : {}),
    ...(desktopTextures ? { desktopTextures } : {}),
  }
  if (macos === undefined)
    return base
  if (!macos || typeof macos !== 'object' || Array.isArray(macos))
    return fail()
  const { signing, notarization, minimumSystemVersion } = macos
  for (const text of [minimumSystemVersion, signing?.identity, signing?.entitlements, notarization?.keychainProfile]) {
    if (text !== undefined && (typeof text !== 'string' || !text.trim() || [...text].some(character => character.charCodeAt(0) < 32)))
      return fail()
  }
  if (minimumSystemVersion && !/^\d+\.\d+(?:\.\d+)?$/u.test(minimumSystemVersion))
    return fail()
  if (signing) {
    if (!['adhoc', 'developer-id', 'mac-app-store'].includes(signing.mode))
      return fail()
    if ((signing.mode === 'developer-id' || signing.mode === 'mac-app-store') && (!signing.identity || signing.identity === '-'))
      return fail()
    if (signing.allowJit !== undefined && typeof signing.allowJit !== 'boolean')
      return fail()
    if (signing.mode === 'mac-app-store' && signing.allowJit === true)
      throw new Error('Mac App Store signing forbids com.apple.security.cs.allow-jit; use Hermes AOT.')
  }
  if (notarization && typeof notarization.enabled !== 'boolean')
    return fail()
  if (notarization?.enabled && (signing?.mode !== 'developer-id' || !notarization.keychainProfile))
    throw new Error('macOS notarization requires developer-id signing and a Keychain profile.')
  return {
    ...base,
    macos: {
      minimumSystemVersion,
      signing: signing && {
        mode: signing.mode,
        identity: signing.identity,
        entitlements: signing.entitlements,
        ...(signing.allowJit !== undefined ? { allowJit: signing.allowJit } : {}),
      },
      notarization: notarization && {
        enabled: notarization.enabled,
        keychainProfile: notarization.keychainProfile,
      },
    },
  }
}
