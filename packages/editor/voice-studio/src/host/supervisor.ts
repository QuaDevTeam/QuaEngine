import type { EditorHostPlugin } from '@quajs/editor-core'
import type { ChildProcess } from 'node:child_process'
import type { VoiceStudioConnectionInfo } from '../contracts.js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VOICE_STUDIO_ID } from '../contracts.js'

export interface VoiceStudioHostContext {
  binaryPath?: string
  modelRepo?: string
}

async function allocateLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 37419
      server.close(() => resolvePort(port))
    })
  })
}

function resolveDaemonBinary(explicit?: string): string | undefined {
  const candidates = [
    explicit,
    process.env.QUATTS_DAEMON_BIN,
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../quatts/quatts-rs/target/release/quatts-daemon'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../QuaTTS/quatts-rs/target/release/quatts-daemon'),
    resolve(process.cwd(), '../quatts/quatts-rs/target/release/quatts-daemon'),
    resolve(process.cwd(), '../QuaTTS/quatts-rs/target/release/quatts-daemon'),
  ].filter((p): p is string => Boolean(p))
  return candidates.find(p => existsSync(p))
}

async function isDaemonReady(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(new URL('/v1/health', baseUrl), { signal: AbortSignal.timeout(1200), redirect: 'error' })
    return res.ok && (await res.json() as { service?: string }).service === 'quatts-daemon'
  }
  catch { return false }
}

async function projectFile(root: string, value: unknown): Promise<string> {
  if (typeof value !== 'string' || !value)
    throw new Error('Missing project file.')
  const path = await realpath(resolve(root, value))
  const rel = relative(await realpath(root), path)
  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`))
    throw new Error('File is outside the current project.')
  return path
}

const voiceWrites = new Set([
  '/v1/project/scan',
  '/v1/voices/seed',
  '/v1/voices/preview-dsp',
  '/v1/voices/bake',
  '/v1/takes/reroll',
  '/v1/chapter/auto-heal',
  '/v1/chapter/pack-qaab',
])

/** Lazy local process supervisor for `quatts-daemon` (mirrors QuaEditor's `novel-writer` pattern). */
export class VoiceStudioDaemonSupervisor {
  private disposed = false
  private child?: ChildProcess
  private connection?: VoiceStudioConnectionInfo
  private starting?: Promise<VoiceStudioConnectionInfo>

  constructor(private readonly context: VoiceStudioHostContext = {}) {}

  async ensureRunning(): Promise<VoiceStudioConnectionInfo> {
    if (this.disposed)
      throw new Error('Voice Studio is closed.')
    if (this.connection && (!this.child || (this.child.exitCode === null && this.child.signalCode === null)))
      return this.connection
    if (this.starting)
      return this.starting
    this.starting = this.startInternal()
    try {
      return await this.starting
    }
    finally {
      this.starting = undefined
    }
  }

  private async startInternal(): Promise<VoiceStudioConnectionInfo> {
    // A stale dev process may predate the installed extractor and hash format.
    // Prefer the local binary unless the connection was explicitly configured.
    const bin = resolveDaemonBinary(this.context.binaryPath)
    const devUrl = process.env.QUATTS_DAEMON_URL ?? 'http://127.0.0.1:37419'
    const origin = new URL(devUrl)
    if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) || origin.username || origin.password)
      throw new Error('QUATTS_DAEMON_URL must be a loopback HTTP address.')
    if ((!bin || process.env.QUATTS_DAEMON_URL || process.env.QUATTS_DAEMON_TOKEN) && await isDaemonReady(origin.origin)) {
      if (this.disposed)
        throw new Error('Voice Studio is closed.')
      return this.connection = { baseUrl: origin.origin, token: process.env.QUATTS_DAEMON_TOKEN }
    }
    if (!bin) {
      throw new Error(
        'quatts-daemon binary not found. Build quatts-rs (`cargo build --release -p quatts-daemon`) or set QUATTS_DAEMON_BIN.',
      )
    }

    const port = await allocateLoopbackPort()
    const token = randomUUID()
    if (this.disposed)
      throw new Error('Voice Studio is closed.')
    const args = ['--host', '127.0.0.1', '--port', String(port)]
    if (this.context.modelRepo)
      args.push('--model', this.context.modelRepo)

    const child = spawn(bin, args, {
      stdio: 'ignore',
      env: { ...process.env, QUATTS_DAEMON_TOKEN: token },
    })
    this.child = child
    let spawnError: Error | undefined
    child.once('error', (error) => {
      spawnError = error
    })
    child.once('close', () => {
      if (this.child === child) {
        this.child = undefined
        this.connection = undefined
      }
    })

    const baseUrl = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (spawnError)
        throw spawnError
      if (this.disposed || child.exitCode !== null || child.signalCode !== null)
        throw new Error('quatts-daemon stopped during startup.')
      if (await isDaemonReady(baseUrl) && !this.disposed) {
        this.connection = { baseUrl, token }
        return this.connection
      }
      await new Promise(r => setTimeout(r, 150))
    }

    child.kill()
    throw new Error('Timed out waiting for quatts-daemon /v1/health')
  }

  async request(projectRoot: string, path: string, body?: string) {
    const local = new URL('http://localhost')
    const url = new URL(path, local)
    if (url.origin !== local.origin || url.username || url.password || url.hash)
      throw new Error('Invalid daemon path.')
    const write = voiceWrites.has(url.pathname) || /^\/v1\/takes\/[\w.-]+\/pin$/.test(url.pathname)
    const read = ['/v1/voices', '/v1/audio', '/v1/health'].includes(url.pathname)
    if ((!read && !write) || write !== (body !== undefined))
      throw new Error('Unknown Voice Studio operation.')
    const data = write ? JSON.parse(body!) as Record<string, unknown> : undefined
    if (write && (!data || typeof data !== 'object' || Array.isArray(data)))
      throw new Error('Invalid daemon request.')
    if (data && url.pathname !== '/v1/voices/preview-dsp' && data.project_root !== projectRoot)
      throw new Error('Voice Studio project changed.')
    if (url.pathname === '/v1/voices' && url.searchParams.get('project_root') !== projectRoot)
      throw new Error('Voice Studio project changed.')
    if (data?.scenes_path !== undefined)
      data.scenes_path = await projectFile(projectRoot, data.scenes_path)
    if (data?.seed_audio_path !== undefined)
      data.seed_audio_path = await projectFile(projectRoot, data.seed_audio_path)
    if (url.pathname === '/v1/audio')
      url.searchParams.set('path', await projectFile(projectRoot, url.searchParams.get('path')))
    for (const id of [data?.character_id, data?.chapter_id, data?.line_id]) {
      if (id !== undefined && (typeof id !== 'string' || /[/\\:\0]/.test(id) || id === '..' || id === '.'))
        throw new Error('Invalid Voice Studio identifier.')
    }
    const conn = await this.ensureRunning()
    const response = await fetch(new URL(url.pathname + url.search, conn.baseUrl), {
      method: write ? 'POST' : 'GET',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(conn.token && { Authorization: `Bearer ${conn.token}` }) },
      body: data && JSON.stringify(data),
    })
    return { status: response.status, contentType: response.headers.get('content-type') || 'application/octet-stream', bytes: await response.arrayBuffer() }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const proc = this.child
    this.child = undefined
    this.connection = undefined
    if (proc && proc.exitCode === null) {
      proc.kill('SIGTERM')
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          if (proc.exitCode === null)
            proc.kill('SIGKILL')
          resolveStop()
        }, 2500)
        proc.once('exit', () => {
          clearTimeout(timer)
          resolveStop()
        })
      })
    }
  }
}

export const voiceStudioHostPlugin: EditorHostPlugin<VoiceStudioHostContext, VoiceStudioDaemonSupervisor> = {
  id: VOICE_STUDIO_ID,
  apiVersion: 1,
  activate: context => new VoiceStudioDaemonSupervisor(context),
}
