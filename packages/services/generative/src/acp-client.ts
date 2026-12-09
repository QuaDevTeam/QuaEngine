import type { Readable, Writable } from 'node:stream'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: number | string
  method: string
  params?: unknown
}

export interface JsonRpcNotification {
  jsonrpc: '2.0'
  method: string
  params?: unknown
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: number | string | null
  result?: unknown
  error?: {
    code: number
    message: string
    data?: unknown
  }
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse

export interface AcpStreamTransport {
  /** Stream of ndjson messages emitted by the ACP agent. */
  input: Readable
  /** Stream to send ndjson messages to the ACP agent. */
  output: Writable
  mcpServers?: AcpNewSessionParams['mcpServers']
  close?: () => void | Promise<void>
}

export interface AcpInitializeResult {
  protocolVersion?: number | string
  agentCapabilities?: Record<string, unknown>
  agentInfo?: { name?: string, version?: string }
  [key: string]: unknown
}

export interface AcpNewSessionParams {
  cwd: string
  mcpServers?: Array<{
    name: string
    command?: string
    args?: string[]
    env?: Record<string, string>
    url?: string
  }>
  metadata?: Record<string, unknown>
}

export interface AcpPromptContentBlock {
  type: 'text' | 'resource'
  text?: string
  uri?: string
  mimeType?: string
}

export interface AcpPromptResult {
  stopReason: 'end_turn' | 'max_tokens' | 'cancelled' | 'refusal' | string
  updates: AcpSessionUpdateNotification[]
  raw?: unknown
}

export interface AcpSessionUpdateNotification {
  sessionId: string
  update: Record<string, unknown>
}

export interface ScopedWorkspaceFsGatekeeper {
  readonly workspaceRoot: string
  resolveSafePath: (requestedPath: string) => Promise<string>
  readTextFile: (requestedPath: string) => Promise<string>
  writeTextFile: (requestedPath: string, content: string) => Promise<void>
  writeBinaryFile: (requestedPath: string, content: Uint8Array) => Promise<void>
  listDirectory: (requestedPath?: string) => Promise<string[]>
  collectAllFiles: () => Promise<Record<string, string>>
  collectAllEntries: () => Promise<Record<string, string | Uint8Array>>
}

const TEXT_FILE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.json',
  '.jsonc',
  '.qss',
  '.css',
  '.scss',
  '.qs',
  '.md',
  '.mdx',
  '.txt',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.svg',
  '.html',
  '.csv',
  '.ini',
])

/**
 * Strictly scopes all ACP reverse `fs/*` tool calls inside an ephemeral draft workspace directory.
 * Prevents path traversal (`..`), absolute paths outside `workspaceRoot`, and symlink escapes —
 * guaranteeing zero access to host game source code in player-side generation mode.
 */
export function createScopedWorkspaceFsGatekeeper(workspaceRoot: string): ScopedWorkspaceFsGatekeeper {
  const normalizedRoot = resolve(workspaceRoot)
  let cachedRealRoot: string | undefined

  const getRealRoot = async () => {
    if (!cachedRealRoot) {
      await mkdir(normalizedRoot, { recursive: true })
      cachedRealRoot = await realpath(normalizedRoot)
    }
    return cachedRealRoot
  }

  const resolveSafePath = async (requestedPath: string): Promise<string> => {
    const realRoot = await getRealRoot()
    if (!requestedPath || typeof requestedPath !== 'string') {
      throw new Error('ACP fs gatekeeper rejected empty path.')
    }
    if (requestedPath.includes('\0')) {
      throw new Error('ACP fs gatekeeper rejected path containing null bytes.')
    }
    const absolute = resolve(normalizedRoot, requestedPath)
    const outside = (rel: string) => rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
    let rel = relative(normalizedRoot, absolute)
    if (outside(rel))
      rel = relative(realRoot, absolute)
    if (outside(rel))
      throw new Error(`ACP fs gatekeeper blocked path escape outside workspace: "${requestedPath}".`)
    let candidate = realRoot
    for (const part of rel.split(sep).filter(Boolean)) {
      candidate = resolve(candidate, part)
      const stat = await lstat(candidate).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT')
          throw error
        return undefined
      })
      if (stat?.isSymbolicLink())
        throw new Error(`ACP fs gatekeeper blocked symlink escape: "${requestedPath}".`)
    }
    return candidate
  }

  const writeScopedFile = async (path: string, data: string | Uint8Array) => {
    const file = await resolveSafePath(path)
    await mkdir(dirname(file), { recursive: true })
    const handle = await open(await resolveSafePath(path), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o600)
    try {
      await handle.writeFile(data)
    }
    finally { await handle.close() }
  }

  const collectRecursive = async (dir: string, realRoot: string, out: Record<string, string>) => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = resolve(dir, entry.name)
      const relPath = relative(realRoot, fullPath).replace(/\\/g, '/')
      if (entry.isDirectory()) {
        await collectRecursive(fullPath, realRoot, out)
      }
      else if (entry.isFile()) {
        out[relPath] = await readFile(fullPath, 'utf8')
      }
    }
  }

  const collectEntriesRecursive = async (
    dir: string,
    realRoot: string,
    out: Record<string, string | Uint8Array>,
  ) => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = resolve(dir, entry.name)
      const relPath = relative(realRoot, fullPath).replace(/\\/g, '/')
      if (entry.isDirectory()) {
        await collectEntriesRecursive(fullPath, realRoot, out)
      }
      else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase()
        if (TEXT_FILE_EXTENSIONS.has(ext)) {
          out[relPath] = await readFile(fullPath, 'utf8')
        }
        else {
          out[relPath] = new Uint8Array(await readFile(fullPath))
        }
      }
    }
  }

  return {
    workspaceRoot: normalizedRoot,
    resolveSafePath,
    async readTextFile(requestedPath: string): Promise<string> {
      const target = await resolveSafePath(requestedPath)
      return await readFile(target, 'utf8')
    },
    writeTextFile: writeScopedFile,
    writeBinaryFile: writeScopedFile,
    async listDirectory(requestedPath = '.'): Promise<string[]> {
      const target = await resolveSafePath(requestedPath)
      const entries = await readdir(target, { withFileTypes: true })
      return entries.map(entry => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort()
    },
    async collectAllFiles(): Promise<Record<string, string>> {
      const realRoot = await getRealRoot()
      const out: Record<string, string> = {}
      await collectRecursive(realRoot, realRoot, out)
      return out
    },
    async collectAllEntries(): Promise<Record<string, string | Uint8Array>> {
      const realRoot = await getRealRoot()
      const out: Record<string, string | Uint8Array> = {}
      await collectEntriesRecursive(realRoot, realRoot, out)
      return out
    },
  }
}

export interface AcpClientOptions {
  transport: AcpStreamTransport
  fsGatekeeper?: ScopedWorkspaceFsGatekeeper
  /** Optional custom reverse RPC handlers (e.g. MCP tool proxy over ACP or permission policy). */
  reverseHandlers?: Record<string, (params: any) => Promise<unknown> | unknown>
  onSessionUpdate?: (notification: AcpSessionUpdateNotification) => void
  requestTimeoutMs?: number
}

/**
 * Standard Agent Client Protocol (ACP) JSON-RPC 2.0 client over ndjson streams.
 * Supports `initialize`, `session/new`, `session/prompt`, `session/cancel`,
 * streaming `session/update` notifications, and strictly sandboxed `fs/*` reverse requests.
 */
export class AcpJsonRpcClient {
  private readonly transport: AcpStreamTransport
  private readonly fsGatekeeper?: ScopedWorkspaceFsGatekeeper
  private readonly reverseHandlers: Record<string, (params: any) => Promise<unknown> | unknown>
  private readonly onSessionUpdate?: (notification: AcpSessionUpdateNotification) => void
  private readonly requestTimeoutMs: number
  private nextId = 1
  private buffer = ''
  private closed = false
  private readonly pending = new Map<number | string, {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    timer?: ReturnType<typeof setTimeout>
  }>()

  private readonly sessionUpdates = new Map<string, AcpSessionUpdateNotification[]>()

  constructor(options: AcpClientOptions) {
    this.transport = options.transport
    this.fsGatekeeper = options.fsGatekeeper
    this.reverseHandlers = options.reverseHandlers || {}
    this.onSessionUpdate = options.onSessionUpdate
    this.requestTimeoutMs = options.requestTimeoutMs ?? 120_000

    this.transport.input.setEncoding('utf8')
    this.transport.input.on('data', (chunk: string) => {
      this.handleChunk(chunk)
    })
    this.transport.input.on('end', () => {
      this.rejectAllPending(new Error('ACP transport stream closed unexpectedly.'))
    })
    this.transport.input.on('error', (error) => {
      this.rejectAllPending(error instanceof Error ? error : new Error(String(error)))
    })
  }

  async initialize(clientInfo: { name: string, version: string } = { name: '@quajs/generative', version: '0.1.0' }): Promise<AcpInitializeResult> {
    return await this.sendRequest<AcpInitializeResult>('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: {
          readTextFile: Boolean(this.fsGatekeeper),
          writeTextFile: Boolean(this.fsGatekeeper),
        },
      },
      clientInfo,
    })
  }

  async newSession(params: AcpNewSessionParams): Promise<{ sessionId: string, raw: unknown }> {
    const result = await this.sendRequest<{ sessionId?: string }>('session/new', { ...params, mcpServers: params.mcpServers ?? this.transport.mcpServers ?? [] })
    if (!result?.sessionId || typeof result.sessionId !== 'string') {
      throw new Error('ACP agent returned session/new result without a sessionId.')
    }
    this.sessionUpdates.set(result.sessionId, [])
    return { sessionId: result.sessionId, raw: result }
  }

  async prompt(sessionId: string, prompt: readonly AcpPromptContentBlock[]): Promise<AcpPromptResult> {
    const bucket: AcpSessionUpdateNotification[] = []
    this.sessionUpdates.set(sessionId, bucket)
    const raw = await this.sendRequest<{ stopReason?: string }>('session/prompt', {
      sessionId,
      prompt,
    })
    return {
      stopReason: raw?.stopReason || 'end_turn',
      updates: bucket.slice(),
      raw,
    }
  }

  async cancel(sessionId: string): Promise<void> {
    this.sendMessage({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId },
    })
  }

  async close(): Promise<void> {
    if (this.closed)
      return
    this.closed = true
    this.rejectAllPending(new Error('ACP client closed.'))
    await this.transport.close?.()
  }

  async sendRequest<TResult = unknown>(method: string, params?: unknown): Promise<TResult> {
    if (this.closed) {
      throw new Error(`ACP client is closed; cannot call "${method}".`)
    }
    const id = this.nextId++
    return await new Promise<TResult>((resolvePromise, rejectPromise) => {
      const timer = this.requestTimeoutMs > 0
        ? setTimeout(() => {
            this.pending.delete(id)
            rejectPromise(new Error(`ACP request "${method}" timed out after ${this.requestTimeoutMs}ms.`))
          }, this.requestTimeoutMs)
        : undefined
      this.pending.set(id, {
        resolve: resolvePromise as (value: unknown) => void,
        reject: rejectPromise,
        timer,
      })
      this.sendMessage({
        jsonrpc: '2.0',
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      })
    })
  }

  private sendMessage(message: JsonRpcMessage): void {
    this.transport.output.write(`${JSON.stringify(message)}\n`)
  }

  private handleChunk(chunk: string): void {
    this.buffer += chunk
    let newlineIndex = this.buffer.indexOf('\n')
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).trim()
      this.buffer = this.buffer.slice(newlineIndex + 1)
      if (line.length > 0) {
        try {
          const message = JSON.parse(line) as JsonRpcMessage
          void this.handleMessage(message)
        }
        catch {
          // Ignore malformed non-JSON lines on stdout (e.g. stray agent logs).
        }
      }
      newlineIndex = this.buffer.indexOf('\n')
    }
  }

  private async handleMessage(message: JsonRpcMessage): Promise<void> {
    // 1. Response to an outgoing client request
    if ('id' in message && !('method' in message)) {
      const entry = message.id !== null ? this.pending.get(message.id) : undefined
      if (!entry)
        return
      this.pending.delete(message.id!)
      if (entry.timer)
        clearTimeout(entry.timer)
      if (message.error) {
        entry.reject(new Error(`ACP error ${message.error.code}: ${message.error.message}`))
      }
      else {
        entry.resolve(message.result)
      }
      return
    }

    // 2. Notification from ACP agent (e.g. `session/update`)
    if ('method' in message && !('id' in message)) {
      if (message.method === 'session/update' && message.params && typeof message.params === 'object') {
        const notification = message.params as AcpSessionUpdateNotification
        const list = this.sessionUpdates.get(notification.sessionId)
        if (list) {
          list.push(notification)
        }
        this.onSessionUpdate?.(notification)
      }
      return
    }

    // 3. Reverse JSON-RPC request from ACP agent (e.g. `fs/read_text_file`, `fs/write_text_file`)
    if ('method' in message && 'id' in message) {
      try {
        const result = await this.dispatchReverseRequest(message.method, message.params)
        this.sendMessage({
          jsonrpc: '2.0',
          id: message.id,
          result,
        })
      }
      catch (error) {
        this.sendMessage({
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32000,
            message: error instanceof Error ? error.message : String(error),
          },
        })
      }
    }
  }

  private async dispatchReverseRequest(method: string, params: any): Promise<unknown> {
    if (this.reverseHandlers[method]) {
      return await this.reverseHandlers[method](params)
    }
    if (method === 'fs/read_text_file') {
      if (!this.fsGatekeeper) {
        throw new Error('ACP fs/read_text_file is disabled.')
      }
      const content = await this.fsGatekeeper.readTextFile(String(params?.path || ''))
      return { content }
    }
    if (method === 'fs/write_text_file') {
      if (!this.fsGatekeeper) {
        throw new Error('ACP fs/write_text_file is disabled.')
      }
      await this.fsGatekeeper.writeTextFile(String(params?.path || ''), String(params?.content ?? ''))
      return {}
    }
    if (method === 'fs/list_directory') {
      if (!this.fsGatekeeper) {
        throw new Error('ACP fs/list_directory is disabled.')
      }
      const entries = await this.fsGatekeeper.listDirectory(params?.path ? String(params.path) : '.')
      return { entries }
    }
    throw new Error(`Unsupported ACP client capability method "${method}".`)
  }

  private rejectAllPending(error: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id)
      if (entry.timer)
        clearTimeout(entry.timer)
      entry.reject(error)
    }
  }
}
