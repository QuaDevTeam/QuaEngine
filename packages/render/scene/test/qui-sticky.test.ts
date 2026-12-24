import type { QuiNode } from '@quajs/quaui'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { Box, Scroll, Table, TableCell, TableRow } from '@quajs/quaui'
import { compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { afterEach, expect, it } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createInputSceneRendererPlugin } from '../src/plugins/input'
import { createQuiSceneRendererPlugin } from '../src/qui'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

const sticky = (style: object) => ({ position: 'sticky', backgroundColor: '#ffffff', ...style }) as const

const h = (component: (props: any) => QuiNode, props: Record<string, unknown>, ...children: unknown[]) => component({ ...props, children })
const cell = (props: Record<string, unknown>, text: string) => h(TableCell, props, text)

/** A table with a sticky header and first column, and a sticky box inside another one. */
function files(scrollX = 0, scrollY = 0) {
  const rows = Array.from({ length: 10 }, (_, i) => h(TableRow, { id: `row-${i}`, height: 40, onClick: `open-${i}` }, cell({ id: `name-${i}`, style: sticky({ left: 0 }) }, `${i}`), cell({ id: `size-${i}` }, '1 KB'), cell({ id: `date-${i}` }, 'Today')))
  const head = h(TableRow, { id: 'head', header: true, height: 40, style: sticky({ top: 0 }) }, cell({ id: 'name', onClick: 'sort', style: sticky({ left: 0 }) }, 'Name'), cell({ id: 'size' }, 'Size'), cell({ id: 'date' }, 'Date'))
  const inner = h(Box, { id: 'inner', height: 20, style: sticky({ top: 30 }) })
  const section = h(Box, { id: 'section', height: 300 }, h(Box, { id: 'outer', height: 80, style: sticky({ top: 10 }) }, inner))
  return h(Scroll, { id: 'files', scrollX, scrollY, width: 300, height: 200 }, h(Table, { id: 'table', columns: '120px 200px 200px' }, head, ...rows), section)
}

async function show(root: QuiNode) {
  const host = createFakeCocosHost()
  const pipeline = new Pipeline()
  const base = emptySceneView()
  const sent: string[] = []
  pipeline.on('ui/intent', ({ event }) => void sent.push((event.payload as { action: string }).action))
  const renderer = new QuaSceneRendererController({
    host,
    pipeline,
    initialView: { ...base, ui: { ...base.ui, overlays: { menu: { visible: true, surface: { key: 'key/menu', root: compileQuiTsxProjection(root).root } } } } },
    plugins: [createInputSceneRendererPlugin(), createQuiSceneRendererPlugin({ surfaceKeyPrefixes: ['key/'] })],
  })
  await renderer.start()
  await flush()
  cleanups.push(() => renderer.destroy())
  return {
    sent: () => sent.splice(0),
    wheel: async (deltaX: number, deltaY: number) => {
      await host.emitInput({ kind: 'pointer', phase: 'wheel', x: 150, y: 100, metadata: { deltaX, deltaY } })
      await flush()
    },
    click: async (x: number, y: number) => {
      for (const phase of ['down', 'up'] as const) await host.emitInput({ kind: 'pointer', phase, x, y })
      await flush()
    },
    places: () => Object.fromEntries([...host.nodesById.values()].filter(node => !node.destroyed && node.name).map(({ name, transform: { x, y } }) => [name, [x, y]])),
  }
}

it('moves sticky boxes while scrolling to where a new render puts them', async () => {
  const ui = await show(files())
  let [x, y] = [0, 0]
  const start = ui.places()
  for (const [dx, dy] of [[0, 30], [50, 0], [100, 250], [0, 130], [0, 60], [-150, -400]] as const) {
    await ui.wheel(dx, dy)
    x += dx
    y += dy
    const places = ui.places()
    expect(Object.keys(places)).toHaveLength(Object.keys(start).length)
    expect(places, `scrolled to ${x}, ${y}`).toEqual((await show(files(x, y))).places())
  }
  expect(ui.places()).not.toEqual(start)
})

it('sends clicks to rows and header cells, and none through a sticky header', async () => {
  const ui = await show(files())
  await ui.click(150, 60)
  expect(ui.sent()).toEqual(['open-0'])
  await ui.wheel(0, 100)
  await ui.click(200, 20)
  expect(ui.sent()).toEqual([])
  await ui.click(20, 20)
  expect(ui.sent()).toEqual(['sort'])
  await ui.click(200, 60)
  expect(ui.sent()).toEqual(['open-3'])
})
