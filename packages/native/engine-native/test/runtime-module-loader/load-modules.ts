import { describe, expect, it } from 'vitest'
import {
  createHost,
  createModuleLoadContext,
  createNativeRuntimeAdapters,
  createNativeRuntimeModuleLoader,
} from './helpers'

describe('@quajs/engine-native runtime module loader module loading', () => {
  it('creates a restricted native runtime module loader backed by package script assets', async () => {
    const { calls, ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
      'scenes/opening.js': 'export const Scene = {}',
      'plugins/settings.js': 'export class Plugin {}',
      'migrations/save.js': 'export default function migrate() {}',
      'ui/hud.js': 'export default { id: "hud", render() {} }',
    })
    const evaluated: unknown[] = []
    const loader = createNativeRuntimeModuleLoader({
      limits: {
        maxModuleBytes: 1024,
      },
      evaluator(input) {
        evaluated.push(input)
        return { default: input.code, marker: input.kind }
      },
    })

    await expect(loader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).resolves.toEqual({
      default: 'export default function opening() {}',
      marker: 'script',
    })
    await expect(loader.loadSceneModule?.({
      id: 'opening-scene',
      assetName: 'scenes/opening.js',
    }, ctx)).resolves.toEqual(expect.objectContaining({ marker: 'scene' }))
    await expect(loader.loadEnginePluginModule?.({
      id: 'settings',
      kind: 'engine',
      assetName: 'plugins/settings.js',
    }, ctx)).resolves.toEqual(expect.objectContaining({ marker: 'engine-plugin' }))
    await expect(loader.loadStoreMigrationModule?.({
      id: 'save-v2',
      assetName: 'migrations/save.js',
    }, ctx)).resolves.toEqual(expect.objectContaining({ marker: 'store-migration' }))
    await expect(loader.loadUiSurfaceModule?.({
      id: 'hud',
      assetName: 'ui/hud.js',
    }, ctx)).resolves.toEqual(expect.objectContaining({ marker: 'ui-surface' }))

    expect(calls).toEqual(expect.arrayContaining([
      {
        type: 'scripts',
        name: 'scripts/opening.js',
        options: {
          bundleName: 'runtime.chapter.native-ui',
          targetPackageId: 'runtime.chapter.native-ui',
          locale: 'ja-JP',
        },
      },
    ]))
    expect(evaluated).toEqual(expect.arrayContaining([
      expect.objectContaining({
        assetName: 'scripts/opening.js',
        bundleName: 'runtime.chapter.native-ui',
        code: 'export default function opening() {}',
        kind: 'script',
        packageId: 'runtime.chapter.native-ui',
        request: {
          module: {
            assetName: 'scripts/opening.js',
            bundleName: 'runtime.chapter.native-ui',
            bytes: Array.from(new TextEncoder().encode('export default function opening() {}')),
            code: 'export default function opening() {}',
            kind: 'script',
            packageId: 'runtime.chapter.native-ui',
          },
          limits: expect.objectContaining({
            maxModuleBytes: 1024,
          }),
        },
      }),
    ]))
    expect(evaluated).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'engine-plugin',
        request: expect.objectContaining({
          module: expect.objectContaining({
            assetName: 'plugins/settings.js',
            kind: 'enginePlugin',
          }),
        }),
      }),
      expect.objectContaining({
        kind: 'store-migration',
        request: expect.objectContaining({
          module: expect.objectContaining({
            assetName: 'migrations/save.js',
            kind: 'storeMigration',
          }),
        }),
      }),
    ]))
  })

  it('routes direct vs sandboxed execution modes to dedicated evaluators', async () => {
    const { ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
    })
    const calls: string[] = []
    const loader = createNativeRuntimeModuleLoader({
      evaluator: () => ({ mode: 'fallback' }),
      directEvaluator: () => {
        calls.push('direct')
        return { mode: 'direct' }
      },
      sandboxEvaluator: () => {
        calls.push('sandboxed')
        return { mode: 'sandboxed' }
      },
    })

    await expect(loader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, { ...ctx, executionMode: 'direct' })).resolves.toEqual({ mode: 'direct' })

    await expect(loader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, { ...ctx, executionMode: 'sandboxed' })).resolves.toEqual({ mode: 'sandboxed' })

    expect(calls).toEqual(['direct', 'sandboxed'])
  })

  it('refuses sandboxed packages when only trusted evaluators are supplied', async () => {
    const { calls, ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
    })
    const evaluated: string[] = []
    const record = {
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }
    const loader = createNativeRuntimeModuleLoader({
      evaluator: () => evaluated.push('host'),
      directEvaluator: () => evaluated.push('direct'),
    })
    const adapters = createNativeRuntimeAdapters(createHost(), {
      moduleEvaluator: () => evaluated.push('adapter-host'),
      directModuleEvaluator: () => evaluated.push('adapter-direct'),
    })

    for (const candidate of [loader, adapters.runtimeModuleLoader!]) {
      await expect(candidate.loadScriptModule?.(record, { ...ctx, executionMode: 'sandboxed' }))
        .rejects
        .toThrow('Sandboxed runtime package runtime.chapter.native-ui requires an explicit sandboxEvaluator.')
    }
    expect(evaluated).toEqual([])
    expect(calls).toEqual([])
  })

  it('uses the sandbox evaluator passed to createNativeRuntimeAdapters for sandboxed packages only', async () => {
    const { ctx } = createModuleLoadContext()
    const adapters = createNativeRuntimeAdapters(createHost(), {
      moduleEvaluator: () => ({ mode: 'host' }),
      sandboxModuleEvaluator: () => ({ mode: 'sandbox' }),
    })
    const record = {
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }

    await expect(adapters.runtimeModuleLoader?.loadScriptModule?.(record, { ...ctx, executionMode: 'sandboxed' }))
      .resolves
      .toEqual({ mode: 'sandbox' })
    await expect(adapters.runtimeModuleLoader?.loadScriptModule?.(record, { ...ctx, executionMode: 'direct' }))
      .resolves
      .toEqual({ mode: 'host' })
  })

  it('wires a native module evaluator into createNativeRuntimeAdapters', async () => {
    const { ctx } = createModuleLoadContext()
    const adapters = createNativeRuntimeAdapters(createHost(), {
      moduleEvaluator: input => ({ default: input.assetName }),
    })

    await expect(adapters.runtimeModuleLoader?.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).resolves.toEqual({ default: 'scripts/opening.js' })
  })

  it('selects matching hermes-hbc-100 bytecode variants on Static Hermes AOT hosts and rejects plain-text-only modules fail-closed', async () => {
    const hbcBytes = new Uint8Array([0xC6, 0x1F, 0xBC, 0x03, 0x64, 0x00, 0x00, 0x00])
    const { calls, ctx } = createModuleLoadContext({
      'scripts/opening.js': 'export default function opening() {}',
      'scripts/opening.hbc': hbcBytes as any,
    })
    const baseHostInfo = await createHost().getHostInfo()
    const hermesHostInfo = {
      ...baseHostInfo,
      runtime: {
        ...baseHostInfo.runtime,
        jscVersion: 'hermes-static-d660d29e;hermes-aot-c-api-1;hbc-100',
        executionMode: 'aot' as const,
      },
    }
    const loader = createNativeRuntimeModuleLoader({
      getHostInfo: () => hermesHostInfo,
      evaluator: input => ({
        assetName: input.assetName,
        code: input.code,
        byteLen: input.bytes.byteLength,
      }),
    })

    await expect(loader.loadScriptModule?.({
      id: 'opening',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
      variants: {
        'hermes-hbc-100': {
          assetName: 'scripts/opening.hbc',
        },
      },
    } as any, ctx)).resolves.toEqual({
      assetName: 'scripts/opening.hbc',
      code: '',
      byteLen: hbcBytes.byteLength,
    })
    expect(calls.at(-1)?.name).toBe('scripts/opening.hbc')

    await expect(loader.loadScriptModule?.({
      id: 'plain-only',
      packageId: 'runtime.chapter.native-ui',
      bundleName: 'runtime.chapter.native-ui',
      assetName: 'scripts/opening.js',
    }, ctx)).rejects.toThrow('has no precompiled "hermes-hbc-100" bytecode variant required by Static Hermes AOT runtime')
  })
})
