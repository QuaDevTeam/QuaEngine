import type { EditorAudioEffects, EditorAudioEffectsResult } from '@quajs/editor-core'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectPath } from '../project-service/asset-files.js'
import { runTool } from './process.js'

/**
 * Runs `quack audio` in its own process, since `custom` and `command` steps execute
 * project code. Listing effects only reads the configuration.
 */
export class AudioEffects {
  private readonly operations = new Map<string, { controller: AbortController, done: Promise<unknown> }>()
  constructor(private readonly run = runTool) {}

  list(root: string, environment: NodeJS.ProcessEnv): Promise<EditorAudioEffects> {
    return this.quack('list', root, environment, async (directory, quack) => {
      const file = join(directory, 'effects.json')
      await quack(['effects', '--result-file', file])
      return JSON.parse(await readFile(file, 'utf8')) as EditorAudioEffects
    })
  }

  /** Render one recording into a temporary file. A new request replaces the previous one. */
  preview(root: string, path: string, effect: string, environment: NodeJS.ProcessEnv): Promise<ArrayBuffer> {
    return this.quack('preview', root, environment, async (directory, quack) => {
      if (typeof effect !== 'string' || !effect || effect.startsWith('-'))
        throw new Error('无效的音效名称。')
      const input = await projectPath(root, path)
      const output = join(directory, 'preview.wav')
      await quack(['process', input, output, '--effect', effect])
      return new Uint8Array(await readFile(output)).buffer
    })
  }

  process(root: string, environment: NodeJS.ProcessEnv): Promise<EditorAudioEffectsResult> {
    if (this.operations.has('process'))
      throw new Error('录音正在处理中。')
    return this.quack('process', root, environment, async (directory, quack) => {
      const file = join(directory, 'result.json')
      await quack(['process', '--result-file', file])
      return JSON.parse(await readFile(file, 'utf8')) as EditorAudioEffectsResult
    })
  }

  async cancel(): Promise<void> {
    const operations = [...this.operations.values()]
    operations.forEach(({ controller }) => controller.abort())
    await Promise.allSettled(operations.map(({ done }) => done))
  }

  private async quack<T>(kind: string, root: string, environment: NodeJS.ProcessEnv, action: (directory: string, quack: (args: string[]) => Promise<void>) => Promise<T>): Promise<T> {
    this.operations.get(kind)?.controller.abort()
    const controller = new AbortController()
    const execute = async () => {
      const env = { ...environment }
      delete env.NODE_OPTIONS
      delete env.ELECTRON_RUN_AS_NODE
      const cli = join(dirname(fileURLToPath(import.meta.resolve('@quajs/quack/project'))), 'cli/index.js')
      const directory = await mkdtemp(join(tmpdir(), 'qua-audio-effects-'))
      try {
        return await action(directory, async (args) => {
          try {
            await this.run('node', [cli, 'audio', ...args], root, { signal: controller.signal, env, report: () => {} })
          }
          catch (error) {
            controller.signal.throwIfAborted()
            // Quack prints one line that names the file and the reason.
            const message = error instanceof Error ? error.message : String(error)
            throw new Error(/❌ [^:]+: ([\s\S]+)$/u.exec(message)?.[1].trim() || message)
          }
        })
      }
      finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
    const done = execute()
    const operation = { controller, done }
    this.operations.set(kind, operation)
    try {
      return await done
    }
    finally {
      if (this.operations.get(kind) === operation)
        this.operations.delete(kind)
    }
  }
}
