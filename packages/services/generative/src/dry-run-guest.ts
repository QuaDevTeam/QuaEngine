import type { NativeUiSurfaceProjection } from '@quajs/quaui/runtime'
import type { DryRunGuestInput, DryRunGuestResult } from './dry-run-contract'
import type { DraftDiagnostic } from './types'
import { base64UrlDecode } from '@quajs/assets'
import { createMemoryAssetsAdapter } from '@quajs/assets-memory'
import * as QuaEngineModule from '@quajs/engine'
import { LogicToRenderEvents, QuaEngine, RenderToLogicEvents } from '@quajs/engine'
import { StoryGraphPlugin } from '@quajs/plugin-story-graph'
import * as UiSurfaceModule from '@quajs/plugin-ui-surface'
import { UiSurfacePlugin } from '@quajs/plugin-ui-surface'
import * as QuaUiModule from '@quajs/quaui'
import * as QuaUiJsxRuntime from '@quajs/quaui/jsx-runtime'
import * as QuaUiRuntime from '@quajs/quaui/runtime'
import { createWebRuntimeModuleLoader } from '@quajs/security-web'
import { validateUiSurfaceForWgpu } from './surface-validation'
import './dry-run-environment'

export async function run(input: DryRunGuestInput): Promise<DryRunGuestResult> {
  const draft = input.manifest
  const options = input
  const diagnostics: DraftDiagnostic[] = []
  const surfacesTested: string[] = []
  const migrationScopes: Record<string, unknown> = {}
  let callbacksProbed = 0
  let saveLoadVerified = false
  let rollbackVerified = false
  let upgradeVerified = false
  // Stage 5: Headless QuaEngine Dry-Run
  const sharedModules: Record<string, Record<string, unknown>> = {
    '@quajs/engine': QuaEngineModule as unknown as Record<string, unknown>,
    '@quajs/quaui': QuaUiModule as unknown as Record<string, unknown>,
    '@quajs/quaui/runtime': QuaUiRuntime as unknown as Record<string, unknown>,
    '@quajs/quaui/jsx-runtime': QuaUiJsxRuntime as unknown as Record<string, unknown>,
    '@quajs/plugin-ui-surface': UiSurfaceModule as unknown as Record<string, unknown>,
  }
  const uiSurfacePlugin = new UiSurfacePlugin()
  const storyGraphPlugin = new StoryGraphPlugin()
  const moduleLoader = createWebRuntimeModuleLoader({
    moduleUrlMode: 'data-url',
    allowBlobFallback: true,
    sharedModules,
  })
  const engine = new QuaEngine({
    isolated: true,
    assets: {
      adapter: createMemoryAssetsAdapter(),
    },
    runtimeModuleLoader: moduleLoader,
    trustPolicy: {
      allowUnsignedInDevelopment: true,
      requireSignature: false,
      verifyPackage: () => ({
        trusted: true,
        trustLevel: 'trusted',
        executionMode: 'direct',
        contentPolicy: draft.contentMode ?? 'unrestricted',
      }),
    },
    saves: {
      preview: {
        defaults: { mode: 'disabled' },
      },
    },
    ...(options.hostSdk
      ? {
          appVersion: options.hostSdk.gameVersion,
          contracts: {
            engineContractVersion: options.hostSdk.engineContractVersion,
            hostContractVersion: options.hostSdk.hostContractVersion,
            pluginContracts: options.hostSdk.pluginContracts,
          },
        }
      : {}),
  })

  const observedFaults: Array<{ packageId: string, phase: string, message: string }> = []
  const faultListener = (ctx: any) => {
    const payload = ctx?.event?.payload
    if (payload) {
      observedFaults.push({
        packageId: String(payload.packageId || 'unknown'),
        phase: String(payload.phase || 'unknown'),
        message: String(payload.message || 'Unknown runtime package fault'),
      })
    }
  }

  try {
    await engine.init()
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_FAULT, faultListener)
    await engine.use(storyGraphPlugin)
    await engine.use(uiSurfacePlugin)

    // 5a. Mount & activate upstream packages first
    for (const upstream of options.upstreamQpkBuffers || []) {
      await engine.loadRuntimePackageFromBytes(base64UrlDecode(upstream.buffer), `${upstream.packageId}.qpk`, {
        activate: true,
      })
    }

    // 5b. Either run atomic migration upgrade test (v1 -> v2) or normal fresh activation
    if (options.migrationTest) {
      try {
        await engine.loadRuntimePackageFromBytes(
          base64UrlDecode(options.migrationTest.previousQpkBuffer),
          `${draft.id}@prev.qpk`,
          { activate: true, suspendIfIncompatible: true },
        )
        for (const [scopeId, seedValue] of Object.entries(options.migrationTest.seedScopes || {})) {
          if (!engine.getScopeState(scopeId)) {
            engine.getStore().commit('upsertScope', {
              id: scopeId,
              ownerPackageId: draft.id,
              version: 1,
              externalAccess: 'read',
              data: seedValue,
            })
          }
          else {
            engine.setScopeState(scopeId, seedValue as any)
          }
        }
        await engine.upgradeRuntimePackage(draft.id, base64UrlDecode(input.buffer))
        for (const scope of engine.getScopeDescriptors())
          migrationScopes[scope.id] = engine.getScopeState(scope.id)
        upgradeVerified = diagnostics.every(d => d.stage !== 'migration-upgrade')
      }
      catch (error) {
        diagnostics.push({
          stage: 'migration-upgrade',
          severity: 'error',
          code: 'migration-upgrade-failed',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
    else {
      await engine.loadRuntimePackageFromBytes(base64UrlDecode(input.buffer), `${draft.id}.qpk`, {
        activate: true,
      })
    }

    // 5c. Render every declared uiSurface (and host surfaces for slotTarget contributions) and validate for wgpu
    for (const surface of draft.uiSurfaces || []) {
      try {
        if (surface.slotTarget) {
          // Verify slot contribution renders inside any upstream/registered host surface
          let contributed = false
          const hostIds = uiSurfacePlugin.getRegisteredSurfaces()
            .filter(def => def.id !== surface.id)
            .map(def => def.id)
          for (const hostId of hostIds) {
            await uiSurfacePlugin.openSurface(hostId, {})
          }
          const overlays = Object.values(engine.getViewState().ui?.overlays || {})
          for (const overlay of overlays) {
            if (!Array.isArray(overlay.requiredRuntimePackages) || !overlay.requiredRuntimePackages.includes(draft.id))
              continue
            contributed = true
            const surf = (overlay as any)?.surface
            const proj = surf?.projection as NativeUiSurfaceProjection | undefined
            const key = surf?.key as string | undefined
            if (!proj || !key)
              continue
            diagnostics.push(...validateUiSurfaceForWgpu(proj, key))
            if (options.probeCallbacks !== false) {
              for (const action of collectCallbackActions(proj.root)) {
                await engine.getPipeline().emit(RenderToLogicEvents.UI_INTENT, {
                  surfaceKey: key,
                  action,
                  payload: {},
                })
                callbacksProbed += 1
              }
            }
          }
          if (!contributed)
            throw new Error(`No host rendered slot ${surface.slotTarget} for ${surface.id}.`)
          surfacesTested.push(surface.id)
          continue
        }

        await uiSurfacePlugin.openSurface(surface.id, {})
        surfacesTested.push(surface.id)
        const expectedKey = `runtime/${draft.id}/${surface.id}`
        const overlays = Object.values(engine.getViewState().ui?.overlays || {})
        const overlay = overlays.find((item: any) => item?.surface?.key === expectedKey)
        const projection = (overlay as any)?.surface?.projection as NativeUiSurfaceProjection | undefined
        if (!projection) {
          diagnostics.push({
            stage: 'dry-run',
            severity: 'error',
            code: 'surface-projection-missing',
            message: `Opening UI surface "${surface.id}" did not project surface "${expectedKey}" into view.ui.overlays.`,
          })
        }
        else {
          diagnostics.push(...validateUiSurfaceForWgpu(projection, (overlay as any)?.surface?.key || expectedKey, draft.id, {
            contentPackageId: (overlay as any)?.contentPackageId,
            requiredRuntimePackages: (overlay as any)?.requiredRuntimePackages,
          }))
          if (options.probeCallbacks !== false) {
            const actionIds = collectCallbackActions(projection.root)
            for (const action of actionIds) {
              await engine.getPipeline().emit(RenderToLogicEvents.UI_INTENT, {
                surfaceKey: expectedKey,
                action,
                payload: {},
              })
              callbacksProbed += 1
            }
          }
        }
      }
      catch (error) {
        diagnostics.push({
          stage: 'dry-run',
          severity: 'error',
          code: 'surface-render-failed',
          file: surface.assetName,
          message: `UI surface "${surface.id}" failed dry-run render: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    }

    // 5d. Save / Load round-trip check
    try {
      await engine.saveToSlot('dry-run-slot-1', { name: 'Dry Run Check' })
      await engine.loadFromSlot('dry-run-slot-1', { force: true })
      saveLoadVerified = true
    }
    catch (error) {
      diagnostics.push({
        stage: 'dry-run',
        severity: 'error',
        code: 'save-load-failed',
        message: `Save/Load dry-run failed: ${error instanceof Error ? error.message : String(error)}`,
      })
    }

    // 5e. Rollback smoke check
    try {
      const scopeId = 'qua-dry-run/rollback-probe'
      engine.defineScope(scopeId, { initialState: { value: 0 } })
      await engine.dialogue([1, 2].map(value => ({
        uuid: `qua-dry-run-step-${value}`,
        run: () => { engine.setScopeState(scopeId, { value }) },
      })))
      await engine.rollback('qua-dry-run-step-1')
      if (engine.getScopeValue(scopeId, 'value') !== 1)
        throw new Error('Rollback did not restore the recorded scope.')
      rollbackVerified = true
    }
    catch (error) {
      diagnostics.push({
        stage: 'dry-run',
        severity: 'error',
        code: 'rollback-check-failed',
        message: `Rollback dry-run failed: ${error instanceof Error ? error.message : String(error)}`,
      })
    }

    // 5f. Clean teardown / unload check (if package was loaded)
    if (engine.getRuntimePackages().some(pkg => pkg.id === draft.id)) {
      try {
        await engine.unloadRuntimePackage(draft.id, { force: true })
      }
      catch (error) {
        diagnostics.push({
          stage: 'dry-run',
          severity: 'error',
          code: 'unload-failed',
          message: `Unload dry-run failed: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    }

    for (const fault of observedFaults) {
      diagnostics.push({
        stage: 'dry-run',
        severity: 'error',
        code: 'runtime-package-fault',
        message: `Runtime package fault in "${fault.packageId}" (${fault.phase}): ${fault.message}`,
      })
    }
  }
  catch (error) {
    diagnostics.push({
      stage: 'dry-run',
      severity: 'error',
      code: 'dry-run-exception',
      message: error instanceof Error ? error.message : String(error),
    })
  }
  finally {
    try {
      engine.getPipeline().off(LogicToRenderEvents.RUNTIME_PACKAGE_FAULT, faultListener)
    }
    catch {
      // Ignore teardown cleanup errors.
    }
    try {
      await engine.destroy()
    }
    catch {
      // Ignore engine destroy cleanup errors.
    }
    try {
      moduleLoader.dispose()
    }
    catch {
      // Ignore module loader cleanup errors.
    }
  }

  return {
    ok: diagnostics.every(item => item.severity !== 'error'),
    diagnostics,
    migrationScopes,
    surfacesTested,
    callbacksProbed,
    saveLoadVerified,
    rollbackVerified,
    upgradeVerified,
  }
}

function collectCallbackActions(node: any): string[] {
  const actions: string[] = []
  const seen = new Set<string>()
  const pushAction = (intent: any) => {
    const action = intent?.action
    if (typeof action === 'string' && action.startsWith('cb.') && !seen.has(action)) {
      seen.add(action)
      actions.push(action)
    }
  }
  const visit = (current: any) => {
    if (!current || typeof current !== 'object')
      return
    pushAction(current.intent)
    if (current.events && typeof current.events === 'object') {
      for (const evIntent of Object.values(current.events)) {
        pushAction(evIntent)
      }
    }
    if (current.control && typeof current.control === 'object') {
      pushAction(current.control.change)
      pushAction(current.control.submit)
      if (Array.isArray(current.control.options)) {
        for (const opt of current.control.options) {
          pushAction(opt?.intent)
        }
      }
    }
    if (Array.isArray(current.children)) {
      for (const child of current.children) {
        visit(child)
      }
    }
  }
  visit(node)
  return actions
}

export { advanceTimer } from './dry-run-environment'
