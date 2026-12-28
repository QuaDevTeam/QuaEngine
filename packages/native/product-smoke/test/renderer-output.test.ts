import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { runNativeRendererSmokeFrame } from './real-js-bridge'

// A process may exit before Node delivers the final bytes on its output pipes.
vi.mock('node:child_process', () => ({
  spawn() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    })
    setImmediate(() => {
      child.emit('exit', 0, null)
      child.stdout.end('Qua native renderer smoke json: {"revision":1}\n')
      child.stderr.end()
      child.emit('close', 0, null)
    })
    return child
  },
}))

it('reads renderer output delivered between process exit and pipe closure', async () => {
  await expect(runNativeRendererSmokeFrame({})).resolves.toEqual({ revision: 1 })
})
