import type { GodotNativeBridge } from '../src/bridge'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createGodotHost } from '../src'
import { resourcePath, storagePath } from '../src/bridge'
import { GodotFileStoreBackend } from '../src/store'

const tick = vi.hoisted(() => ({ listeners: new Set<(time: number, events: unknown[]) => void>() }))
vi.mock('../src/globals', () => ({ onGodotTick: (listener: (time: number, events: unknown[]) => void) => {
  tick.listeners.add(listener)
  return () => tick.listeners.delete(listener)
} }))

function fixture() {
  const files = new Map<string, Uint8Array>()
  const calls: { method: string, args: Record<string, any> }[] = []
  const bridge: GodotNativeBridge = {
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
  return { files, calls, bridge, host: createGodotHost(bridge) }
}

describe('godot native host', () => {
  it('rejects traversal, network URLs and ambiguous storage paths', () => {
    expect(resourcePath('res://qua/main.qpk')).toBe('res://qua/main.qpk')
    expect(storagePath('saves/一.json')).toBe('user://qua/saves/一.json')
    for (const path of ['', '../save', 'x/../save', '/save', 'x\\save', 'https://example.com', 'user://private', 'x//save']) {
      expect(() => resourcePath(path)).toThrow('Invalid Godot resource path')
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
    const backend = new GodotFileStoreBackend({ host })
    await backend.init()
    const date = new Date('2026-10-20T00:00:00Z')
    await backend.saveSnapshot({ id: 'keep', storeName: 'main', data: { bytes: new Uint8Array([0, 255]) }, createdAt: date })
    await expect(backend.transaction('readwrite', async () => {
      await backend.deleteSnapshot('keep')
      await backend.saveSnapshot({ id: 'new', storeName: 'main', data: {}, createdAt: date })
      throw new Error('disk full')
    })).rejects.toThrow('disk full')
    const restarted = new GodotFileStoreBackend({ host })
    await restarted.init()
    expect(await restarted.getSnapshot('keep')).toMatchObject({ createdAt: date, data: { bytes: new Uint8Array([0, 255]) } })
    expect(await restarted.getSnapshot('new')).toBeUndefined()
    expect(await host.storage.list('qua-store/transaction-backups')).toEqual([])
    host.destroy()
  })

  it('exposes live2d, spine, and embed capabilities and disposes mounts cleanly', async () => {
    const { host, calls } = fixture()
    expect(host.capabilities).toMatchObject({ live2d: true, spine: true, embed: true })
    const parent = host.nodes.createNode('embed')
    const spineEvents: unknown[] = []
    const spineHandle = await host.spine!.mountSkeleton(parent, {
      id: 'spine-1',
      skeletonPath: 'spine/hero.json',
      atlasPath: 'spine/hero.atlas',
      format: 'json',
      skeletonBytes: new Uint8Array([9, 8]),
      skeletonText: '{}',
      atlasText: 'hero.png',
      pages: [{ name: 'hero.png', path: 'spine/hero.png', bytes: new Uint8Array([1]) }],
      tracks: [{ trackIndex: 0, playbackId: 't-1', animation: 'idle', loop: false }],
    })
    spineHandle.onAnimationEnded?.(payload => void spineEvents.push(payload))
    for (const listener of tick.listeners) {
      listener(5, [{ type: 'spine-animation-ended', id: 'spine-1', playbackId: 't-1', trackIndex: 0, animation: 'idle' }])
    }
    expect(spineEvents).toEqual([{ playbackId: 't-1', trackIndex: 0, animation: 'idle' }])
    await spineHandle.dispose()
    expect(calls.some(call => call.method === 'spine_dispose' && call.args.id === 'spine-1')).toBe(true)
    expect(calls.filter(call => call.method === 'resource_release')).toHaveLength(2)

    const embedHandle = await host.embed!.mountEmbed(parent, {
      id: 'embed-slot-1',
      nodeId: 'card',
      type: 'customView',
      src: 'embeds/first',
      width: 240,
      height: 160,
    })
    expect(calls.some(call => call.method === 'embed_mount' && call.args.id === 'embed-slot-1' && call.args.nodeId === 'card')).toBe(true)
    await embedHandle?.dispose()
    expect(calls.some(call => call.method === 'embed_dispose' && call.args.id === 'embed-slot-1')).toBe(true)

    const hostGd = readFileSync(new URL('../addon/host.gd', import.meta.url), 'utf8')
    expect(hostGd).toContain('func _remount_embeds_for_key(key: String)')
    expect(hostGd).toContain('func _mount_embed_entry(id: String, method: String, args: Dictionary)')
    expect(hostGd).toMatch(/func register_embed[\s\S]*?_remount_embeds_for_key\(key\)/)
    expect(hostGd).toMatch(/func unregister_embed[\s\S]*?_remount_embeds_for_key\(key\)/)

    host.destroy()
  })
})
