import type { NativeUiSurfaceProjection } from '@quajs/quaui/runtime'
import type { DryRunGuestInput, DryRunGuestResult, DryRunPackageBytes, GuestModuleName } from './dry-run-contract'
import type { DraftDiagnostic } from './types'
import { createMemoryAssetsAdapter } from '@quajs/assets-memory'
import * as CharacterModule from '@quajs/character'
import * as QuaEngineModule from '@quajs/engine'
import { initEngine, LogicToRenderEvents, QuaEngine, RenderToLogicEvents } from '@quajs/engine'
import * as StoryGraphModule from '@quajs/plugin-story-graph'
import { StoryGraphPlugin } from '@quajs/plugin-story-graph'
import * as UiSurfaceModule from '@quajs/plugin-ui-surface'
import { UiSurfacePlugin } from '@quajs/plugin-ui-surface'
import * as QuaUiModule from '@quajs/quaui'
import * as QuaUiJsxRuntime from '@quajs/quaui/jsx-runtime'
import * as QuaUiRuntime from '@quajs/quaui/runtime'
import { createWebRuntimeModuleLoader } from '@quajs/security-web'
import { hostSha256, progress } from './dry-run-environment'
import { createHostModuleStubs } from './dry-run-host-modules'
import { createCallbackProbes } from './dry-run-probes'
import { describeError, probeStory } from './dry-run-story'
import { validateUiSurfaceForWgpu } from './surface-validation'

export async function run(input: DryRunGuestInput, bytes: DryRunPackageBytes<ArrayBuffer>): Promise<DryRunGuestResult> {
  const draft = input.manifest
  const options = input
  const diagnostics: DraftDiagnostic[] = []
  const surfacesTested: string[] = []
  let scriptsTested: string[] = []
  let scenesTested: string[] = []
  const migrationScopes: Record<string, unknown> = {}
  let callbacksProbed = 0
  let saveLoadVerified = false
  let rollbackVerified = false
  let upgradeVerified = false
  // Stage 5: Headless QuaEngine Dry-Run
  const guestModules: Record<GuestModuleName, object> = {
    '@quajs/character': CharacterModule,
    '@quajs/engine': QuaEngineModule,
    '@quajs/plugin-story-graph': StoryGraphModule,
    '@quajs/plugin-ui-surface': UiSurfaceModule,
    '@quajs/quaui': QuaUiModule,
    '@quajs/quaui/jsx-runtime': QuaUiJsxRuntime,
    '@quajs/quaui/runtime': QuaUiRuntime,
  }
  const hostModules = createHostModuleStubs(input.hostModules)
  const uiSurfacePlugin = new UiSurfacePlugin()
  const storyGraphPlugin = new StoryGraphPlugin()
  const moduleLoader = createWebRuntimeModuleLoader({
    moduleUrlMode: 'data-url',
    allowBlobFallback: true,
    sharedModules: { ...hostModules.modules, ...guestModules as Record<string, Record<string, unknown>> },
  })
  // The game's singleton, because draft code may use the global engine helpers.
  const engine = QuaEngine.getInstance({
    assets: {
      adapter: { ...createMemoryAssetsAdapter(), crypto: { sha256: hostSha256 } },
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
    await initEngine()
    CharacterModule.configureCharacterRuntime({ engine })
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_FAULT, faultListener)
    await engine.use(storyGraphPlugin)
    await engine.use(uiSurfacePlugin)

    // 5a. Mount & activate upstream packages first
    for (const [index, packageId] of (options.upstreamPackageIds || []).entries()) {
      progress(`Upstream package "${packageId}"`)
      await engine.loadRuntimePackageFromBytes(new Uint8Array(bytes.upstream[index]), `${packageId}.qpk`, {
        activate: true,
      })
    }

    // 5b. Either run atomic migration upgrade test (v1 -> v2) or normal fresh activation
    progress('Package activation')
    if (options.migrationTest && bytes.previous) {
      try {
        await engine.loadRuntimePackageFromBytes(
          new Uint8Array(bytes.previous),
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
        await engine.upgradeRuntimePackage(draft.id, new Uint8Array(bytes.draft))
        for (const scope of engine.getScopeDescriptors())
          migrationScopes[scope.id] = engine.getScopeState(scope.id)
        upgradeVerified = diagnostics.every(d => d.stage !== 'migration-upgrade')
      }
      catch (error) {
        diagnostics.push({
          stage: 'migration-upgrade',
          severity: 'error',
          code: 'migration-upgrade-failed',
          message: describeError(error),
        })
      }
    }
    else {
      await engine.loadRuntimePackageFromBytes(new Uint8Array(bytes.draft), `${draft.id}.qpk`, {
        activate: true,
      })
    }

    // 5c. Render every declared uiSurface (and host surfaces for slotTarget contributions) and validate for wgpu
    for (const surface of draft.uiSurfaces || []) {
      progress(`UI surface "${surface.id}"`)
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
              for (const probe of createCallbackProbes(proj.root, key)) {
                await engine.getPipeline().emit(RenderToLogicEvents.UI_INTENT, probe)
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
            for (const probe of createCallbackProbes(projection.root, expectedKey)) {
              await engine.getPipeline().emit(RenderToLogicEvents.UI_INTENT, probe)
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
          message: `UI surface "${surface.id}" failed dry-run render: ${describeError(error)}`,
        })
      }
    }

    // 5d. Save / Load round-trip check
    progress('Save/load check')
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
        message: `Save/Load dry-run failed: ${describeError(error)}`,
      })
    }

    // 5e. Rollback smoke check
    progress('Rollback check')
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
        message: `Rollback dry-run failed: ${describeError(error)}`,
      })
    }

    // 5f. Run every declared script and scene
    if (engine.getRuntimePackages().some(pkg => pkg.id === draft.id && pkg.state === 'active')) {
      const story = await probeStory({
        engine,
        input,
        diagnostics,
        progress,
        takeHostValueUsage: hostModules.takeValueUsage,
      })
      scriptsTested = story.scriptsTested
      scenesTested = story.scenesTested
    }

    // 5g. Clean teardown / unload check (if package was loaded)
    progress('Package unload')
    if (engine.getRuntimePackages().some(pkg => pkg.id === draft.id)) {
      try {
        await engine.unloadRuntimePackage(draft.id, { force: true })
      }
      catch (error) {
        diagnostics.push({
          stage: 'dry-run',
          severity: 'error',
          code: 'unload-failed',
          message: `Unload dry-run failed: ${describeError(error)}`,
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
      message: describeError(error),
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
    scriptsTested,
    scenesTested,
    callbacksProbed,
    saveLoadVerified,
    rollbackVerified,
    upgradeVerified,
  }
}

export { advanceTimer } from './dry-run-environment'
