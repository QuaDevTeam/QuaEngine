import type { AssetLoadingPluginOptions } from '@quajs/plugin-asset-loading'
import { afterEach, expect, it, vi } from 'vitest'
import { DEMO_NATIVE_STARTUP } from '../src/game/config'
import { PROGRESS_EXIT_MS, TITLE_REVEAL_MS } from '../src/game/ui/loading'
import { createDemoNativeSession } from '../src/targets/native/session'

let session: Awaited<ReturnType<typeof createDemoNativeSession>> | undefined
let disconnect: (() => void) | undefined

// Project authors can tune the timers, omit the hook or skip the loader entirely.
function expectedStartup(options: AssetLoadingPluginOptions['nativeStartup']) {
  if (options === 'skip')
    return { skip: true }
  if (!options)
    return undefined
  const { strategy, ...timing } = options
  return strategy ? { ...timing, checkId: expect.any(Number) } : timing
}

afterEach(async () => {
  disconnect?.()
  await session?.destroy()
  vi.unstubAllEnvs()
})

it.each([true, false])('only dissolves a presented loader over the prepared title (presented=%s)', async (presented) => {
  vi.stubEnv('VITE_QUA_EDITOR_PREVIEW', '0')
  session = await createDemoNativeSession()
  const views: any[] = []
  disconnect = session.connectPipelineBridge({
    emit(event, payload) {
      if (event === 'view/update')
        views.push((payload as { view: unknown }).view)
    },
  })
  const latest = () => views.at(-1)
  const fetching = () => latest()?.plugins['asset-loading']
  const overlap = () => views.find(view => view.ui.overlays.length === 3 && view.plugins['asset-loading']?.visible)
  await vi.waitFor(() => expect(fetching()?.preparation?.id).toBeDefined())
  const check = fetching().nativeStartup
  expect(check).toEqual(expectedStartup(DEMO_NATIVE_STARTUP))
  const id = fetching().preparation.id
  if (check?.checkId) {
    await session.dispatchIntent({
      type: 'asset-loading/startup-check',
      payloadJson: JSON.stringify({ checkId: check.checkId, elapsedMs: check.revealAfterMs ?? 400, finishing: !presented }),
    })
    await vi.waitFor(() => expect(fetching()?.nativeStartup?.checkId).not.toBe(check.checkId))
  }
  expect(fetching().preparation.id).toBe(id)
  expect(latest().ui.overlays).toMatchObject([{ elementId: 'asset-loading', surface: { root: { opacity: 1 } } }])
  await session.dispatchIntent({
    type: 'asset-loading/renderer-progress',
    payloadJson: JSON.stringify({ id: fetching().preparation.id, completed: 1, total: 1, presented }),
  })
  if (presented) {
    await vi.waitFor(() => expect(overlap()).toBeDefined())
    const [art, menu, cover] = overlap().ui.overlays
    expect(art.elementId).toBe('demo-title-art')
    expect(menu.elementId).toBe('demo-app-shell')
    expect(cover.surface.root).toMatchObject({
      id: 'asset-loading-root',
      opacity: 0,
      transitions: [{ property: 'opacity', durationMs: TITLE_REVEAL_MS }],
    })
    expect(cover.surface.root.children).toContainEqual(expect.objectContaining({
      id: 'loading-transfer',
      opacity: 0,
      transitions: [expect.objectContaining({ durationMs: PROGRESS_EXIT_MS })],
    }))
    await session.dispatchIntent({ type: 'ui/intent', payloadJson: JSON.stringify({ action: 'open', arg0: 'story' }) })
    expect(session.getInteractionDiagnostics().screen).toBe('loading')
  }
  await vi.waitFor(() => expect(session!.getInteractionDiagnostics().screen).toBe('title'), { timeout: 2500 })
  expect(Boolean(overlap())).toBe(presented)
  expect(latest().ui.overlays).toMatchObject([{ elementId: 'demo-title-art' }, { elementId: 'demo-app-shell' }])
})

it('blocks player actions during loading while answering editor status and accepting GPU completion', async () => {
  vi.stubEnv('VITE_QUA_EDITOR_PREVIEW', '1')
  session = await createDemoNativeSession()
  const messages: { event: string, payload: any }[] = []
  disconnect = session.connectPipelineBridge({
    emit(event, payload) {
      messages.push({ event, payload })
    },
  })
  const plugins = () => messages.filter(message => message.event === 'view/update').at(-1)?.payload.view.plugins
  const loading = () => plugins()?.['asset-loading']
  await vi.waitFor(() => expect(loading()?.preparation?.id).toBeDefined())
  expect(loading().phase).toBe('loading-local')
  expect(plugins().fonts.faces).toMatchObject([{ family: 'Noto Serif', assetName: 'NotoSerifSC-Regular.otf' }])
  expect(session.getInteractionDiagnostics().screen).toBe('loading')
  await session.dispatchIntent({ type: 'ui/intent', payloadJson: JSON.stringify({ action: 'open', arg0: 'story' }) })
  expect(session.getInteractionDiagnostics().screen).toBe('loading')
  await session.dispatchIntent({ type: 'editor/preview/request', payloadJson: JSON.stringify({ id: 'loading-status', command: { action: 'status' } }) })
  expect(messages.find(message => message.event === 'editor/preview/response')?.payload).toMatchObject({ id: 'loading-status', result: expect.any(Object) })
  const first = loading().preparation.id
  const reply = (id: string, error?: string) => session!.dispatchIntent({
    type: 'asset-loading/renderer-progress',
    payloadJson: JSON.stringify({ id, completed: error ? 0 : 1, total: 1, error }),
  })
  await reply(first, 'Image decode failed')
  await vi.waitFor(() => expect(loading().state).toBe('error'))
  await session.dispatchIntent({ type: 'ui/intent', payloadJson: JSON.stringify({ action: 'asset-loading-retry' }) })
  await vi.waitFor(() => expect(loading()).toMatchObject({ attempt: 2, preparation: { id: expect.any(String) } }))
  const second = loading().preparation.id
  expect(second).not.toBe(first)
  await reply(first)
  expect(session.getInteractionDiagnostics().screen).toBe('loading')
  await reply(second)
  await vi.waitFor(() => expect(session!.getInteractionDiagnostics().screen).toBe('title'))
  expect(plugins().fonts.faces).toMatchObject([
    { family: 'Noto Serif', assetName: 'NotoSerifSC-Regular.otf' },
    { family: 'Noto Sans', assetName: 'NotoSansCJKsc-Regular.otf' },
  ])
})
