import type { AssetLoadingProjection } from '@quajs/plugin-asset-loading/contracts'
import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { createUiFeatureSurfaceOverlays, createViewLayoutProjection, resolveUiFeatureIntent } from '@quajs/render-core'
import { describe, expect, it } from 'vitest'
import { GAME_TITLE, LOADING_BACKGROUND } from '../src/game/config'
import { createDemoLoadingSurface, DEMO_LOADING_SURFACE } from '../src/game/ui/features'

const features = [DEMO_LOADING_SURFACE]

function render(update: Partial<AssetLoadingProjection>, orientation: 'portrait' | 'landscape' = 'landscape') {
  const state: AssetLoadingProjection = {
    title: GAME_TITLE,
    visible: true,
    state: 'loading',
    phase: 'downloading',
    progress: null,
    loaded: 0,
    total: 0,
    attempt: 1,
    ...update,
  }
  const layout = createViewLayoutProjection(orientation)
  const [scene] = createUiFeatureSurfaceOverlays({ layout, plugins: { 'asset-loading': state } }, features)
  const root = scene?.surface.root as Node | undefined
  const nodes = root?.children?.flatMap(node => [node, ...(node.children ?? [])]).filter(node => node.visible) ?? []
  const find = (id: string) => nodes.find(node => node.id === id)
  return { layout, scene, root, nodes, find }
}

describe('demo loading scene', () => {
  it.each(['landscape', 'portrait'] as const)('keeps the %s scene readable before assets mount', (orientation) => {
    const { layout, scene, root, nodes, find } = render({ loaded: 12_345_678 }, orientation)
    expect(scene.scene).toMatchObject({ presentation: 'scene', defaultChrome: false, hideDialogue: true })
    expect(root?.bounds).toEqual({ x: 0, y: 0, width: layout.width, height: layout.height })
    expect(new Set(nodes.map(node => node.id)).size).toBe(nodes.length)
    expect(nodes.every(node => ['Text', 'Box', 'Panel', 'Progress'].includes(node.kind))).toBe(true)
    expect(JSON.stringify(root)).not.toContain('assetName')
    const margin = (layout.width - layout.minAspectRatio * layout.height) / 2
    for (const node of nodes.filter(node => node.kind === 'Text' || node.kind === 'Progress')) {
      const { x, y, width, height } = node.bounds
      expect(x).toBeGreaterThanOrEqual(margin)
      expect(x + width).toBeLessThanOrEqual(layout.width - margin)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y + height).toBeLessThanOrEqual(layout.height)
    }
    expect(find('asset-loading-title')?.accessibility?.label).toBe(GAME_TITLE)
    expect(find('asset-loading-status')).toMatchObject({ role: 'status', text: '正在下载资源' })
    expect(find('asset-loading-detail')?.text).toBe('12.3 MB')
    expect(find('asset-loading-progress')?.control).toEqual({ kind: 'progress', max: 1, value: undefined })
  })

  it('adds only the mounted startup illustration and keeps it on retry', () => {
    let mounted = false
    const surface = createDemoLoadingSurface(() => mounted)
    const view = { plugins: { 'asset-loading': { visible: true, title: GAME_TITLE, state: 'error', progress: null } } }
    const cover = () => (createUiFeatureSurfaceOverlays(view, [surface])[0].surface.root as Node)
      .children
      ?.filter(node => node.image)
      .map(node => node.image?.assetName)
    expect(cover()).toEqual([])
    mounted = true
    expect(cover()).toEqual([LOADING_BACKGROUND])
  })

  it('distinguishes bytes, unknown length and actual task progress, including zero', () => {
    expect(render({ phase: 'checking-cache' }).find('asset-loading-detail')).toBeUndefined()
    expect(render({ loaded: 123_456 }).find('asset-loading-detail')?.text).toBe('123 KB')
    for (const progress of [0, 0.48, 1]) {
      const { find } = render({ progress })
      expect(find('asset-loading-progress')?.control).toMatchObject({ kind: 'progress', max: 1, value: progress })
      expect(find('asset-loading-detail')?.text).toBe(`${progress * 100}%`)
    }
    expect(render({ state: 'ready', visible: false }).scene).toBeUndefined()
  })

  it('replaces stale progress with one retry action and keeps diagnostics private', () => {
    const { root, nodes, find } = render({ state: 'error', progress: 0.8, error: '/private/qpk' })
    expect(JSON.stringify(root)).not.toContain('/private/qpk')
    expect(find('asset-loading-status')?.role).toBe('alert')
    expect(find('asset-loading-progress')).toBeUndefined()
    expect(find('asset-loading-detail')).toBeUndefined()
    const actions = nodes.filter(node => node.intent)
    expect(actions).toHaveLength(1)
    expect(resolveUiFeatureIntent(features, actions[0].intent!.action!, {})).toEqual({ event: 'asset-loading/retry', payload: {} })
    expect(render({ attempt: 2, phase: 'preparing' }).find('asset-loading-retry')).toBeUndefined()
  })
})
