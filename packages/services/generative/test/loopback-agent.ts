import type { AcpStreamTransport, JsonRpcMessage } from '../src'
import { PassThrough } from 'node:stream'

export interface LoopbackAgentOptions {
  /** Answer `session/new` with this error. */
  sessionError?: string
  /** Replaces the default, which ends both streams. */
  close?: () => void | Promise<void>
}

/**
 * In-memory ACP JSON-RPC 2.0 loopback agent for deterministic E2E testing.
 */
export function createLoopbackAcpAgent(
  onPrompt: (input: {
    sessionId: string
    promptText: string
    callClient: (method: string, params?: unknown) => Promise<unknown>
    notifyUpdate: (update: Record<string, unknown>) => void
    /** Resolves when the client cancels the turn. */
    cancelled: Promise<void>
    /** End the agent's output, like a process that exits. */
    exit: () => void
  }) => Promise<string | void>,
  options: LoopbackAgentOptions = {},
): AcpStreamTransport {
  const clientToAgent = new PassThrough()
  const agentToClient = new PassThrough()
  let buf = ''
  let nextReverseId = 1000
  let reportCancel = () => {}
  const reversePending = new Map<number | string, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()

  const sendToClient = (msg: JsonRpcMessage) => {
    agentToClient.write(`${JSON.stringify(msg)}\n`)
  }

  const callClient = (method: string, params?: unknown) => {
    const id = nextReverseId++
    return new Promise<unknown>((resolve, reject) => {
      reversePending.set(id, { resolve, reject })
      sendToClient({ jsonrpc: '2.0', id, method, params })
    })
  }

  clientToAgent.setEncoding('utf8')
  clientToAgent.on('data', (chunk: string) => {
    buf += chunk
    let idx = buf.indexOf('\n')
    while (idx !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (line) {
        const msg = JSON.parse(line) as any
        if ('id' in msg && !('method' in msg)) {
          const entry = reversePending.get(msg.id)
          if (entry) {
            reversePending.delete(msg.id)
            if (msg.error)
              entry.reject(new Error(msg.error.message))
            else entry.resolve(msg.result)
          }
        }
        else if (msg.method === 'initialize') {
          sendToClient({
            jsonrpc: '2.0',
            id: msg.id,
            result: { protocolVersion: 1, agentInfo: { name: 'loopback-acp', version: '1.0.0' } },
          })
        }
        else if (msg.method === 'session/new') {
          sendToClient({
            jsonrpc: '2.0',
            id: msg.id,
            ...(options.sessionError
              ? { error: { code: -32000, message: options.sessionError } }
              : { result: { sessionId: 'acp-sess-1' } }),
          })
        }
        else if (msg.method === 'session/cancel') {
          reportCancel()
        }
        else if (msg.method === 'session/prompt') {
          const sessionId = String(msg.params?.sessionId || 'acp-sess-1')
          const promptText = (msg.params?.prompt || []).map((b: any) => b.text || '').join('\n')
          void onPrompt({
            sessionId,
            promptText,
            callClient,
            cancelled: new Promise<void>((resolve) => {
              reportCancel = resolve
            }),
            exit: () => agentToClient.end(),
            notifyUpdate(update) {
              sendToClient({
                jsonrpc: '2.0',
                method: 'session/update',
                params: { sessionId, update },
              })
            },
          }).then(
            stopReason => sendToClient({ jsonrpc: '2.0', id: msg.id, result: { stopReason: stopReason || 'end_turn' } }),
            error => sendToClient({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } }),
          )
        }
      }
      idx = buf.indexOf('\n')
    }
  })

  return {
    input: agentToClient,
    output: clientToAgent,
    close: options.close ?? (() => {
      clientToAgent.end()
      agentToClient.end()
    }),
  }
}
