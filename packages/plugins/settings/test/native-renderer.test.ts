import type { NativeUiSurfaceNodeProjection } from '@quajs/quaui/runtime'
import { RenderToLogicEvents } from '@quajs/engine'
import { createNativeRendererJsonFrameInput } from '@quajs/engine-native'
import { resolveUiFeatureIntent } from '@quajs/render-core'
import { describe, expect, it } from 'vitest'
import { SettingsRenderToLogicEvents } from '../src/contracts'
import {
  createSettingsUiSurfaceFeature,
  SETTINGS_UI_SURFACE_KEY,
} from '../src/surface'

describe('settings native renderer feature', () => {
  it('does not replace the engine UI overlay while settings is closed', () => {
    const feature = createSettingsUiSurfaceFeature()
    expect(feature.createOverlays({
      logicalHeight: 1080,
      logicalWidth: 1920,
      projection: { scopes: {} },
      safeArea: { x: 96, y: 0, width: 1728, height: 1080 },
      view: { ui: { overlays: { settings: { open: false } } } },
    })).toBeUndefined()
  })

  it('allows product bounds without modifying engine projections', () => {
    const bounds = { x: 470, y: 115, width: 980, height: 642 }
    const view = { ui: { overlays: { settings: { open: true } } } }
    const result = createSettingsUiSurfaceFeature({ resolvePanelBounds: () => bounds }).createOverlays({
      logicalWidth: 1920,
      logicalHeight: 1080,
      view,
      projection: { scopes: {} },
      safeArea: { x: 96, y: 0, width: 1728, height: 1080 },
    }) as { surface: { root: NativeUiSurfaceNodeProjection } }
    expect(findNode(result.surface.root, 'settings-panel')?.bounds).toEqual(bounds)
    expect(view).toEqual({ ui: { overlays: { settings: { open: true } } } })
  })

  it('projects exposed controls with safe-area placement and precomputed validated patches', () => {
    const frame = createNativeRendererJsonFrameInput({
      layout: { width: 1920, height: 1080, aspectRatio: 16 / 9, minAspectRatio: 16 / 10 },
      ui: {
        overlays: {
          settings: {
            open: true,
            scene: { overlay: { overlayStack: 'modal', stackPriority: 2, zIndex: 64 } },
          },
        },
      },
      plugins: {
        settings: {
          profileId: 'default',
          revision: 1,
          scopes: {
            '@quajs/plugin-settings': {
              defaults: { confirmBeforeQuit: true, nickname: 'Player', skipMode: 'all', textSpeedCps: 36 },
              packageId: 'runtime.settings',
              schema: {
                type: 'object',
                properties: {
                  confirmBeforeQuit: { type: 'boolean', title: 'Confirm Before Quit' },
                  nickname: { type: 'string', title: 'Nickname' },
                  skipMode: { type: 'string', title: 'Skip Mode', enum: ['read', 'all'] },
                  textSpeedCps: { type: 'number', title: 'Text Speed', minimum: 5, maximum: 120, multipleOf: 1 },
                },
              },
              ui: {
                groups: { flow: { label: 'Flow Control' } },
                controls: {
                  confirmBeforeQuit: { control: 'switch' },
                  skipMode: {
                    control: 'select',
                    group: 'flow',
                    options: [{ label: 'Read Text', value: 'read' }, { label: 'All Text', value: 'all' }],
                  },
                  textSpeedCps: { control: 'slider', group: 'flow', min: 5, max: 120, step: 1 },
                },
              },
              values: { confirmBeforeQuit: true, nickname: 'Player', skipMode: 'all', textSpeedCps: 36 },
            },
          },
          updatedAt: 1,
        },
      },
    }, { featureSurfaces: [createSettingsUiSurfaceFeature()] })

    const overlay = (frame.view.ui as { overlays: Array<Record<string, unknown>> }).overlays[0]
    const surface = overlay.surface as { key: string, root: NativeUiSurfaceNodeProjection }
    const confirm = findNode(surface.root, 'settings-field--quajs-plugin-settings-confirmBeforeQuit')
    const speed = findNode(surface.root, 'settings-field--quajs-plugin-settings-textSpeedCps')
    const nickname = findNode(surface.root, 'settings-field--quajs-plugin-settings-nickname')
    const skipValue = findNode(surface.root, 'settings-field--quajs-plugin-settings-skipMode-select-value')
    const confirmValue = findNode(surface.root, 'settings-field--quajs-plugin-settings-confirmBeforeQuit-value')
    const confirmTrack = findNode(surface.root, 'settings-field--quajs-plugin-settings-confirmBeforeQuit-switch-track')
    const speedControl = findNode(surface.root, 'settings-field--quajs-plugin-settings-textSpeedCps-slider-control')
    const speedValue = findNode(surface.root, 'settings-field--quajs-plugin-settings-textSpeedCps-value')
    const speedTrack = findNode(surface.root, 'settings-field--quajs-plugin-settings-textSpeedCps-slider-track')
    const groupLabel = findNode(surface.root, 'settings-group--quajs-plugin-settings-flow-label')
    const panel = findNode(surface.root, 'settings-panel')
    const title = findNode(surface.root, 'settings-title')
    const close = findNode(surface.root, 'settings-close')
    const skip = findNode(surface.root, 'settings-field--quajs-plugin-settings-skipMode-select')
    const skipChevron = findNode(surface.root, 'settings-field--quajs-plugin-settings-skipMode-select-chevron')

    expect(surface.key).toBe(SETTINGS_UI_SURFACE_KEY)
    expect(overlay).toEqual(expect.objectContaining({
      overlayStack: 'modal',
      stackPriority: 2,
      zIndex: 64,
    }))
    expect(confirm?.intent).toBeUndefined()
    expect(confirmTrack?.control).toEqual(expect.objectContaining({
      kind: 'switch',
      selectedIndex: 1,
      options: expect.arrayContaining([
        expect.objectContaining({ label: 'OFF', intent: expect.objectContaining({ metadata: expect.objectContaining({ patchJson: '{"confirmBeforeQuit":false}' }) }) }),
      ]),
    }))
    expect(speed?.intent).toBeUndefined()
    expect(speedControl?.control).toEqual(expect.objectContaining({
      kind: 'range',
      scale: { value: 36, min: 5, max: 120, step: 1 },
      change: expect.objectContaining({ metadata: { patchJson: '{"textSpeedCps":36}', pathJson: '["textSpeedCps"]', scope: '@quajs/plugin-settings' } }),
    }))
    expect(nickname?.intent).toBeUndefined()
    expect(confirmValue?.text).toBe('ON')
    expect(confirmTrack?.style?.borderRadius).toBe(12)
    expect(speedValue?.text).toBe('36 cps')
    expect(speedTrack?.style?.backgroundGradient).toEqual(expect.objectContaining({
      kind: 'linear',
      stops: [
        { color: 'rgba(129,229,255,0.46)', position: 0 },
        { color: 'rgba(233,192,111,0.76)', position: 1 },
      ],
    }))
    expect(skipValue?.text).toBe('All Text')
    expect(skip?.control).toEqual(expect.objectContaining({ kind: 'select', selectedIndex: 1 }))
    for (const state of ['hover', 'focus-visible'] as const) {
      expect(skip?.stateStyles?.[state]).toMatchObject({
        bounds: skip?.bounds,
        style: { borderRadius: 4, borderWidth: 1, backgroundColor: skip?.style?.backgroundColor },
      })
    }
    expect(skip?.stateStyles?.hover?.style?.backgroundGradient?.kind).toBe('linear')
    expect(skipChevron).toEqual(expect.objectContaining({
      kind: 'Box',
      role: 'ui-select-chevron-down',
    }))
    expect(close?.text).toBe('×')
    expect(groupLabel?.text).toBe('FLOW CONTROL')
    expect(groupLabel?.style?.fontSize).toBe(10)
    expect(panel?.bounds.height).toBe(552)
    expect(panel?.style?.boxShadow).toEqual(expect.objectContaining({ blurRadius: 48, offsetY: 18 }))
    expect(title?.style?.textShadow).toEqual(expect.objectContaining({ blurRadius: 10, offsetY: 2 }))
    expect(confirm?.provenance).toEqual({
      contentPackageId: 'runtime.settings',
      requiredRuntimePackages: ['runtime.settings'],
    })
  })

  it('caps overflowing panels and reaches every value of a large range', () => {
    const properties = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
      `value${i}`,
      { type: 'number', minimum: 0, maximum: 10000, multipleOf: 1 },
    ]))
    const frame = createNativeRendererJsonFrameInput({
      layout: { height: 1080, aspectRatio: 16 / 9 },
      ui: { overlays: { settings: { open: true } } },
      plugins: { settings: { scopes: { test: {
        schema: { type: 'object', properties },
        defaults: {},
        values: { value0: 5000 },
      } }, revision: 1 } },
    }, { featureSurfaces: [createSettingsUiSurfaceFeature()] })
    const overlays = (frame.view.ui as { overlays: Array<{ surface: { root: NativeUiSurfaceNodeProjection } }> }).overlays
    const root = overlays[0].surface.root
    expect(findNode(root, 'settings-panel')?.bounds.height).toBe(720)
    expect(findNode(root, 'settings-scroll')?.clipChildren).toBe(true)
    const control = findNode(root, 'settings-field-test-value0-slider-control')?.control
    expect(control).toEqual(expect.objectContaining({ options: [], scale: { value: 5000, min: 0, max: 10000, step: 1 } }))
  })

  it('maps update, reset, and close actions without arbitrary event dispatch', () => {
    const entries = [createSettingsUiSurfaceFeature()]
    expect(resolveUiFeatureIntent(entries, 'settings-update', {
      patchJson: '{"audio":{"enabled":false}}',
      scope: '@quajs/plugin-audio',
    })).toEqual({
      event: SettingsRenderToLogicEvents.UPDATE_REQUEST,
      payload: { scope: '@quajs/plugin-audio', patch: { audio: { enabled: false } } },
    })
    const slide = (over: Record<string, unknown> = {}) => resolveUiFeatureIntent(entries, 'settings-update', {
      patchJson: '{"audio":{"enabled":true,"volume":0.5}}',
      pathJson: '["audio","volume"]',
      scope: '@quajs/plugin-audio',
      value: 0.75,
      ...over,
    })
    expect(slide()?.payload).toEqual({ scope: '@quajs/plugin-audio', patch: { audio: { enabled: true, volume: 0.75 } } })
    for (const over of [{ value: '1' }, { pathJson: '["__proto__","polluted"]' }, { pathJson: '["audio","other"]' }, { pathJson: '[]' }])
      expect(() => slide(over)).toThrow('requires a number and the path')
    expect(resolveUiFeatureIntent(entries, 'settings-reset-scope', {
      scope: '@quajs/plugin-audio',
    })).toEqual({
      event: SettingsRenderToLogicEvents.RESET_SCOPE_REQUEST,
      payload: { scope: '@quajs/plugin-audio' },
    })
    expect(resolveUiFeatureIntent(entries, 'settings-close', { targetId: 'settings' })).toEqual({
      event: RenderToLogicEvents.UI_REQUEST_CLOSE,
      payload: { elementId: 'settings' },
    })
    expect(resolveUiFeatureIntent(entries, 'settings/apply-hook', {})).toBeUndefined()
    expect(() => resolveUiFeatureIntent(entries, 'settings-update', {
      patchJson: '{"__proto__":{"polluted":true}}',
      scope: 'unsafe',
    })).toThrow('must contain a safe object patch')
  })
})

function findNode(
  root: NativeUiSurfaceNodeProjection,
  id: string,
): NativeUiSurfaceNodeProjection | undefined {
  if (root.id === id) {
    return root
  }
  for (const child of root.children || []) {
    const found = findNode(child, id)
    if (found) {
      return found
    }
  }
  return undefined
}
