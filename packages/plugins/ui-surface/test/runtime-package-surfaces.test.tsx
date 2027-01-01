/** @jsxImportSource @quajs/quaui */
import type { AssetRuntimeAdapter, BundleManifest, RuntimePackageManifest } from '@quajs/assets'
import type { UiSurfaceDefinition } from '../src/index'
import { MemoryAssetStorage } from '@quajs/assets'
import { getUiOverlayHostProjection, QuaEngine, UiOverlayPlugin } from '@quajs/engine'
import { Column, Text } from '@quajs/quaui'
import { afterEach, describe, expect, it } from 'vitest'
import { defineUiSurface, UiSlot, UiSurfacePlugin } from '../src/index'

/** Host surfaces and packages share one screen, and packages can stop without leaving the game. */
describe('surfaces of the host and of runtime packages', () => {
  const engines: QuaEngine[] = []
  let surfaceModules: Record<string, UiSurfaceDefinition> = {}

  afterEach(async () => {
    surfaceModules = {}
    await Promise.all(engines.splice(0).map(engine => engine.destroy().catch(() => {})))
    QuaEngine.resetInstance()
  })

  async function createGame(options: { overlayHost?: boolean } = {}) {
    const engine = new QuaEngine({
      assets: { adapter: createAdapter() },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      trustPolicy: { allowUnsignedInDevelopment: true },
      runtimeModuleLoader: {
        loadUiSurfaceModule: async record => ({ default: surfaceModules[record.assetName] }),
      },
    })
    engines.push(engine)
    const surfaces = new UiSurfacePlugin()
    if (options.overlayHost !== false)
      engine.use(new UiOverlayPlugin())
    engine.use(surfaces)
    await engine.init()
    engine.defineScope('player', { initialState: { gold: 1 }, externalAccess: 'write' })
    return { engine, surfaces }
  }

  const goldHud = defineUiSurface({
    id: 'host-hud',
    slot: 'hud',
    render: ctx => (
      <Column id="hud-root" width={300} height={100}>
        <Text id="label">{`Gold ${ctx.getScopeValue('player', 'gold')}`}</Text>
        <UiSlot id="badges" />
      </Column>
    ),
  })

  function labelSurface(id: string, text: string): UiSurfaceDefinition {
    return defineUiSurface({ id, render: ctx => <Text id="label">{`${text}${ctx.props.note ?? ''}`}</Text> })
  }

  it.each([true, false])('keeps the host HUD running when the package whose story updated it is quarantined (overlay host: %s)', async (overlayHost) => {
    const { engine, surfaces } = await createGame({ overlayHost })
    await engine.loadRuntimePackageFromBytes(createPackage('gen-a'), 'gen-a.qpk')
    await engine.setStoryPoint({ sceneId: 'cave', stepId: 'cave-1', contentPackageId: 'gen-a' })
    surfaces.registerSurface(goldHud)
    await surfaces.openSurface('host-hud')
    await surfaces.updateSurface('host-hud', { compact: true })
    if (!overlayHost)
      expect(overlay(engine, 'host-hud')?.contentPackageId).toBeUndefined()

    await engine.quarantineRuntimePackage('gen-a', 'test', new Error('crashed'))

    expect(surfaces.getProjection().openSurfaces['host-hud']?.props).toEqual({ compact: true })
    engine.patchScopeState('player', { gold: 2 })
    await settle()
    expect(texts(engine, 'host-hud')).toEqual(['Gold 2'])
  })

  it('keeps the host HUD on screen when a package that filled one of its slots unloads', async () => {
    const { engine, surfaces } = await createGame()
    surfaces.registerSurface(goldHud)
    await surfaces.openSurface('host-hud')
    await engine.loadRuntimePackageFromBytes(createPackage('gen-a'), 'gen-a.qpk')
    surfaces.registerSlotContribution('badges', { id: 'badge', ownerPackageId: 'gen-a', render: () => <Text id="badge-a">A</Text> })
    await settle()
    expect(texts(engine, 'host-hud')).toEqual(['Gold 1', 'A'])

    await engine.unloadRuntimePackage('gen-a', { force: true })
    await settle()
    expect(texts(engine, 'host-hud')).toEqual(['Gold 1'])
    expect(overlay(engine, 'host-hud')?.requiredRuntimePackages).toBeUndefined()
  })

  it('rejects a package that reuses the surface id of another package or of the host', async () => {
    const { engine, surfaces } = await createGame()
    surfaces.registerSurface(goldHud)
    surfaceModules = { 'a.js': labelSurface('hud', 'A'), 'b.js': labelSurface('hud', 'B'), 'c.js': labelSurface('host-hud', 'C') }
    await engine.loadRuntimePackageFromBytes(createPackage('gen-a', { uiSurfaces: [{ id: 'hud', assetName: 'a.js', openOnActivate: true }] }), 'gen-a.qpk')

    await expect(engine.loadRuntimePackageFromBytes(createPackage('gen-b', { uiSurfaces: [{ id: 'hud', assetName: 'b.js', openOnActivate: true }] }), 'gen-b.qpk'))
      .rejects
      .toThrow('Runtime package "gen-b" cannot register UI surface "hud": runtime package "gen-a" already owns this id.')
    await expect(engine.loadRuntimePackageFromBytes(createPackage('gen-c', { uiSurfaces: [{ id: 'host-hud', assetName: 'c.js' }] }), 'gen-c.qpk'))
      .rejects
      .toThrow('the host already owns this id')

    expect(texts(engine, 'hud')).toEqual(['A'])
    await surfaces.updateSurface('hud', { note: '!' })
    expect(texts(engine, 'hud')).toEqual(['A!'])
    expect(surfaces.getRegisteredSurfaces().map(surface => surface.id).sort()).toEqual(['host-hud', 'hud'])
  })

  it('lets the host take over the id of a package surface', async () => {
    const { engine, surfaces } = await createGame()
    surfaceModules = { 'a.js': labelSurface('hud', 'A') }
    await engine.loadRuntimePackageFromBytes(createPackage('gen-a', { uiSurfaces: [{ id: 'hud', assetName: 'a.js', openOnActivate: true }] }), 'gen-a.qpk')

    surfaces.registerSurface(labelSurface('hud', 'Host'))
    expect(overlay(engine, 'hud')).toBeUndefined()
    await surfaces.openSurface('hud')
    expect(overlay(engine, 'hud')).toMatchObject({ surface: { key: 'surface/hud' } })

    await engine.unloadRuntimePackage('gen-a', { force: true })
    expect(texts(engine, 'hud')).toEqual(['Host'])
  })

  it('shows slot contributions of two packages that use the same id', async () => {
    const { engine, surfaces } = await createGame()
    surfaces.registerSurface(goldHud)
    await surfaces.openSurface('host-hud')
    for (const packageId of ['gen-a', 'gen-b']) {
      await engine.loadRuntimePackageFromBytes(createPackage(packageId), `${packageId}.qpk`)
      surfaces.registerSlotContribution('badges', { id: 'badge', ownerPackageId: packageId, render: () => <Text id={packageId}>{packageId}</Text> })
    }
    await settle()
    expect(texts(engine, 'host-hud')).toEqual(['Gold 1', 'gen-a', 'gen-b'])

    await engine.unloadRuntimePackage('gen-b', { force: true })
    await settle()
    expect(texts(engine, 'host-hud')).toEqual(['Gold 1', 'gen-a'])
  })

  it('lays out open surfaces again when the stage changes, and only then', async () => {
    const { engine, surfaces } = await createGame()
    const renders: Record<string, string[]> = { menu: [], broken: [] }
    surfaces.registerSurface(defineUiSurface({
      id: 'menu',
      qss: '#menu { width: 50%; height: 10vh } @media (orientation: portrait) { #menu { width: 100% } }',
      render: (ctx) => {
        renders.menu.push(`${ctx.viewport.width}x${ctx.viewport.height}`)
        return <Column id="menu" />
      },
    }))
    surfaces.registerSurface(defineUiSurface({
      id: 'broken',
      render: (ctx) => {
        renders.broken.push(`${ctx.viewport.width}x${ctx.viewport.height}`)
        if (ctx.viewport.width < ctx.viewport.height)
          throw new Error('landscape only')
        return <Text id="label">ok</Text>
      },
    }))
    await surfaces.openSurface('menu')
    await surfaces.openSurface('broken')
    const bounds = () => overlay(engine, 'menu')?.surface.root.bounds
    expect(bounds()).toMatchObject({ width: 960, height: 108 })

    await engine.setLayoutProjection('portrait')
    await settle()
    expect(bounds()).toMatchObject({ width: 1080, height: 234 })

    // Other view updates, and a surface that cannot render for this stage, cause no further work.
    await engine.setUiVisible(false)
    await engine.setUiVisible(true)
    await settle()
    expect(renders).toEqual({ menu: ['1920x1080', '1080x2340'], broken: ['1920x1080', '1080x2340'] })
    expect(texts(engine, 'broken')).toEqual(['ok'])

    await surfaces.closeSurface('menu')
    await engine.setLayoutProjection('landscape')
    await settle()
    expect(overlay(engine, 'menu')).toBeUndefined()
    expect(renders.menu).toHaveLength(2)
    expect(renders.broken).toEqual(['1920x1080', '1080x2340', '1920x1080'])
  })

  it('closes a modal surface that opened the overlay host', async () => {
    const { engine, surfaces } = await createGame()
    surfaces.registerSurface(labelSurface('notes', 'Notes'))
    await surfaces.openSurface('notes')
    await surfaces.closeSurface('notes')

    expect(overlay(engine, 'notes')).toBeUndefined()
    expect(surfaces.getProjection().openSurfaces).toEqual({})
    expect(getUiOverlayHostProjection(engine)).toBeUndefined()
  })

  it('takes a modal surface off screen when an upgrade no longer has it', async () => {
    const { engine, surfaces } = await createGame()
    surfaceModules = { 'a.js': labelSurface('journal', 'v1') }
    await engine.loadRuntimePackageFromBytes(createPackage('gen-a', { uiSurfaces: [{ id: 'journal', assetName: 'a.js' }] }), 'gen-a.qpk')
    await surfaces.openSurface('journal')

    await engine.upgradeRuntimePackage('gen-a', createPackage('gen-a', { version: '2.0.0' }))
    expect(overlay(engine, 'journal')).toBeUndefined()
    expect(surfaces.getRegisteredSurfaces()).toEqual([])
  })

  it.each([true, false])('restores a disabled surface with its props (overlay host: %s)', async (overlayHost) => {
    const { engine, surfaces } = await createGame({ overlayHost })
    surfaces.registerSurface(labelSurface('notes', 'Notes'))
    await surfaces.openSurface('notes', { note: ' 7' })

    await engine.disableRuntimeTarget({ targetKind: 'ui-surface', targetId: 'notes' })
    expect(overlay(engine, 'notes')).toBeUndefined()

    await engine.enableRuntimeTarget({ targetKind: 'ui-surface', targetId: 'notes' })
    expect(texts(engine, 'notes')).toEqual(['Notes 7'])
  })

  it('restores the open surfaces of a package that recovers or is upgraded, but not after it unloads', async () => {
    const { engine, surfaces } = await createGame()
    surfaceModules = { 'a.js': labelSurface('journal', 'v1'), 'a2.js': labelSurface('journal', 'v2') }
    const first = createPackage('gen-a', { uiSurfaces: [{ id: 'journal', assetName: 'a.js' }] })
    await engine.loadRuntimePackageFromBytes(first, 'gen-a.qpk')
    await surfaces.openSurface('journal', { note: ' p3' })

    await engine.quarantineRuntimePackage('gen-a', 'test', new Error('crashed'))
    expect(overlay(engine, 'journal')).toBeUndefined()
    expect(engine.getRuntimeViewRequiredPackageIds()).not.toContain('gen-a')
    await engine.recoverFromFaultedPackage('gen-a')
    expect(texts(engine, 'journal')).toEqual(['v1 p3'])

    await engine.upgradeRuntimePackage('gen-a', createPackage('gen-a', { version: '2.0.0', uiSurfaces: [{ id: 'journal', assetName: 'a2.js' }] }))
    expect(texts(engine, 'journal')).toEqual(['v2 p3'])

    await engine.unloadRuntimePackage('gen-a', { force: true })
    expect(surfaces.getProjection().openSurfaces).toEqual({})
    await engine.loadRuntimePackageFromBytes(first, 'gen-a.qpk')
    expect(overlay(engine, 'journal')).toBeUndefined()
  })
})

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 10))
}

function overlay(engine: QuaEngine, surfaceId: string): Record<string, any> | undefined {
  return engine.getViewState().ui.overlays?.[`ui-surface-${surfaceId}`] as Record<string, any> | undefined
}

function texts(engine: QuaEngine, surfaceId: string): string[] {
  const collect = (node: any): string[] => node
    ? [...(typeof node.text === 'string' ? [node.text] : []), ...(node.children || []).flatMap(collect)]
    : []
  return collect(overlay(engine, surfaceId)?.surface.root)
}

function createAdapter(): AssetRuntimeAdapter {
  return {
    name: 'ui-surface-runtime-package-test',
    storage: new MemoryAssetStorage(),
    crypto: {
      sha256: async (data) => {
        const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      },
    },
  }
}

function createPackage(id: string, options: Partial<RuntimePackageManifest> = {}): Uint8Array {
  const version = options.version || '1.0.0'
  const bundleVersion = Number(version.split('.')[0])
  const manifest = new TextEncoder().encode(JSON.stringify({
    name: id,
    version,
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion,
    buildNumber: `b${bundleVersion}`,
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    runtimePackage: { ...options, id, version },
  } as unknown as BundleManifest))
  const bytes = new Uint8Array(32 + manifest.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x51504B00, false)
  view.setUint32(4, 1, true)
  view.setUint32(12, 32, true)
  view.setBigUint64(16, 32n, true)
  view.setBigUint64(24, BigInt(manifest.length), true)
  bytes.set(manifest, 32)
  return bytes
}
