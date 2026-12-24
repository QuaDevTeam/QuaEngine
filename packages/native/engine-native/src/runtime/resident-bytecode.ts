import type { NativeRuntimeModuleEvaluator } from './module-loader'

interface ResidentBytecodeGlobals {
  /** Installed by the Native host in packaged Hermes apps. */
  __quaNativeEvaluateBytecode?: (bytes: Uint8Array, sourceUrl: string) => unknown
  /** Read by the bytecode that Quack emits for runtime packages. */
  __quaDirectSharedModules?: Readonly<Record<string, unknown>>
}

/**
 * Creates the `directModuleEvaluator` for a packaged Hermes app. Runtime-package bytecode
 * runs in the app's own heap and imports the app's instances of `sharedModules`, keyed by
 * import specifier.
 *
 * Hermes does not validate bytecode, so use this only behind a trust policy that requires
 * signatures, and never as the evaluator for sandboxed packages.
 */
export function createNativeResidentBytecodeEvaluator(
  sharedModules: Readonly<Record<string, unknown>>,
): NativeRuntimeModuleEvaluator {
  const globals = globalThis as ResidentBytecodeGlobals
  const evaluate = globals.__quaNativeEvaluateBytecode
  if (!evaluate)
    throw new Error('Resident bytecode evaluation is only available in a packaged Native app that runs on Hermes.')
  Object.defineProperty(globals, '__quaDirectSharedModules', {
    value: Object.freeze({ ...sharedModules }),
    configurable: true,
  })
  return ({ assetName, bytes, packageId }) => evaluate(bytes, `${packageId}/${assetName}`)
}
