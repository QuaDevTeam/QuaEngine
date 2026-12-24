import type { Readable, Writable } from 'node:stream'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { startDeadline, withDeadline } from './deadline'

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
  /** Stop the agent. For a child process, resolve after it has exited. */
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

export interface AcpPermissionOption {
  optionId: string
  name?: string
  kind?: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | (string & {})
}

export interface AcpPermissionRequest {
  sessionId: string
  /** What the agent says it wants to do. Nothing verifies this description. */
  toolCall: Record<string, unknown>
  options: AcpPermissionOption[]
}

/** Returns the `optionId` to select, or nothing to decline. */
export type AcpPermissionHandler = (request: AcpPermissionRequest) => string | undefined | Promise<string | undefined>

export interface ScopedWorkspaceFsGatekeeper {
  readonly workspaceRoot: string
  resolveSafePath: (requestedPath: string) => Promise<string>
  readTextFile: (requestedPath: string) => Promise<string>
  /** Resolves to `undefined` when the file does not exist. */
  readBinaryFile: (requestedPath: string) => Promise<Uint8Array | undefined>
  writeTextFile: (requestedPath: string, content: string) => Promise<void>
  writeBinaryFile: (requestedPath: string, content: Uint8Array) => Promise<void>
  listDirectory: (requestedPath?: string) => Promise<string[]>
  collectAllFiles: () => Promise<Record<string, string>>
  collectAllEntries: () => Promise<Record<string, string | Uint8Array>>
  /** Refuse further writes and wait for the running ones. */
  close: () => Promise<void>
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

  const writeFileInWorkspace = async (path: string, data: string | Uint8Array) => {
    const file = await resolveSafePath(path)
    await mkdir(dirname(file), { recursive: true })
    const handle = await open(await resolveSafePath(path), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o600)
    try {
      await handle.writeFile(data)
    }
    finally { await handle.close() }
  }

  let closed = false
  const activeWrites = new Set<Promise<void>>()
  const writeScopedFile = async (path: string, data: string | Uint8Array) => {
    if (closed)
      throw new Error('ACP fs gatekeeper rejected a write because the session has ended.')
    const write = writeFileInWorkspace(path, data)
    activeWrites.add(write)
    try {
      await write
    }
    finally {
      activeWrites.delete(write)
    }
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
    async readBinaryFile(requestedPath: string): Promise<Uint8Array | undefined> {
      try {
        return new Uint8Array(await readFile(await resolveSafePath(requestedPath)))
      }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return undefined
        throw error
      }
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
    async close(): Promise<void> {
      closed = true
      await Promise.allSettled(activeWrites)
    },
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_TURN_TIMEOUT_MS = 30 * 60_000
/** How long a cancelled agent may take to end its turn. */
const CANCEL_GRACE_MS = 10_000

/** The agent answered a request with a JSON-RPC error. */
export class AcpResponseError extends Error {
  constructor(readonly code: number, message: string) {
    super(`ACP error ${code}: ${message}`)
    this.name = 'AcpResponseError'
  }
}

/** The agent did not end its turn within `turnTimeoutMs`. It has been told to cancel. */
export class AcpTurnTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`The agent did not finish its turn within ${timeoutMs / 1000} seconds.`)
    this.name = 'AcpTurnTimeoutError'
  }
}

export interface AcpClientOptions {
  transport: AcpStreamTransport
  fsGatekeeper?: ScopedWorkspaceFsGatekeeper
  /** Optional custom reverse RPC handlers (e.g. MCP tool proxy over ACP or permission policy). */
  reverseHandlers?: Record<string, (params: any) => Promise<unknown> | unknown>
  onSessionUpdate?: (notification: AcpSessionUpdateNotification) => void
  /** Answers `session/request_permission`. Every request is declined without it. */
  onPermissionRequest?: AcpPermissionHandler
  /** Limit for `initialize` and `session/new` (default: 2 minutes). `0` means no limit. */
  requestTimeoutMs?: number
  /** Limit for one agent turn (default: 30 minutes). `0` means no limit. */
  turnTimeoutMs?: number
}

/**
 * Standard Agent Client Protocol (ACP) JSON-RPC 2.0 client over ndjson streams.
 * Supports `initialize`, `session/new`, `session/prompt`, `session/cancel`,
 * streaming `session/update` notifications, `session/request_permission`, and strictly sandboxed `fs/*` reverse requests.
 */
export class AcpJsonRpcClient {
  private readonly transport: AcpStreamTransport
  private readonly fsGatekeeper?: ScopedWorkspaceFsGatekeeper
  private readonly reverseHandlers: Record<string, (params: any) => Promise<unknown> | unknown>
  private readonly onSessionUpdate?: (notification: AcpSessionUpdateNotification) => void
  private readonly onPermissionRequest?: AcpPermissionHandler
  private readonly requestTimeoutMs: number
  private readonly turnTimeoutMs: number
  private nextId = 1
  private buffer = ''
  private closed = false
  private failure?: Error
  private turnActive = false
  private readonly streamEnded: Promise<void>
  private readonly pending = new Map<number | string, {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    stopDeadline: () => void
  }>()

  private readonly sessionUpdates = new Map<string, AcpSessionUpdateNotification[]>()

  constructor(options: AcpClientOptions) {
    this.transport = options.transport
    this.fsGatekeeper = options.fsGatekeeper
    this.reverseHandlers = options.reverseHandlers || {}
    this.onSessionUpdate = options.onSessionUpdate
    this.onPermissionRequest = options.onPermissionRequest
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS

    this.transport.input.setEncoding('utf8')
    this.transport.input.on('data', (chunk: string) => {
      this.handleChunk(chunk)
    })
    this.streamEnded = new Promise((resolvePromise) => {
      const onEnd = () => {
        this.fail(new Error('ACP transport stream closed unexpectedly.'))
        resolvePromise()
      }
      this.transport.input.on('end', onEnd)
      this.transport.input.on('close', onEnd)
    })
    const onError = (error: unknown) => this.fail(error instanceof Error ? error : new Error(String(error)))
    this.transport.input.on('error', onError)
    // Writing to an agent that has exited fails here.
    this.transport.output.on('error', onError)
  }

  /** Resolves to `false` when the agent may still be working on a turn after `graceMs`. */
  async waitUntilIdle(graceMs: number): Promise<boolean> {
    return !this.turnActive || !(await withDeadline(this.streamEnded, graceMs)).expired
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
    const raw = await this.runTurn(sessionId, this.sendRequest<{ stopReason?: string }>('session/prompt', {
      sessionId,
      prompt,
    }, 0))
    return {
      stopReason: raw?.stopReason || 'end_turn',
      updates: bucket.slice(),
      raw,
    }
  }

  private async runTurn<T extends { stopReason?: string }>(sessionId: string, response: Promise<T>): Promise<T> {
    this.turnActive = true
    const answered = response.then(
      (value) => {
        this.turnActive = false
        return value
      },
      (error) => {
        // Any other failure means the connection broke, which says nothing about the agent.
        if (error instanceof AcpResponseError)
          this.turnActive = false
        throw error
      },
    )
    const turn = await withDeadline(answered, this.turnTimeoutMs)
    if (!turn.expired)
      return turn.value

    await this.cancel(sessionId)
    const late = await withDeadline(answered, CANCEL_GRACE_MS).catch(() => ({ expired: true as const }))
    if (!late.expired && late.value?.stopReason !== 'cancelled')
      return late.value
    throw new AcpTurnTimeoutError(this.turnTimeoutMs)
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

  async sendRequest<TResult = unknown>(method: string, params?: unknown, timeoutMs = this.requestTimeoutMs): Promise<TResult> {
    if (this.closed) {
      throw new Error(`ACP client is closed; cannot call "${method}".`)
    }
    if (this.failure)
      throw this.failure
    const id = this.nextId++
    return await new Promise<TResult>((resolvePromise, rejectPromise) => {
      this.pending.set(id, {
        resolve: resolvePromise as (value: unknown) => void,
        reject: rejectPromise,
        stopDeadline: startDeadline(timeoutMs, () => {
          this.pending.delete(id)
          rejectPromise(new Error(`ACP request "${method}" timed out after ${timeoutMs}ms.`))
        }),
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
    // A handler can finish after the session has ended.
    if (this.closed || this.failure)
      return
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
    if (this.closed)
      return
    // 1. Response to an outgoing client request
    if ('id' in message && !('method' in message)) {
      const entry = message.id !== null ? this.pending.get(message.id) : undefined
      if (!entry)
        return
      this.pending.delete(message.id!)
      entry.stopDeadline()
      if (message.error) {
        entry.reject(new AcpResponseError(message.error.code, message.error.message))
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
    if (method === 'session/request_permission')
      return { outcome: await this.resolvePermission(params) }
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

  private async resolvePermission(params: any): Promise<{ outcome: 'selected', optionId: string } | { outcome: 'cancelled' }> {
    const options: AcpPermissionOption[] = Array.isArray(params?.options)
      ? params.options.filter((option: AcpPermissionOption) => typeof option?.optionId === 'string')
      : []
    const chosen = await this.onPermissionRequest?.({
      sessionId: String(params?.sessionId || ''),
      toolCall: params?.toolCall || {},
      options,
    })
    const selected = options.find(option => option.optionId === chosen)
      // An answer lets the agent go on without the tool. An error would leave some agents waiting.
      ?? options.find(option => option.kind === 'reject_once')
      ?? options.find(option => option.kind === 'reject_always')
    return selected ? { outcome: 'selected', optionId: selected.optionId } : { outcome: 'cancelled' }
  }

  /** The connection is unusable, so later requests fail at once. */
  private fail(error: Error): void {
    this.failure ??= error
    this.rejectAllPending(error)
  }

  private rejectAllPending(error: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id)
      entry.stopDeadline()
      entry.reject(error)
    }
  }
}
