import { basename } from 'node:path'
import process from 'node:process'
import { buildRunner } from '../production/process'
import { hideLocalPaths } from './cargo-local-paths'

export interface HostLibraryBuildOptions {
  manifestPath: string
  /** Platform file name, such as `libquajs_godot_runtime.dylib`. */
  library: string
  targetDirectory: string
  release: boolean
  features: string[]
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  onLog?: (text: string) => void
}

/**
 * Builds the native library of a scene host and returns the path cargo reports. Cargo or its
 * configuration can overrule the target directory, where an outdated library may then remain.
 */
export async function buildHostLibrary(options: HostLibraryBuildOptions): Promise<string> {
  const environment = { ...process.env, ...options.env, CARGO_TARGET_DIR: options.targetDirectory }
  const { args, env } = options.release ? hideLocalPaths(options.manifestPath, environment) : { args: [], env: environment }
  const run = buildRunner(process.cwd(), env, options.signal, options.onLog)
  const output = await run('cargo', ['build', '--locked', '--manifest-path', options.manifestPath, ...(options.release ? ['--release'] : []), '--no-default-features', '--features', options.features.join(','), ...args, '--message-format=json-render-diagnostics'])
  const files = output.split('\n').flatMap((line): string[] => {
    try {
      const record = JSON.parse(line)
      return record.reason === 'compiler-artifact' ? record.filenames : []
    }
    catch { return [] }
  })
  const file = files.reverse().find(path => basename(path) === options.library)
  if (!file)
    throw new Error(`Cargo did not report ${options.library}.`)
  return file
}
