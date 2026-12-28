import type { AssetLoadingProjection } from '@quajs/plugin-asset-loading/contracts'
import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import type { UiFeatureSurfaceContext } from '@quajs/render-core'
import { LOADING_BACKGROUND } from '../config'

export const TITLE_REVEAL_MS = 840
export const PROGRESS_EXIT_MS = 210

export const LOADING_LABELS = {
  'preparing': '正在准备资源',
  'loading-local': '正在加载本地资源',
  'checking-cache': '正在检查本地资源',
  'downloading': '正在下载资源',
  'verifying': '正在校验资源',
  'caching': '正在保存资源',
  'ready': '准备就绪',
  'error': '资源加载失败',
  'retry': '重试',
}

const ink = '#29453f'
const sea = '#386f65'
const sans = ['Noto Sans', 'PingFang SC', 'Microsoft YaHei', 'Arial', 'Noto Serif']
const serif = ['Noto Serif', 'Songti SC', 'SimSun', 'Noto Sans']
const retryWidth = 244

function retryButton(x: number, centerY: number): Node {
  const bounds = { x, y: centerY - 64, width: retryWidth, height: 128 }
  const style = {
    color: '#fffdf7',
    backgroundColor: sea,
    fontFamily: sans,
    fontSize: 38,
    lineHeight: 56,
    textAlign: 'center',
    letterSpacing: 5,
    borderRadius: 8,
    borderWidth: 4,
    borderColor: sea,
  } as const
  return {
    id: 'asset-loading-retry',
    kind: 'Button',
    visible: true,
    bounds,
    text: LOADING_LABELS.retry,
    style,
    stateStyles: {
      'hover': { bounds, style: { ...style, backgroundColor: '#e3ebe2', color: ink } },
      'focus-visible': { bounds, style: { ...style, backgroundColor: ink, borderColor: '#bc8748' } },
      'active': { bounds, style: { ...style, backgroundColor: '#193f39' } },
    },
    intent: { event: 'ui/intent', action: 'asset-loading-retry' },
  }
}

function downloadedSize(bytes: number): string {
  if (bytes < 1000)
    return `${bytes} B`
  if (bytes < 1_000_000)
    return `${Math.floor(bytes / 1000)} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** The engine reports whole-task progress. A chunked download has bytes but no percentage. */
function progressNodes(state: Readonly<AssetLoadingProjection>, x: number, y: number, width: number): Node[] {
  const failed = state.state === 'error'
  const label = failed ? LOADING_LABELS.error : LOADING_LABELS[state.phase]
  const status: Node = {
    id: 'asset-loading-status',
    kind: 'Text',
    visible: true,
    role: failed ? 'alert' : 'status',
    text: label,
    bounds: { x: failed ? x : x + 80, y, width: 300, height: 56 },
    style: { fontFamily: sans, color: ink, fontSize: 34, lineHeight: 56, letterSpacing: 2 },
  }
  if (failed)
    return [status, retryButton(x + width - retryWidth, y + 28)]

  const value = state.progress === null ? undefined : Math.min(1, Math.max(0, state.progress))
  const detail = value !== undefined
    ? `${Math.round(value * 100)}%`
    : state.phase === 'downloading' && state.loaded > 0 ? downloadedSize(state.loaded) : ''
  return [
    ...[12, 26, 46, 24, 36, 18, 10].map((height, i): Node => ({
      id: `loading-signal-${i}`,
      kind: 'Box',
      visible: true,
      bounds: { x: x + 9 * i, y: y + 28 - height / 2, width: 5, height },
      style: { backgroundColor: sea, borderRadius: 3 },
    })),
    status,
    {
      id: 'asset-loading-detail',
      kind: 'Text',
      visible: Boolean(detail),
      text: detail,
      bounds: { x: x + width - 176, y, width: 176, height: 56 },
      style: { fontFamily: sans, color: sea, fontSize: 32, lineHeight: 56, textAlign: 'right' },
    },
    {
      id: 'asset-loading-progress',
      kind: 'Progress',
      visible: true,
      accessibility: { label },
      bounds: { x, y: y + 78, width, height: 6 },
      control: { kind: 'progress', max: 1, value },
      style: { color: sea, backgroundColor: '#bfd1c7', borderRadius: 3 },
    },
  ]
}

export function renderDemoLoading(state: Readonly<AssetLoadingProjection>, context: UiFeatureSurfaceContext, artwork: boolean): Node {
  const { logicalWidth: width, logicalHeight: height, safeArea } = context
  const portrait = width < height
  const column = Math.min(556, safeArea.width - 112)
  const x = safeArea.x + (portrait ? (safeArea.width - column) / 2 : 56)
  const y = portrait ? height * 0.14 : 196
  const split = state.title.indexOf('，') + 1
  const bounds = { x: 0, y: 0, width, height }
  const illustration: Node = {
    id: 'loading-harbor',
    kind: 'Image',
    visible: true,
    bounds,
    image: { assetType: 'images', assetName: LOADING_BACKGROUND },
    style: { objectFit: 'cover', objectPosition: { x: portrait ? 0.69 : 0.5, y: 0.5 } },
  }
  return {
    id: 'asset-loading-root',
    kind: 'Panel',
    visible: true,
    clipChildren: true,
    bounds,
    opacity: 1,
    transitions: [{ property: 'opacity', durationMs: TITLE_REVEAL_MS, easing: 'ease-in-out' }],
    style: {
      backgroundColor: '#f5f3eb',
      backgroundGradient: {
        kind: 'linear',
        angleDegrees: 180,
        stops: [{ position: 0, color: '#91b2e7' }, { position: 0.52, color: '#ffddd2' }, { position: 1, color: '#8aadd3' }],
      },
    },
    children: [
      ...(artwork ? [illustration] : []),
      {
        id: 'loading-scrim',
        kind: 'Box',
        visible: true,
        bounds,
        style: {
          backgroundGradient: {
            kind: 'linear',
            angleDegrees: portrait ? 180 : 90,
            stops: [
              { position: 0, color: '#f7f3e9f5' },
              { position: 0.22, color: '#f7f3e9da' },
              { position: 0.39, color: '#f7f3e98c' },
              { position: 0.61, color: '#f7f3e900' },
            ],
          },
        },
      },
      {
        id: 'loading-opening',
        kind: 'Text',
        visible: split > 0,
        text: state.title.slice(0, split),
        bounds: { x, y, width: column, height: 64 },
        style: { fontFamily: serif, color: '#555147', fontSize: 38, lineHeight: 64, letterSpacing: 6 },
      },
      {
        id: 'asset-loading-title',
        kind: 'Text',
        visible: true,
        role: 'heading',
        text: state.title.slice(split),
        accessibility: { level: 1, label: state.title },
        bounds: { x: x - 6, y: y + 74, width: column + 80, height: 108 },
        style: { fontFamily: serif, color: '#30372f', fontSize: 72, lineHeight: 108, letterSpacing: 6 },
      },
      {
        id: 'loading-rule',
        kind: 'Box',
        visible: true,
        bounds: { x: x + 2, y: y + 230, width: 36, height: 2 },
        style: { backgroundColor: '#a27c50' },
      },
      {
        id: 'loading-transfer',
        kind: 'Panel',
        visible: true,
        bounds,
        opacity: 1,
        transitions: [{ property: 'opacity', durationMs: PROGRESS_EXIT_MS, easing: 'ease-out' }],
        children: progressNodes(state, x, y + 430, column),
      },
    ],
  }
}
