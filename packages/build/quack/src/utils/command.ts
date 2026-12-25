import { spawn } from 'node:child_process'
import { basename } from 'node:path'

/** Run a program until it exits; its error output becomes the message of a failure. */
export function runCommand(command: string, args: readonly string[], timeoutMs: number, cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] })

    let stderr = ''
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })

    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })

    child.once('close', (code) => {
      clearTimeout(timeout)
      if (timedOut) {
        reject(new Error(`${basename(command)} timed out after ${timeoutMs}ms`))
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      reject(new Error(`${basename(command)} exited with code ${code}${stderr ? `: ${stderr.trim()}` : ''}`))
    })
  })
}
