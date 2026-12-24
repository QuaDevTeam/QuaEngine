import type { BundleManifest } from '@quajs/assets'
import { base64UrlEncode, createRuntimePackageSignatureBytes } from '@quajs/assets'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNativeResidentRuntimeAdapters, resolveNativeResidentHost } from '../src'

const globals = globalThis as {
  __quaNativeEvaluateBytecode?: unknown
  __quaDirectSharedModules?: unknown
  __quaNativeHostService?: unknown
}

afterEach(() => {
  delete globals.__quaNativeEvaluateBytecode
  delete globals.__quaDirectSharedModules
  delete globals.__quaNativeHostService
})

function installService(replies: Record<string, (request: any, bytes?: Uint8Array) => unknown> = {}) {
  const requests: Array<Record<string, unknown>> = []
  globals.__quaNativeHostService = (text: string, bytes?: Uint8Array) => {
    const request = JSON.parse(text)
    requests.push(bytes ? { ...request, bytes: Array.from(bytes) } : request)
    const reply = replies[request.op]?.(request, bytes) ?? true
    return reply instanceof ArrayBuffer ? reply : JSON.stringify(reply)
  }
  return requests
}

describe('resident Native host', () => {
  it('is unavailable outside a packaged Hermes app', () => {
    expect(resolveNativeResidentHost({ trustedKeys: {} })).toBeUndefined()
  })

  it('registers the trusted keys before anything else', () => {
    const requests = installService({
      hashBytes: () => 'digest',
      readInstalledPackage: () => new Uint8Array([7, 8]).buffer,
      listInstalledPackages: () => ['event.qpk'],
    })
    const host = resolveNativeResidentHost({ trustedKeys: { studio: 'pem' } })!
    expect(host.hashBytes(new Uint8Array([1, 2]))).toBe('digest')
    expect(host.listInstalledPackages()).toEqual(['event.qpk'])
    expect(host.readInstalledPackage('event.qpk')).toEqual(new Uint8Array([7, 8]))
    expect(requests).toEqual([
      { op: 'setTrustedKeys', keys: { studio: 'pem' } },
      { op: 'hashBytes', bytes: [1, 2] },
      { op: 'listInstalledPackages' },
      { op: 'readInstalledPackage', name: 'event.qpk' },
    ])
  })

  it('stages every asset before mounting and discards them when one is refused', () => {
    const requests = installService({
      stageRuntimeAsset: ({ path }) => {
        if (path.includes('..'))
          throw new Error('traversal')
      },
    })
    const host = resolveNativeResidentHost({ trustedKeys: {} })!
    const bundle = { name: 'event@1', runtimePackageId: 'dlc.event' }
    host.mountRuntimeBundle({ bundle, textureFormat: 'bc7', assets: [{ path: 'assets/images/a.png', data: new Uint8Array([1]) }] })
    expect(requests.slice(1)).toEqual([
      { op: 'stageRuntimeAsset', path: 'assets/images/a.png', bytes: [1] },
      { op: 'mountRuntimeBundle', bundle, textureFormat: 'bc7' },
    ])
    expect(() => host.mountRuntimeBundle({ bundle, assets: [{ path: '../a.png', data: new Uint8Array() }] })).toThrow('traversal')
    expect(requests.at(-1)).toEqual({ op: 'discardStagedAssets' })
  })
})

describe('resident runtime adapters', () => {
  const manifest = {
    name: 'event',
    version: 1,
    runtimePackage: {
      id: 'dlc.event',
      version: '1.0.0',
      signature: { algorithm: 'ecdsa-p384-sha384', keyId: 'studio', value: base64UrlEncode(new Uint8Array([4, 5])) },
    },
  } as unknown as BundleManifest

  function createAdapters(valid: boolean) {
    globals.__quaNativeEvaluateBytecode = vi.fn(() => ({ answer: 42 }))
    const requests = installService({ verifySignature: () => valid })
    const host = resolveNativeResidentHost({ trustedKeys: {} })!
    const adapters = createNativeResidentRuntimeAdapters({ host, sharedModules: { '@quajs/engine': {} } })
    const verify = () => adapters.trustPolicy.verifyPackage!({ package: manifest.runtimePackage, bundle: { manifest } } as never)
    return { adapters, requests, verify }
  }

  it('trusts only packages the host verifies, and runs them in the app', async () => {
    const { adapters, requests, verify } = createAdapters(true)
    expect(adapters.trustPolicy.requireSignature).toBe(true)
    expect(adapters.trustPolicy.allowUnsignedInDevelopment).toBeFalsy()
    await expect(verify()).resolves.toMatchObject({ trusted: true, executionMode: 'direct', keyId: 'studio' })
    expect(requests.at(-1)).toEqual({
      op: 'verifySignature',
      algorithm: 'ecdsa-p384-sha384',
      keyId: 'studio',
      signature: [4, 5],
      bytes: Array.from(createRuntimePackageSignatureBytes(manifest)),
    })
    await expect(createAdapters(false).verify()).resolves.toBe(false)
  })
})
