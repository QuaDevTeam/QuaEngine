import { existsSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { createDemoNativeSession } from '../src/targets/native/session'

let session: Awaited<ReturnType<typeof createDemoNativeSession>> | undefined
let disconnect: (() => void) | undefined
afterEach(async () => {
  disconnect?.()
  await session?.destroy()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('projects actual native output routes separately from bus levels and spatial processing', async () => {
  vi.stubEnv('VITE_QUA_EDITOR_PREVIEW', '0')
  const stored = new Map<string, string>()
  vi.stubGlobal('__quaNativeProductStorage', (operation: string, key: string, value: string) => {
    if (operation === 'read')
      return JSON.stringify(stored.get(key) ?? null)
    if (operation === 'list')
      return JSON.stringify([...stored.keys()].filter(id => id.startsWith(key)))
    if (operation === 'write')
      stored.set(key, value)
    if (operation === 'delete')
      stored.delete(key)
    if (operation === 'batch') {
      for (const [id, data] of JSON.parse(value))
        data === null ? stored.delete(id) : stored.set(id, data)
    }
    return 'null'
  })
  session = await createDemoNativeSession()
  let view: any
  const requests: unknown[] = []
  disconnect = session.connectPipelineBridge({
    emit(event, payload: any) {
      if (event === 'view/update')
        view = payload.view
      if (event === 'audio/select-output')
        requests.push(payload)
    },
  })
  const send = (type: string, payload: unknown) => session!.dispatchIntent({ type, payloadJson: JSON.stringify(payload) })
  await vi.waitFor(() => expect(view?.plugins['asset-loading']?.preparation?.id).toBeDefined())
  expect(requests.at(-1)).toBe('system')
  const speakers = { id: 'a'.repeat(64), label: 'Speakers' }
  const usb = { id: 'b'.repeat(64), label: 'USB' }
  const routes = { devices: [speakers, usb], activeId: speakers.id, defaultId: speakers.id, preferred: 'system' }
  await send('audio/outputs', routes)
  await send('asset-loading/renderer-progress', { id: view.plugins['asset-loading'].preparation.id, completed: 1, total: 1, presented: false })
  await vi.waitFor(() => expect(session!.getInteractionDiagnostics().screen).toBe('title'))
  const title = view.audio?.tracks?.find((track: any) => track.kind === 'bgm')
  if (existsSync(new URL('../assets/audio/story/score/memory.mp3', import.meta.url)))
    expect(title).toMatchObject({ assetName: 'story/score/memory.mp3', looped: true })
  else
    expect(title).toBeUndefined()
  await send('ui/intent', { action: 'open', arg0: 'settings' })
  const nodes = () => {
    const root = view.ui.overlays.find((o: any) => o.elementId === 'settings')?.surface.root
    const flat: any[] = []
    const visit = (n: any) => {
      flat.push(n)
      n?.children?.forEach(visit)
    }
    visit(root)
    return flat
  }
  const find = (suffix: string) => nodes().find(n => n?.id?.endsWith(suffix))
  expect(find('masterGainDb-slider-control')?.control?.scale).toMatchObject({ min: -80, max: 12 })
  expect(find('spatialOutputProfile-select')?.control?.options).toHaveLength(3)
  const control = () => find('outputDevice-select')?.control
  expect(control()?.options.map((o: any) => o.label)).toEqual(['系统默认 · Speakers', 'Speakers', 'USB'])
  const { action, metadata } = control().options[2].intent
  await send('ui/intent', { action, ...metadata })
  expect(requests.at(-1)).toBe(usb.id)
  const profile = () => JSON.parse(stored.get('call-me-tomorrow:settings:call-me-tomorrow')!)
  expect(profile().scopes['native-audio']).toEqual({ outputDevice: usb.id })
  await send('audio/outputs', { ...routes, preferred: usb.id, devices: [speakers] })
  expect(control().options[control().selectedIndex].label).toContain('已断开')
  // A late system reply must not erase a newer request or its saved preference.
  await send('audio/outputs', routes)
  expect(control().options[control().selectedIndex].label).toContain('已断开')
  expect(profile().scopes['native-audio']).toEqual({ outputDevice: usb.id })
  await send('audio/outputs', { ...routes, preferred: usb.id, activeId: usb.id })
  expect(control().options[control().selectedIndex].label).toBe('USB')
  await send('ui/intent', { action: 'settings-close', targetId: 'settings' })
  expect(session.getInteractionDiagnostics().screen).toBe('title')
  const visibleLayers = () => view.ui.overlays.map((o: any) => o.elementId)
  expect(visibleLayers()).toEqual(expect.arrayContaining(['demo-title-art', 'demo-app-shell']))
  expect(visibleLayers()).not.toContain('settings')
  await send('ui/intent', { action: 'open', arg0: 'settings' })
  await send('ui/intent', { action: 'settings-close', targetId: 'settings' })
  expect(visibleLayers()).toEqual(expect.arrayContaining(['demo-title-art', 'demo-app-shell']))
  expect(view.ui.overlays.find((o: any) => o.elementId === 'demo-app-shell').surface.pageTransition.key).toBe('title')
  expect(view.audio?.tracks?.find((track: any) => track.kind === 'bgm')?.id).toEqual(title?.id)

  disconnect()
  await session.destroy()
  requests.length = 0
  session = await createDemoNativeSession()
  disconnect = session.connectPipelineBridge({
    emit(event, payload) {
      if (event === 'audio/select-output')
        requests.push(payload)
    },
  })
  await vi.waitFor(() => expect(requests.at(-1)).toBe(usb.id))
  expect(requests).not.toContain('system')
})
