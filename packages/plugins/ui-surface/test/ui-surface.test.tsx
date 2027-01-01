/** @jsxImportSource @quajs/quaui */
import type { AssetRuntimeAdapter, BundleManifest } from '@quajs/assets'
import type { RuntimeModuleLoader } from '@quajs/engine'
import { MemoryAssetStorage } from '@quajs/assets'
import {
  getUiOverlayHostProjection,
  LogicToRenderEvents,
  QuaEngine,
  RenderToLogicEvents,
  UiOverlayPlugin,
} from '@quajs/engine'
import { Button, Column, Dialog, FilePicker, List, ListItem, Scroll, Select, Span, Table, TableCell, TableRow, Text } from '@quajs/quaui'
import { afterEach, describe, expect, it } from 'vitest'
import { defineUiSurface, UiSlot, UiSurfacePlugin } from '../src/index'

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function createQpkBytes(manifest: BundleManifest, files: Record<string, Uint8Array>): Uint8Array {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  let assetBytesTotal = 0
  for (const [path, data] of Object.entries(files)) {
    const pathBytes = encoder.encode(path)
    const entry = new Uint8Array(4 + pathBytes.length + 4 + data.length)
    const view = new DataView(entry.buffer)
    view.setUint32(0, pathBytes.length, true)
    entry.set(pathBytes, 4)
    view.setUint32(4 + pathBytes.length, data.length, true)
    entry.set(data, 8 + pathBytes.length)
    chunks.push(entry)
    assetBytesTotal += entry.length
  }
  const manifestBytes = encoder.encode(JSON.stringify(manifest))
  const header = new Uint8Array(32)
  const headerView = new DataView(header.buffer)
  header.set([0x51, 0x50, 0x4B, 0x00], 0)
  headerView.setUint32(4, 1, true)
  headerView.setUint32(8, 0, true)
  headerView.setUint32(12, 32, true)
  headerView.setBigUint64(16, BigInt(32 + assetBytesTotal), true)
  headerView.setBigUint64(24, BigInt(manifestBytes.length), true)
  const out = new Uint8Array(32 + assetBytesTotal + manifestBytes.length)
  out.set(header, 0)
  let offset = 32
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  out.set(manifestBytes, offset)
  return out
}

function createMemoryAdapter(): AssetRuntimeAdapter {
  return {
    name: 'ui-surface-test',
    storage: new MemoryAssetStorage(),
    crypto: { sha256: sha256Hex },
  }
}

describe('@quajs/plugin-ui-surface', () => {
  const engines: QuaEngine[] = []

  afterEach(async () => {
    while (engines.length > 0) {
      await engines.pop()?.destroy().catch(() => {})
    }
    QuaEngine.resetInstance()
  })

  it('compiles TSX surfaces with direct onClick callbacks, projects pure JSON via pipeline, reacts to scope updates, composes cross-package UiSlots, and isolates slot/intent faults', async () => {
    const qssBytes = new TextEncoder().encode('.hud-root { padding: 12px; }')
    const qssHash = await sha256Hex(qssBytes)

    const pkgABytes = createQpkBytes({
      name: 'pkg-a',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      bundleVersion: 1,
      buildNumber: 'b1',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {
        data: {
          'hud.qss': {
            name: 'hud.qss',
            path: 'assets/data/hud.qss',
            relativePath: 'data/hud.qss',
            size: qssBytes.byteLength,
            hash: qssHash,
            type: 'data',
            locales: ['default'],
          },
        },
      },
      runtimePackage: {
        id: 'pkg-a',
        version: '1.0.0',
        uiSurfaces: [{
          id: 'status-hud',
          assetName: 'ui/status-hud.js',
          qssAssets: ['hud.qss'],
          slot: 'hud',
          modal: false,
          watchScopes: ['player:stats'],
          openOnActivate: true,
        }],
      },
    }, { 'assets/data/hud.qss': qssBytes })

    const pkgBBytes = createQpkBytes({
      name: 'pkg-b',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      bundleVersion: 1,
      buildNumber: 'b1',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {},
      runtimePackage: {
        id: 'pkg-b',
        version: '1.0.0',
      },
    }, {})

    let throwInCallback = false
    const faults: any[] = []
    const loader: RuntimeModuleLoader = {
      async loadUiSurfaceModule() {
        return {
          default: defineUiSurface({
            id: 'status-hud',
            render(ctx) {
              const gold = ctx.getScopeValue<number>('player:stats', 'gold') ?? 0
              return (
                <Column id="hud-root" class="hud-root" width={360} height={180}>
                  <Text id="gold-label">{`Gold: ${gold}`}</Text>
                  <Button
                    id="add-gold"
                    onClick={() => {
                      if (throwInCallback) {
                        throw new Error('bad-button-handler')
                      }
                      ctx.engine.patchScopeState('player:stats', { gold: gold + 10 })
                    }}
                  >
                    +10
                  </Button>
                  <UiSlot id="hud:badges" />
                </Column>
              )
            },
          }),
        }
      },
    }

    const engine = new QuaEngine({
      appVersion: '1.0.0',
      assets: { adapter: createMemoryAdapter() },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      runtimeModuleLoader: loader,
      trustPolicy: { allowUnsignedInDevelopment: true },
    })
    engines.push(engine)
    const uiSurface = new UiSurfacePlugin()
    engine.use(new UiOverlayPlugin())
    engine.use(uiSurface)
    await engine.init()
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_FAULT, (c: any) => faults.push(c.event.payload))

    engine.defineScope('player:stats', { initialState: { gold: 50 }, externalAccess: 'write' })

    // Load pkg-a (opens status-hud automatically as a non-modal HUD without hijacking scene!)
    await engine.loadRuntimePackageFromBytes(pkgABytes, 'pkg-a.qpk')
    expect(getUiOverlayHostProjection(engine)).toBeUndefined()

    // Check projected pure-JSON overlay uses canonical slash key `runtime/pkg-a/status-hud`
    const overlay1 = engine.getViewState().ui.overlays?.['ui-surface-status-hud'] as any
    expect(overlay1.surface.key).toBe('runtime/pkg-a/status-hud')
    expect(overlay1.contentPackageId).toBe('pkg-a')
    const buttonNode = overlay1.surface.root.children.find((n: any) => n.id === 'add-gold')
    expect(buttonNode.intent.event).toBe('ui/intent')
    expect(buttonNode.intent.action).toMatch(/^cb\./)
    expect(buttonNode.intent.action).not.toContain(':')

    // Simulate renderer emitting pure JSON ui/intent over @quajs/pipeline -> triggers TSX callback!
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: {
        surfaceKey: overlay1.surface.key,
        action: buttonNode.intent.action,
      },
    })
    // Wait a microtask for reactive watchScopes re-projection
    await new Promise(resolve => queueMicrotask(resolve))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(engine.getScopeValue('player:stats', 'gold')).toBe(60)
    const overlay2 = engine.getViewState().ui.overlays?.['ui-surface-status-hud'] as any
    expect(overlay2.surface.root.children.find((n: any) => n.id === 'gold-label').text).toBe('Gold: 60')

    // Cross-package UiSlot contribution from pkg-b merges provenance into requiredRuntimePackages
    await engine.loadRuntimePackageFromBytes(pkgBBytes, 'pkg-b.qpk')
    let throwInSlot = false
    uiSurface.registerSlotContribution('hud:badges', {
      id: 'pkg-b-vip-badge',
      ownerPackageId: 'pkg-b',
      render() {
        if (throwInSlot) {
          throw new Error('slot-render-crash')
        }
        return <Text id="vip-badge">VIP</Text>
      },
    })
    await new Promise(resolve => setTimeout(resolve, 10))
    const overlay3 = engine.getViewState().ui.overlays?.['ui-surface-status-hud'] as any
    expect(overlay3.requiredRuntimePackages).toContain('pkg-a')
    expect(overlay3.requiredRuntimePackages).toContain('pkg-b')
    expect(overlay3.surface.root.children.some((n: any) => n.id === 'vip-badge')).toBe(true)

    // Fault Boundary for <UiSlot>: pkg-b throws during render -> ONLY pkg-b quarantined, pkg-a HUD stays alive!
    throwInSlot = true
    await uiSurface.projectSurface('status-hud')
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-b')).toBe(true)
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-a')).toBe(false)
    expect(faults.some(f => f.packageId === 'pkg-b' && f.phase === 'ui-render')).toBe(true)

    // Fault Boundary for ui/intent callback: pkg-a button throws -> pkg-a quarantined & overlay hidden!
    throwInCallback = true
    const latestBtn = (engine.getViewState().ui.overlays?.['ui-surface-status-hud'] as any).surface.root.children.find((n: any) => n.id === 'add-gold')
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: {
        surfaceKey: 'runtime/pkg-a/status-hud',
        action: latestBtn.intent.action,
      },
    })
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-a')).toBe(true)
    expect(engine.getViewState().ui.overlays?.['ui-surface-status-hud']).toBeUndefined()
  })

  it('runs the callback of a link inside a text', async () => {
    const engine = new QuaEngine({ appVersion: '1.0.0', assets: { adapter: createMemoryAdapter() }, saves: { preview: { defaults: { mode: 'disabled' } } } })
    engines.push(engine)
    const uiSurface = new UiSurfacePlugin()
    engine.use(new UiOverlayPlugin())
    engine.use(uiSurface)
    await engine.init()
    let opened = 0
    const count = 3
    uiSurface.registerSurface({
      id: 'saved',
      render: () => (
        <Text id="line" width={300}>
          Saved
          {' '}
          {count}
          {' files to '}
          <Span
            id="folder"
            onClick={() => {
              opened += 1
            }}
          >
            the save folder
          </Span>
        </Text>
      ),
    })
    await uiSurface.openSurface('saved')
    const { surface } = engine.getViewState().ui.overlays?.['ui-surface-saved'] as any
    const { runs, text } = surface.root
    expect(text).toBe('Saved 3 files to the save folder')
    expect(() => structuredClone(surface.root)).not.toThrow()
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: { surfaceKey: surface.key, action: runs.find((run: any) => run.id === 'folder').intent.action },
    })
    expect(opened).toBe(1)
  })

  it('runs the callback of a table row under a sticky header', async () => {
    const engine = new QuaEngine({ appVersion: '1.0.0', assets: { adapter: createMemoryAdapter() }, saves: { preview: { defaults: { mode: 'disabled' } } } })
    engines.push(engine)
    const uiSurface = new UiSurfacePlugin()
    engine.use(new UiOverlayPlugin())
    engine.use(uiSurface)
    await engine.init()
    const loaded: number[] = []
    uiSurface.registerSurface({
      id: 'saves',
      render: () => (
        <Scroll width={300} height={100}>
          <Table id="saves" columns="auto 1fr">
            <TableRow id="head" header style={{ position: 'sticky', top: 0, backgroundColor: '#1b2030' }}>
              <TableCell id="slot-head" onResize={({ metadata }) => loaded.push(Number(metadata?.size))}>Slot</TableCell>
              <TableCell>Scene</TableCell>
            </TableRow>
            {[1, 2].map(slot => (
              <TableRow id={`save-${slot}`} onClick={() => loaded.push(slot)}>
                <TableCell>{slot}</TableCell>
                <TableCell>Harbour</TableCell>
              </TableRow>
            ))}
          </Table>
        </Scroll>
      ),
    })
    await uiSurface.openSurface('saves')
    const { surface } = engine.getViewState().ui.overlays?.['ui-surface-saves'] as any
    expect(() => structuredClone(surface.root)).not.toThrow()
    const rows = surface.root.children[0].children
    expect(rows.map((row: any) => row.id)).toEqual(['head', 'save-1', 'save-2'])
    expect(rows[0].sticky).toMatchObject({ top: 0 })
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: { surfaceKey: surface.key, action: rows[2].intent.action },
    })
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: { surfaceKey: surface.key, action: rows[0].children[1].events.drag.action, column: 0, size: 120 },
    })
    expect(loaded).toEqual([2, 120])
  })

  it('runs the callbacks of a dialog, a list, a select and a file picker', async () => {
    const engine = new QuaEngine({ appVersion: '1.0.0', assets: { adapter: createMemoryAdapter() }, saves: { preview: { defaults: { mode: 'disabled' } } } })
    engines.push(engine)
    const uiSurface = new UiSurfacePlugin()
    engine.use(new UiOverlayPlugin())
    engine.use(uiSurface)
    await engine.init()

    const calls: unknown[] = []
    uiSurface.registerSurface({
      id: 'album',
      render: ctx => (
        <Dialog id="album" stage={ctx.viewport} width={600} height={400} onDismiss={() => calls.push('dismiss')}>
          <List id="tracks" height={200}>
            {['Dawn', 'Dusk'].map(track => <ListItem id={`track-${track}`} onClick={() => calls.push(track)}>{track}</ListItem>)}
          </List>
          <Select id="order" width={200} height={40} selectedIndex={0} options={['Oldest', 'Newest']} onChange={({ metadata }) => calls.push(metadata?.selectedIndex)} />
          <FilePicker id="cover" onChange={({ metadata }) => calls.push(metadata?.name)} onCancel={() => calls.push('cancel')}>Cover</FilePicker>
        </Dialog>
      ),
    })
    await uiSurface.openSurface('album')
    const { surface } = engine.getViewState().ui.overlays?.['ui-surface-album'] as any
    const nodes: any[] = []
    const visit = (node: any) => {
      nodes.push(node)
      node.children?.forEach(visit)
    }
    visit(surface.root)
    expect(surface.root).toEqual(JSON.parse(JSON.stringify(surface.root)))
    const control = (id: string) => nodes.find(node => node.id === id).control
    const dismiss = nodes.find(node => node.kind === 'Backdrop').intent
    const chosen = control('order').options[1].intent
    const sent = [
      dismiss,
      nodes.find(node => node.id === 'track-Dusk').intent,
      chosen,
      { ...control('cover').change, metadata: { name: 'cover.png', count: 1 } },
      control('cover').cancel,
    ]
    for (const { action, metadata } of sent) {
      await engine.getPipeline().receive({ type: RenderToLogicEvents.UI_INTENT, payload: { ...metadata, surfaceKey: surface.key, action } })
    }
    expect(calls).toEqual(['dismiss', 'Dusk', 1, 'cover.png', 'cancel'])
  })

  it('re-projects on locale change, unpacks flat metadata on ui/intent, and quarantines ONLY the slot contributor when its callback throws', async () => {
    const pkgBBytes = createQpkBytes({
      name: 'pkg-slot-fault',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      bundleVersion: 1,
      buildNumber: 'b1',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {},
      runtimePackage: {
        id: 'pkg-slot-fault',
        version: '1.0.0',
      },
    }, {})

    const engine = new QuaEngine({
      appVersion: '1.0.0',
      assets: { adapter: createMemoryAdapter() },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      trustPolicy: { allowUnsignedInDevelopment: true },
    })
    engines.push(engine)
    const uiSurface = new UiSurfacePlugin()
    engine.use(new UiOverlayPlugin())
    engine.use(uiSurface)
    await engine.init()

    const receivedMeta: unknown[] = []
    uiSurface.registerSurface({
      id: 'host-panel',
      render(ctx) {
        return (
          <Column id="host-root" width={300} height={200}>
            <Text id="loc-text">{`Locale: ${ctx.locale}`}</Text>
            <Button
              id="meta-btn"
              onClick={(payload) => {
                receivedMeta.push(payload.metadata)
              }}
            >
              Inspect
            </Button>
            <UiSlot id="host:actions" />
          </Column>
        )
      },
    })
    await uiSurface.openSurface('host-panel')

    // Locale change re-projects open surface automatically.
    await engine.setLocale('ja-JP')
    await new Promise(resolve => setTimeout(resolve, 10))
    const locOverlay = engine.getViewState().ui.overlays?.['ui-surface-host-panel'] as any
    expect(locOverlay.surface.root.children.find((n: any) => n.id === 'loc-text').text).toBe('Locale: ja-jp')

    // Top-level spread metadata on ui/intent (Web/WGPU style) reaches TSX callback as payload.metadata.
    const metaBtn = locOverlay.surface.root.children.find((n: any) => n.id === 'meta-btn')
    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: {
        surfaceKey: locOverlay.surface.key,
        action: metaBtn.intent.action,
        value: 'typed-text',
        checked: true,
      },
    })
    expect(receivedMeta).toEqual([{ value: 'typed-text', checked: true }])

    // Slot contribution button callback throwing inside Host surface quarantines ONLY pkg-slot-fault!
    await engine.loadRuntimePackageFromBytes(pkgBBytes, 'pkg-slot-fault.qpk')
    uiSurface.registerSlotContribution('host:actions', {
      id: 'bad-slot-btn',
      ownerPackageId: 'pkg-slot-fault',
      render() {
        return (
          <Button
            id="crash-btn"
            onClick={() => {
              throw new Error('contributor-callback-crash')
            }}
          >
            Boom
          </Button>
        )
      },
    })
    await new Promise(resolve => setTimeout(resolve, 10))
    const withSlotOverlay = engine.getViewState().ui.overlays?.['ui-surface-host-panel'] as any
    const crashBtn = withSlotOverlay.surface.root.children.find((n: any) => n.id === 'crash-btn')
    expect(crashBtn).toBeDefined()

    await engine.getPipeline().receive({
      type: RenderToLogicEvents.UI_INTENT,
      payload: {
        surfaceKey: withSlotOverlay.surface.key,
        action: crashBtn.intent.action,
      },
    })
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-slot-fault')).toBe(true)
    expect(engine.getViewState().ui.overlays?.['ui-surface-host-panel']).toBeDefined()
  })
})
