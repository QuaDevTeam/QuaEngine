import type {
  NativeUiSurfaceNodeProjection,
} from '@quajs/quaui/compiler'

export interface SurfaceProjectionCounts {
  intents: number
  nodes: number
  styleFields: number
  textNodes: number
}

export function countSurfaceProjection(
  node: NativeUiSurfaceNodeProjection | undefined,
): SurfaceProjectionCounts {
  if (!node) {
    return {
      intents: 0,
      nodes: 0,
      styleFields: 0,
      textNodes: 0,
    }
  }

  const children = node.children ?? []
  const childCounts = children.map(countSurfaceProjection)
  return {
    intents: (node.intent ? 1 : 0) + sumMetric(childCounts, 'intents'),
    nodes: 1 + sumMetric(childCounts, 'nodes'),
    styleFields: Object.keys(node.style ?? {}).length + sumMetric(childCounts, 'styleFields'),
    textNodes: (node.text ? 1 : 0) + sumMetric(childCounts, 'textNodes'),
  }
}

export function createInvalidAssetSourceFixture(): string {
  return Array.from({ length: 16 }, (_, index) =>
    `.card${index} { background-image: asset("../escape-${index}.png"); }`).join('\n')
}

export function positionAtOffset(source: string, offset: number): { character: number, line: number } {
  const safeOffset = Math.max(0, Math.min(source.length, offset))
  const before = source.slice(0, safeOffset)
  const lines = before.split(/\r?\n/)
  return {
    line: lines.length - 1,
    character: lines[lines.length - 1].length,
  }
}

function sumMetric(items: readonly SurfaceProjectionCounts[], key: keyof SurfaceProjectionCounts): number {
  return items.reduce((total, item) => total + item[key], 0)
}
