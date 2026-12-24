import type { RendererPlugin } from '@quajs/render-core'
import type { QuaWebDomRendererPlugin } from '../src/dom'
import { Pipeline } from '@quajs/pipeline'
import { emitLogicToRender, LogicToRenderEvents, onRenderToLogic, RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQuaWebRendererController } from '../src/controller'
import { emptyView } from '../src/defaults'
import { createQuaWebDomRenderer } from '../src/dom'
import { createQuaWebDomRendererHost } from '../src/framework-host'
import { createRendererInputController } from '../src/input'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('plugins and the renderer lifecycle', () => {
  it('releases plugins whose setup finishes after the renderer was destroyed', async () => {
    const pipeline = new Pipeline()
    const log: string[] = []
    onRenderToLogic(pipeline, RenderToLogicEvents.RENDER_READY, () => void log.push('ready'))
    let finishSetup!: () => void
    const slow: RendererPlugin = {
      name: 'slow',
      async setup(context) {
        context.addDisposer(() => log.push('early disposer'))
        await new Promise<void>((resolve) => {
          finishSetup = resolve
        })
        context.addDisposer(() => log.push('late disposer'))
      },
      destroy: () => { log.push('destroyed') },
    }
    const never: RendererPlugin = { name: 'never', setup: () => void log.push('never') }
    const controller = createQuaWebRendererController({ pipeline, plugins: [slow, never] })
    const starting = controller.start()
    await controller.destroy()
    finishSetup()
    await starting
    expect(log).toEqual(['early disposer', 'late disposer', 'destroyed'])
  })

  it('moves plugins to a new pipeline and tells its engine that the renderer is ready', async () => {
    const first = new Pipeline()
    const second = new Pipeline()
    const received: string[] = []
    const ready = vi.fn()
    onRenderToLogic(second, RenderToLogicEvents.RENDER_READY, ready)
    const plugin: RendererPlugin = {
      name: 'listener',
      setup(context) {
        context.addDisposer(context.onLogicToRender(LogicToRenderEvents.SYSTEM_MESSAGE, payload => void received.push(payload.message)))
      },
    }
    const controller = createQuaWebRendererController({ pipeline: first, plugins: [plugin] })
    await controller.start()
    await controller.setPipeline(second)
    await emitLogicToRender(first, LogicToRenderEvents.SYSTEM_MESSAGE, { message: 'old' })
    await emitLogicToRender(second, LogicToRenderEvents.SYSTEM_MESSAGE, { message: 'new' })
    expect(received).toEqual(['new'])
    expect(ready).toHaveBeenCalledTimes(1)
    await controller.destroy()
  })
})

describe('renderer plugins from runtime packages', () => {
  it('renders their layers until the package unloads, and loads repeated announcements once', async () => {
    const pipeline = new Pipeline()
    const container = document.createElement('div')
    document.body.append(container)
    const log: string[] = []
    const loader = vi.fn((): QuaWebDomRendererPlugin => ({
      name: 'weather',
      setup: () => { log.push('setup') },
      destroy: () => { log.push('destroy') },
      layers: [{
        id: 'weather',
        order: 20,
        render: ({ document }) => Object.assign(document.createElement('div'), { className: 'weather' }),
        dispose: () => { log.push('dispose') },
      }],
    }))
    const renderer = createQuaWebDomRenderer({ container, pipeline, runtimePluginLoader: loader, autoReady: false })
    await renderer.mount()
    const announce = () => emitLogicToRender(pipeline, LogicToRenderEvents.RUNTIME_PACKAGE_PLUGIN, { packageId: 'gen', plugins: [{ id: 'weather' }] })
    await announce()
    await vi.waitFor(() => expect(container.querySelectorAll('.weather')).toHaveLength(1))
    await announce()
    await announce()
    expect(loader).toHaveBeenCalledTimes(1)

    await emitLogicToRender(pipeline, LogicToRenderEvents.RUNTIME_PACKAGE_UNLOAD, { packageId: 'gen' })
    expect(container.querySelector('.weather')).toBeNull()
    expect(log).toEqual(['setup', 'dispose', 'destroy'])

    await announce()
    await vi.waitFor(() => expect(container.querySelectorAll('.weather')).toHaveLength(1))
    await renderer.unmount()
  })
})

describe('framework host updates', () => {
  it('keeps the renderer for an equal plugin list and the current view for a new one', async () => {
    const pipeline = new Pipeline()
    const container = document.createElement('div')
    document.body.append(container)
    const plugin: RendererPlugin = { name: 'one', setup() {} }
    const options = { container, pipeline, plugins: [plugin], autoReady: false, initialView: emptyView() }
    const host = createQuaWebDomRendererHost(options)
    await host.mount()
    const first = host.getRenderer()
    await host.update({ ...options, plugins: [plugin] })
    expect(host.getRenderer()).toBe(first)

    const view = { ...emptyView(), dialogue: { ...emptyView().dialogue, visible: true, text: 'now' } }
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, { view } as any)
    await host.update({ ...options, plugins: [plugin, { name: 'two', setup() {} }] })
    expect(host.getRenderer()).not.toBe(first)
    expect(host.getSnapshot()?.view).toBe(view)
    await host.destroy()
  })
})

describe('keys held while the window loses focus', () => {
  it('ends skip and fast-forward', async () => {
    const pipeline = new Pipeline()
    const events: string[] = []
    onRenderToLogic(pipeline, RenderToLogicEvents.USER_INPUT_COMMAND, payload => void events.push(payload.command))
    const controller = createQuaWebRendererController({ pipeline })
    const input = createRendererInputController({
      actions: controller.actions,
      getViewState: () => controller.getViewState(),
      target: document,
      gamepad: false,
      pointer: false,
    })
    input.start()
    for (const [code, key] of [['KeyF', 'f'], ['ControlLeft', 'Control'], ['Enter', 'Enter']])
      document.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true }))
    window.dispatchEvent(new Event('blur'))
    await vi.waitFor(() => expect(events).toContain('skip:stop'))
    expect(events).toEqual(['fastForward:start', 'skip:start', 'advance', 'fastForward:stop', 'skip:stop'])
    // The key-up that arrives after focus returns must not stop anything a second time.
    input.stop()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(events).toHaveLength(5)
  })
})
