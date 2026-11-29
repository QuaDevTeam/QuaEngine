import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, it } from 'vitest'

it('starts the bundled VS Code server over Node IPC and reports QSS diagnostics', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qua-native-extension-'))
  try {
    await build({
      configFile: fileURLToPath(new URL('../vite.server.config.ts', import.meta.url)),
      build: { outDir: directory },
      logLevel: 'silent',
    })
    const server = fork(join(directory, 'server.cjs'), ['--node-ipc'], { cwd: directory, execArgv: [], silent: true })
    const signal = AbortSignal.timeout(10_000)
    let stderr = ''
    server.stderr?.on('data', chunk => stderr += chunk.toString())
    const exit = once(server, 'exit', { signal })
    function nextMessage() {
      return Promise.race([
        once(server, 'message', { signal }).then(([message]) => message),
        exit.then(([code]) => { throw new Error(`Language server exited (${code}): ${stderr}`) }),
      ])
    }
    try {
      const initialized = nextMessage()
      server.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: process.pid, rootUri: null, capabilities: {} } })
      expect(await initialized).toMatchObject({ id: 1, result: { capabilities: { hoverProvider: true } } })
      server.send({ jsonrpc: '2.0', method: 'initialized', params: {} })
      const diagnostics = nextMessage()
      const uri = 'file:///menu.qss'
      server.send({
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: { textDocument: { uri, version: 1, languageId: 'qua-style', text: 'Image { border-image-source: asset("../bad.png"); }' } },
      })
      expect(await diagnostics).toMatchObject({
        method: 'textDocument/publishDiagnostics',
        params: { uri, diagnostics: [{ code: 'QSS_INVALID_VALUE' }] },
      })
    }
    finally {
      server.kill()
      await exit
    }
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 30_000)
