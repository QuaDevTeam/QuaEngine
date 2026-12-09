import type { NativeHostApiRequest } from '@quajs/native-contracts'
import { createRuntimePackageSignatureBytes, QUA_RUNTIME_SIGNATURE_ALGORITHM } from '@quajs/assets'
import { createNativeHostApiFromBridge } from '@quajs/native-contracts'
import { describe, expect, it, vi } from 'vitest'
import { createNativeRuntimeTrustPolicy, NativeHostPlugin } from '../../src'
import { createHost, createHostInfo, createTrustContext } from '../fixtures'

describe('@quajs/engine-native runtime trust policy signature verification', () => {
  it('forwards canonical P-384 signed package verification to the native host and routes trust levels', async () => {
    const host = {
      ...createHost(),
      verifySignature: vi.fn(async () => true),
    }
    const policy = createNativeRuntimeTrustPolicy(host, {
      keyPolicies: {
        'test-key': {
          trustLevel: 'trusted',
          contentPolicy: 'additive',
          sideEffectLimits: { maxActiveOverlays: 4 },
        },
        'ugc-key': {
          trustLevel: 'sandboxed',
        },
      },
    })

    const ctx = createTrustContext({
      integrity: {
        hash: 'abc123',
        algorithm: 'sha384',
      },
      signature: {
        value: 'base64:AQID',
        algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
        keyId: 'test-key',
      },
    })
    const expectedBytes = createRuntimePackageSignatureBytes({
      ...ctx.bundle.manifest,
      runtimePackage: ctx.package,
    })

    await expect(policy.verifyPackage!(ctx)).resolves.toMatchObject({
      trusted: true,
      keyId: 'test-key',
      trustLevel: 'trusted',
      executionMode: 'direct',
      contentPolicy: 'additive',
      sideEffectLimits: { maxActiveOverlays: 4 },
    })

    expect(host.verifySignature).toHaveBeenCalledWith({
      bytes: expectedBytes,
      signature: new Uint8Array([1, 2, 3]),
      keyId: 'test-key',
      algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
    })

    await expect(policy.verifyPackage!(createTrustContext({
      signature: { value: 'base64:AQID', algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM },
    }))).rejects.toThrow(/identify its signing key/)

    await expect(policy.verifyPackage!(createTrustContext({
      signature: {
        value: 'base64:AQID',
        algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
        keyId: 'ugc-key',
      },
    }))).resolves.toMatchObject({
      trusted: true,
      keyId: 'ugc-key',
      trustLevel: 'sandboxed',
      executionMode: 'sandboxed',
    })

    await expect(policy.verifyPackage!(createTrustContext({
      signature: {
        value: 'base64:AQID',
        algorithm: 'ecdsa-p256-sha256',
        keyId: 'test-key',
      },
    }))).rejects.toThrow(/ecdsa-p384-sha384/)
  })

  it('uses the host bridge dispatcher for host info and package signature verification', async () => {
    const requests: NativeHostApiRequest[] = []
    const hostInfo = createHostInfo('0.3.0')
    const host = createNativeHostApiFromBridge(async (request) => {
      requests.push(request)
      switch (request.method) {
        case 'getHostInfo':
          return { ok: true, payload: { type: 'hostInfo', value: hostInfo } }
        case 'verifySignature':
          return { ok: true, payload: { type: 'signatureValid', value: true } }
        default:
          return {
            ok: false,
            error: {
              code: 'unsupportedOperation',
              message: `Unexpected bridge request "${request.method}".`,
            },
          }
      }
    })
    const plugin = new NativeHostPlugin({ host })
    const policy = createNativeRuntimeTrustPolicy(host)
    const ctx = createTrustContext({
      integrity: {
        hash: 'abc123',
        algorithm: 'sha384',
      },
      signature: {
        value: 'base64:AQID',
        algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
        keyId: 'bridge-key',
      },
    })
    const expectedBytes = Array.from(createRuntimePackageSignatureBytes({
      ...ctx.bundle.manifest,
      runtimePackage: ctx.package,
    }))

    await plugin.init({} as any)
    await expect(policy.verifyPackage!(ctx)).resolves.toMatchObject({
      trusted: true,
      keyId: 'bridge-key',
      executionMode: 'direct',
    })

    expect(plugin.getHostInfo()).toBe(hostInfo)
    expect(requests).toEqual([
      { method: 'getHostInfo' },
      {
        method: 'verifySignature',
        params: {
          bytes: expectedBytes,
          signature: [1, 2, 3],
          keyId: 'bridge-key',
          algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
        },
      },
    ])
  })
})
