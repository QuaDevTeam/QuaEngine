import { describe, expect, it } from 'vitest'
import {
  createNativeHostApiFromBridge,
  createNativeJsEvaluationRequest,
  createNativeRendererIntent,
} from '../../src'
import { createHostInfo } from './helpers'

describe('native host bridge adapter contracts', () => {
  it('adapts host bridge dispatchers to the QuaNativeHostApi shape', async () => {
    const requests: unknown[] = []
    const namespaceRecord = {
      id: 'js:module:1',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
      kind: 'script',
      moduleBytes: 3,
      codeBytes: 36,
      revision: 1,
    } as const
    const namespaceSummary = {
      namespaceCount: 1,
      packageCount: 1,
      moduleBytes: 3,
      codeBytes: 36,
      totalBytes: 39,
    } as const
    const rendererIntents = [
      createNativeRendererIntent({ type: 'choice/select', payload: { choiceId: 'stay' } }),
    ]
    const host = createNativeHostApiFromBridge(async (request) => {
      requests.push(request)
      switch (request.method) {
        case 'getHostInfo':
          return {
            ok: true,
            payload: {
              type: 'hostInfo',
              value: createHostInfo(),
            },
          }
        case 'readAssetBytes':
          return { ok: true, payload: { type: 'assetBytes', value: [1, 2, 3] } }
        case 'readStorage':
          return { ok: true, payload: { type: 'storageBytes', value: [4, 5, 6] } }
        case 'writeStorage':
        case 'deleteStorage':
        case 'emitRendererIntent':
          return { ok: true }
        case 'drainRendererIntents':
          return { ok: true, payload: { type: 'rendererIntents', value: rendererIntents } }
        case 'listStorageKeys':
          return { ok: true, payload: { type: 'storageKeys', value: ['profile/save-1'] } }
        case 'hashBytes':
          return { ok: true, payload: { type: 'hash', value: 'sha256:test' } }
        case 'verifySignature':
          return { ok: true, payload: { type: 'signatureValid', value: true } }
        case 'evaluateJsModule':
          return {
            ok: true,
            payload: {
              type: 'jsEvaluation',
              value: {
                ok: true,
                moduleNamespaceId: `${request.params.module.packageId}:${request.params.module.assetName}`,
              },
            },
          }
        case 'callJsModuleExport':
          return {
            ok: true,
            payload: {
              type: 'jsExportCall',
              value: {
                ok: true,
                valueJson: JSON.stringify({
                  namespace: request.params.moduleNamespaceId,
                  exportName: request.params.exportName,
                  args: JSON.parse(request.params.argsJson || '[]'),
                }),
              },
            },
          }
        case 'callJsGameStepFactory':
          return {
            ok: true,
            payload: {
              type: 'jsGameStepFactoryCall',
              value: {
                ok: true,
                steps: [{
                  uuid: 'intro.1',
                  runHandleId: `${request.params.moduleNamespaceId}:run:1`,
                  metadataJson: JSON.stringify({
                    exportName: request.params.exportName,
                    scope: JSON.parse(request.params.scopeJson || '{}'),
                  }),
                }],
              },
            },
          }
        case 'callJsGameStepRun':
          return {
            ok: true,
            payload: {
              type: 'jsGameStepRun',
              value: {
                ok: true,
                commands: [{
                  target: 'engine',
                  method: 'clearChoices',
                  argsJson: '[]',
                }],
              },
            },
          }
        case 'resumeJsGameStepRun':
          return {
            ok: true,
            payload: {
              type: 'jsGameStepRun',
              value: {
                ok: true,
                commands: [{
                  target: 'engine',
                  method: 'clearChoices',
                  argsJson: '[]',
                }],
              },
            },
          }
        case 'releaseJsModuleNamespace':
          return {
            ok: true,
            payload: {
              type: 'jsNamespace',
              value: request.params.moduleNamespaceId === 'missing'
                ? null
                : {
                    ...namespaceRecord,
                    id: request.params.moduleNamespaceId,
                  },
            },
          }
        case 'releaseJsPackageNamespaces':
          return {
            ok: true,
            payload: {
              type: 'jsNamespaces',
              value: [namespaceRecord],
            },
          }
        case 'getJsNamespaceSummary':
          return {
            ok: true,
            payload: {
              type: 'jsNamespaceSummary',
              value: namespaceSummary,
            },
          }
        case 'getJsPackageNamespaceSummary':
          return {
            ok: true,
            payload: {
              type: 'jsNamespaceSummary',
              value: request.params.packageId === namespaceRecord.packageId
                ? namespaceSummary
                : {
                    namespaceCount: 0,
                    packageCount: 0,
                    moduleBytes: 0,
                    codeBytes: 0,
                    totalBytes: 0,
                  },
            },
          }
        case 'listMountedBundles':
          return { ok: true, payload: { type: 'mountedBundles', value: [{ name: 'base' }] } }
      }
    })

    await expect(host.getHostInfo()).resolves.toEqual(createHostInfo())
    await expect(host.readAssetBytes({ url: 'images/bg.png' })).resolves.toEqual(new Uint8Array([1, 2, 3]))
    await expect(host.readStorage('profile/save-1')).resolves.toEqual(new Uint8Array([4, 5, 6]))
    await expect(host.writeStorage('profile/save-1', new Uint8Array([7, 8]))).resolves.toBeUndefined()
    await expect(host.deleteStorage('profile/save-1')).resolves.toBeUndefined()
    await expect(host.listStorageKeys?.('profile/')).resolves.toEqual(['profile/save-1'])
    await expect(host.hashBytes(new Uint8Array([1]), 'sha256')).resolves.toBe('sha256:test')
    await expect(host.verifySignature?.({
      bytes: new Uint8Array([1]),
      signature: new Uint8Array([2]),
      algorithm: 'ecdsa-p384-sha384',
    })).resolves.toBe(true)
    await expect(host.evaluateJsModule?.(createNativeJsEvaluationRequest({
      assetName: 'scripts/opening.js',
      bundleName: 'runtime.chapter.native-ui',
      bytes: new Uint8Array([1, 2, 3]),
      code: 'export default function opening() {}',
      kind: 'script',
      packageId: 'runtime.chapter.native-ui',
    }))).resolves.toEqual({
      ok: true,
      moduleNamespaceId: 'runtime.chapter.native-ui:scripts/opening.js',
    })
    await expect(host.callJsModuleExport?.({
      moduleNamespaceId: 'js:module:1',
      exportName: 'default',
      argsJson: '[{"scene":"opening"}]',
    })).resolves.toEqual({
      ok: true,
      valueJson: '{"namespace":"js:module:1","exportName":"default","args":[{"scene":"opening"}]}',
    })
    await expect(host.callJsGameStepFactory?.({
      moduleNamespaceId: 'js:module:1',
      exportName: 'default',
      scopeJson: '{"title":"Opening"}',
    })).resolves.toEqual({
      ok: true,
      steps: [{
        uuid: 'intro.1',
        runHandleId: 'js:module:1:run:1',
        metadataJson: '{"exportName":"default","scope":{"title":"Opening"}}',
      }],
    })
    await expect(host.callJsGameStepRun?.({
      runHandleId: 'js:module:1:run:1',
      ctxJson: '{"stepId":"intro.1"}',
    })).resolves.toEqual({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'clearChoices',
        argsJson: '[]',
      }],
    })
    await expect(host.resumeJsGameStepRun?.({
      resumeHandleId: 'js:resume:1',
      payloadJson: '{"choiceId":"go"}',
    })).resolves.toEqual({
      ok: true,
      commands: [{
        target: 'engine',
        method: 'clearChoices',
        argsJson: '[]',
      }],
    })
    await expect(host.releaseJsModuleNamespace?.('js:module:1')).resolves.toEqual(namespaceRecord)
    await expect(host.releaseJsModuleNamespace?.('missing')).resolves.toBeUndefined()
    await expect(host.releaseJsPackageNamespaces?.('runtime.chapter.native-ui')).resolves.toEqual([namespaceRecord])
    await expect(host.getJsNamespaceSummary?.()).resolves.toEqual(namespaceSummary)
    await expect(host.getJsPackageNamespaceSummary?.('runtime.chapter.native-ui')).resolves.toEqual(namespaceSummary)
    await expect(host.getJsPackageNamespaceSummary?.('runtime.other')).resolves.toEqual({
      namespaceCount: 0,
      packageCount: 0,
      moduleBytes: 0,
      codeBytes: 0,
      totalBytes: 0,
    })
    await expect(host.listMountedBundles?.()).resolves.toEqual([{ name: 'base' }])
    await expect(host.drainRendererIntents?.()).resolves.toEqual(rendererIntents)
    host.emitRendererIntent?.(createNativeRendererIntent({ type: 'ui/intent', payload: { action: 'close' } }))

    expect(requests).toEqual(expect.arrayContaining([
      { method: 'readAssetBytes', params: { url: 'images/bg.png' } },
      { method: 'writeStorage', params: { key: 'profile/save-1', value: [7, 8] } },
      expect.objectContaining({ method: 'evaluateJsModule' }),
      {
        method: 'callJsModuleExport',
        params: {
          moduleNamespaceId: 'js:module:1',
          exportName: 'default',
          argsJson: '[{"scene":"opening"}]',
        },
      },
      {
        method: 'callJsGameStepFactory',
        params: {
          moduleNamespaceId: 'js:module:1',
          exportName: 'default',
          scopeJson: '{"title":"Opening"}',
        },
      },
      {
        method: 'callJsGameStepRun',
        params: {
          runHandleId: 'js:module:1:run:1',
          ctxJson: '{"stepId":"intro.1"}',
        },
      },
      {
        method: 'resumeJsGameStepRun',
        params: {
          resumeHandleId: 'js:resume:1',
          payloadJson: '{"choiceId":"go"}',
        },
      },
      { method: 'releaseJsModuleNamespace', params: { moduleNamespaceId: 'js:module:1' } },
      { method: 'releaseJsPackageNamespaces', params: { packageId: 'runtime.chapter.native-ui' } },
      { method: 'getJsNamespaceSummary' },
      { method: 'getJsPackageNamespaceSummary', params: { packageId: 'runtime.chapter.native-ui' } },
      { method: 'drainRendererIntents' },
      { method: 'emitRendererIntent', params: { type: 'ui/intent', payloadJson: '{"action":"close"}' } },
    ]))
  })

  it('turns host bridge error responses into thrown errors', async () => {
    const host = createNativeHostApiFromBridge(async () => ({
      ok: false,
      error: {
        code: 'assetNotFound',
        message: 'Native asset "missing.png" was not found.',
        assetUrl: 'missing.png',
      },
    }))

    await expect(host.readAssetBytes({ url: 'missing.png' }))
      .rejects
      .toThrow('Native asset "missing.png" was not found.')
  })
})
