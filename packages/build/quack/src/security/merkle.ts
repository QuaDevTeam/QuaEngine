import type { AssetInfo } from '../core/types'
import { createHash } from 'node:crypto'

/** Merkle root over the asset hashes in path order. An odd node moves up unchanged. */
export function computeAssetMerkleRoot(assets: readonly Pick<AssetInfo, 'relativePath' | 'hash'>[]): string {
  let nodes = [...assets]
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
    .map(asset => asset.hash)
  while (nodes.length > 1) {
    const next: string[] = []
    for (let index = 0; index < nodes.length; index += 2) {
      const right = nodes[index + 1]
      next.push(right ? createHash('sha256').update(nodes[index]).update(right).digest('hex') : nodes[index])
    }
    nodes = next
  }
  return nodes[0] || createHash('sha256').update('').digest('hex')
}
