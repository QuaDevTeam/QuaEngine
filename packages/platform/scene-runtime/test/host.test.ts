import type { SceneScriptBridge } from '../src/bridge'
import { hashAudioName } from '@quajs/audio-effects'
import { describe, expect, it, vi } from 'vitest'
import { createSceneScriptHost } from '../src'
import { resolveSceneResourcePath } from '../src/bridge'
import { SceneFileStoreBackend } from '../src/store'

const resourcePath = (path: string) => resolveSceneResourcePath(path, 'res://', 'Scene')
const storagePath = (path: string) => resourcePath(path).replace('res://', 'user://qua/')

const tick = vi.hoisted(() => ({ listeners: new Set<(time: number, events: unknown[]) => void>() }))

function fixture() {
  const files = new Map<string, Uint8Array>()
  const calls: { method: string, args: Record<string, any> }[] = []
  const bridge: SceneScriptBridge = {
    call(method, payload) {
      const args = JSON.parse(payload)
      calls.push({ method, args })
      let value: unknown
      if (method === 'file_exists')
        value = files.has(args.path)
      if (method === 'file_delete')
        files.delete(args.path)
      if (method === 'file_move') {
        if (!files.has(args.from))
          return JSON.stringify({ error: 'missing source' })
        files.set(args.to, files.get(args.from)!)
        files.delete(args.from)
      }
      if (method === 'file_list')
        value = [...files.keys()].filter(path => path.startsWith(`${args.path}/`)).map(path => ({ path: path.slice('user://qua/'.length), size: files.get(path)!.length, mtime: 0 }))
      return JSON.stringify({ value })
    },
    read(path) {
      const bytes = files.get(path)
      if (!bytes)
        throw new Error(`missing file ${path}`)
      return bytes.slice()
    },
    write(path, bytes) {
      files.set(path, bytes.slice())
      return true
    },
    resource(metadata) { return JSON.stringify({ value: JSON.parse(metadata) }) },
  }
  return { files, calls, bridge, host: createSceneScriptHost({ bridge, resourcePath, storagePath, onTick(listener) {
    tick.listeners.add(listener)
    return () => tick.listeners.delete(listener)
  }, capabilities: { capture: true } }) }
}

describe('scene native host', () => {
  it('rejects traversal, network URLs and ambiguous storage paths', () => {
    expect(resourcePath('res://qua/main.qpk')).toBe('res://qua/main.qpk')
    expect(storagePath('saves/一.json')).toBe('user://qua/saves/一.json')
    for (const path of ['', '../save', 'x/../save', '/save', 'x\\save', 'https://example.com', 'user://private', 'x//save']) {
      expect(() => resourcePath(path)).toThrow('Invalid Scene resource path')
      expect(() => storagePath(path)).toThrow()
    }
  })

  it('keeps resources alive while audio uses them and releases once', async () => {
    const { host, calls } = fixture()
    const resource = await host.assets.createResource('audio', new Uint8Array([1]), { id: 'sound' })
    const handle = await host.audio.createAudioHandle(resource)
    host.assets.releaseResource(resource)
    expect(calls.filter(call => call.method === 'resource_release')).toHaveLength(0)
    await handle.dispose()
    await handle.dispose()
    expect(calls.filter(call => call.method === 'resource_release')).toHaveLength(1)
    expect(() => host.assets.retainResource!(resource)).toThrow('already released')
    host.destroy()
  })

  it('sends live effects as the numbers of the shared processor', async () => {
    const { host, calls } = fixture()
    const resource = await host.assets.createResource('audio', new Uint8Array([1]), { id: 'sound' })
    const handle = await host.audio.createAudioHandle(resource, { id: 'voice:line-1' })
    const effect = { name: 'muffled', steps: [{ type: 'lowpass' as const, frequency: 800, order: 2 as const }], ranges: {}, params: { amount: 1 }, inputDb: 0, levelDb: 0, durationMs: 500 }
    handle.setEffects!([effect], 'line-1')
    handle.setEffects!([], 'line-1')
    const sent = calls.filter(call => call.method === 'audio_effects').map(call => call.args)
    expect(sent).toEqual([
      { id: 'voice:line-1', value: [hashAudioName('line-1'), 1, hashAudioName('muffled'), 0.5, 0, 0, 1, 0, 1, 1, -1, 800, 800, -1, 2, 2] },
      { id: 'voice:line-1', value: [hashAudioName('line-1'), 0] },
    ])
    host.destroy()
  })

  it('preserves async pipeline input ordering and stops dispatch after teardown', async () => {
    const { host } = fixture()
    const observed: string[] = []
    let resume!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    host.input.onInput(async (event) => {
      observed.push(`${event.code}:start`)
      if (event.code === 'A')
        await gate
      observed.push(`${event.code}:end`)
    })
    for (const listener of tick.listeners) listener(0, [{ kind: 'keyboard', code: 'A' }, { kind: 'keyboard', code: 'B' }])
    await Promise.resolve()
    expect(observed).toEqual(['A:start'])
    resume()
    await vi.waitFor(() => expect(observed).toEqual(['A:start', 'A:end', 'B:start', 'B:end']))
    host.destroy()
    expect(tick.listeners.size).toBe(0)
  })

  it('cleans capture files and rejects pending captures during teardown', async () => {
    const { host, files, calls } = fixture()
    const promise = host.capture!.captureNode(host.nodes.getRootNode(), { maxWidth: 320 })
    const id = calls.find(call => call.method === 'capture_node')!.args.id
    const path = `user://qua/.captures/${id}.bin`
    files.set(path, new Uint8Array([1, 2, 3]))
    for (const listener of tick.listeners) listener(100, [{ type: 'capture-ready', id, path, width: 320, height: 180, mimeType: 'image/png' }])
    await expect(promise).resolves.toEqual({ bytes: new Uint8Array([1, 2, 3]), width: 320, height: 180, mimeType: 'image/png', capturedAt: 100 })
    expect(files.has(path)).toBe(false)
    const pending = host.capture!.captureNode(host.nodes.getRootNode())
    const rejection = expect(pending).rejects.toThrow('destroyed during capture')
    host.destroy()
    await rejection
  })

  it('persists typed data and rolls back failed writes without touching unrelated saves', async () => {
    const { host } = fixture()
    const backend = new SceneFileStoreBackend({ host })
    await backend.init()
    const date = new Date('2026-10-20T00:00:00Z')
    await backend.saveSnapshot({ id: 'keep', storeName: 'main', data: { bytes: new Uint8Array([0, 255]) }, createdAt: date })
    await expect(backend.transaction('readwrite', async () => {
      await backend.deleteSnapshot('keep')
      await backend.saveSnapshot({ id: 'new', storeName: 'main', data: {}, createdAt: date })
      throw new Error('disk full')
    })).rejects.toThrow('disk full')
    const restarted = new SceneFileStoreBackend({ host })
    await restarted.init()
    expect(await restarted.getSnapshot('keep')).toMatchObject({ createdAt: date, data: { bytes: new Uint8Array([0, 255]) } })
    expect(await restarted.getSnapshot('new')).toBeUndefined()
    expect(await host.storage.list('qua-store/transaction-backups')).toEqual([])
    host.destroy()
  })
})

it('dispatches a video result only to the matching live playback instance', () => {
  const { host } = fixture()
  const node = host.nodes.createNode('video-background')
  const old = vi.fn()
  const current = vi.fn()
  const options = (playbackId: string, onResult: typeof old) => ({ mode: 'video' as const, video: { playbackId, onResult } })
  const deliver = (playbackId: string) => {
    for (const listener of tick.listeners)
      listener(0, [{ type: 'video-result', id: node.id, playbackId, outcome: 'ended' }])
  }
  host.nodes.setNodeSprite(node, undefined, options('first', old))
  host.nodes.setNodeSprite(node, undefined, options('next', current))
  deliver('first')
  deliver('next')
  deliver('next')
  expect(old).not.toHaveBeenCalled()
  expect(current).toHaveBeenCalledExactlyOnceWith('ended')
  host.nodes.setNodeSprite(node, undefined, options('released', old))
  host.nodes.destroyNode(node)
  deliver('released')
  expect(old).not.toHaveBeenCalled()
  host.destroy()
})

it('leases resources and bridges live2d, spine, and embed RPCs + reverse completion ticks', async () => {
  const { host, calls } = fixture()
  const parent = host.nodes.createNode('stage')
  const motionEvents: unknown[] = []
  const l2dHandle = await host.live2d!.mountModel(parent, {
    id: 'l2d-1',
    modelPath: 'live2d/haru/haru.model3.json',
    manifestJson: { Version: 3 },
    mocBytes: new Uint8Array([1, 2, 3]),
    textures: [{ path: 'textures/00.png', bytes: new Uint8Array([4, 5]), mimeType: 'image/png' }],
    width: 300,
    height: 400,
    expression: 'smile',
  })
  l2dHandle.onMotionEnded?.(payload => void motionEvents.push(payload))
  expect(calls.some(call => call.method === 'live2d_mount' && call.args.expression === 'smile')).toBe(true)

  for (const listener of tick.listeners) {
    listener(10, [{ type: 'live2d-motion-ended', id: 'l2d-1', playbackId: 'm-1', group: 'TapBody', index: 0 }])
  }
  expect(motionEvents).toEqual([{ playbackId: 'm-1', group: 'TapBody', index: 0 }])

  const embedEvents: unknown[] = []
  const embedHandle = await host.embed!.mountEmbed(parent, { id: 'e-1', nodeId: 'card', type: 'shaderCard', src: 'embeds/card.wgsl', props: { glow: 1 }, width: 120, height: 80 })
  embedHandle?.onEvent?.((event, payload) => void embedEvents.push({ event, payload }))
  expect(calls.some(call => call.method === 'embed_mount' && call.args.type === 'shaderCard' && call.args.src === 'embeds/card.wgsl')).toBe(true)
  for (const listener of tick.listeners) {
    listener(20, [{ type: 'embed-event', id: 'e-1', event: 'ready', payload: { ok: true } }])
  }
  expect(embedEvents).toEqual([{ event: 'ready', payload: { ok: true } }])

  await l2dHandle.dispose()
  expect(calls.filter(call => call.method === 'resource_release')).toHaveLength(2)
  expect(calls.some(call => call.method === 'live2d_dispose' && call.args.id === 'l2d-1')).toBe(true)

  host.destroy()
  expect(calls.some(call => call.method === 'embed_dispose' && call.args.id === 'e-1')).toBe(true)
})
