import { describe, expect, it, vi } from 'vitest'
import {
  createHost,
  getNativeJsNamespaceSummary,
  getNativeJsPackageNamespaceSummary,
  releaseNativeJsModuleNamespace,
  releaseNativeJsPackageNamespaces,
} from './helpers'

describe('@quajs/engine-native runtime module loader namespace cleanup', () => {
  it('releases host JavaScript module namespaces without treating handles as engine modules', async () => {
    const namespaceRecord = {
      id: 'js:module:1',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
      kind: 'script' as const,
      moduleBytes: 3,
      codeBytes: 36,
      revision: 1,
    }
    const summary = {
      namespaceCount: 1,
      packageCount: 1,
      moduleBytes: 3,
      codeBytes: 36,
      totalBytes: 39,
    }
    const host = {
      ...createHost(),
      releaseJsModuleNamespace: vi.fn(async () => namespaceRecord),
      releaseJsPackageNamespaces: vi.fn(async () => [namespaceRecord]),
      getJsNamespaceSummary: vi.fn(async () => summary),
      getJsPackageNamespaceSummary: vi.fn(async () => summary),
    }

    await expect(releaseNativeJsModuleNamespace(host, 'js:module:1')).resolves.toEqual(namespaceRecord)
    await expect(releaseNativeJsPackageNamespaces(host, 'runtime.chapter.native-ui')).resolves.toEqual([namespaceRecord])
    await expect(getNativeJsNamespaceSummary(host)).resolves.toEqual(summary)
    await expect(getNativeJsPackageNamespaceSummary(host, 'runtime.chapter.native-ui')).resolves.toEqual(summary)

    expect(host.releaseJsModuleNamespace).toHaveBeenCalledWith('js:module:1')
    expect(host.releaseJsPackageNamespaces).toHaveBeenCalledWith('runtime.chapter.native-ui')
    expect(host.getJsPackageNamespaceSummary).toHaveBeenCalledWith('runtime.chapter.native-ui')

    await expect(releaseNativeJsModuleNamespace(createHost(), 'js:missing')).resolves.toBeUndefined()
    await expect(releaseNativeJsPackageNamespaces(createHost(), 'runtime.chapter.native-ui')).resolves.toEqual([])
    await expect(getNativeJsNamespaceSummary(createHost())).resolves.toBeUndefined()
  })
})
