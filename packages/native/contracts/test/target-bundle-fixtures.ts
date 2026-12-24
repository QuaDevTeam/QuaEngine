import type { QuaTargetBootstrap, TargetBundleManifest } from '../src'
import {
  COCOS_TARGET_BOOTSTRAP,
  createTargetBundleNativeRendererInfo,
  createTargetBundleNativeRuntimeInfo,
  createTargetCoreSelection,
  GODOT_TARGET_BOOTSTRAP,
  NATIVE_TARGET_BOOTSTRAP,
  UNITY_TARGET_BOOTSTRAP,
  WEB_TARGET_BOOTSTRAP,
} from '../src'

export const CORE_ADAPTERS_BY_TARGET = {
  godot: GODOT_TARGET_BOOTSTRAP.coreAdapters,
  unity: UNITY_TARGET_BOOTSTRAP.coreAdapters,
  web: WEB_TARGET_BOOTSTRAP.coreAdapters,
  cocos: COCOS_TARGET_BOOTSTRAP.coreAdapters,
  native: NATIVE_TARGET_BOOTSTRAP.coreAdapters,
} satisfies Record<QuaTargetBootstrap, readonly string[]>

const PLATFORM_BY_TARGET = {
  godot: 'godot',
  unity: 'unity',
  web: 'web',
  cocos: 'cocos',
  native: 'macos',
} satisfies Record<QuaTargetBootstrap, string>

export const NATIVE_RENDERER_CAPABILITIES = [
  {
    id: 'native-wgpu.stage-layout@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['QuaViewProjection.layout'],
    qssFeatures: ['safe-area', 'logical-stage'],
    quiComponents: ['Stage'],
    fallback: 'reject-package',
  },
  {
    id: 'native-wgpu.image@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['background', 'characters', 'ui.image'],
    assetKinds: ['images', 'characters'],
    qssFeatures: ['object-fit', 'object-position', 'opacity'],
    quiComponents: ['Image'],
    fallback: 'render-empty',
  },
  {
    id: 'native-wgpu.video@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['background.video'],
    assetKinds: ['video', 'images'],
    qssFeatures: ['object-fit', 'object-position', 'opacity'],
    fallback: 'warn-once',
  },
  {
    id: 'native-wgpu.text@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['dialogue', 'ui.text'],
    assetKinds: ['fonts'],
    qssFeatures: [
      'font-family',
      'font-size',
      'font-style',
      'font-weight',
      'letter-spacing',
      'line-height',
      'text-align',
      'text-decoration',
      'text-overflow',
      'text-transform',
      'white-space',
      'color',
    ],
    quiComponents: ['Text', 'RichText'],
    fallback: 'warn-once',
  },
  {
    id: 'native-wgpu.ui.surface@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['view.ui.overlays'],
    intentEvents: ['ui/intent', 'choice/select'],
    assetKinds: ['data', 'images', 'fonts', 'qui', 'qss', 'tokens'],
    qssFeatures: [
      'align-items',
      'background-color',
      'background-image',
      'background-position',
      'background-size',
      'border-color',
      'border-radius',
      'border-style',
      'border-width',
      'bottom',
      'box-sizing',
      'column-gap',
      'color',
      'display',
      'font-family',
      'font-size',
      'font-style',
      'font-weight',
      'gap',
      'inset',
      'letter-spacing',
      'height',
      'left',
      'line-height',
      'justify-content',
      'margin',
      'margin-bottom',
      'margin-left',
      'margin-right',
      'margin-top',
      'max-height',
      'max-width',
      'min-height',
      'min-width',
      'text-align',
      'text-decoration',
      'text-overflow',
      'text-transform',
      'object-fit',
      'object-position',
      'opacity',
      'overflow',
      'padding',
      'padding-bottom',
      'padding-left',
      'padding-right',
      'padding-top',
      'pointer-events',
      'position',
      'right',
      'row-gap',
      'top',
      'visibility',
      'white-space',
      'width',
      'z-index',
    ],
    quiComponents: [
      'Box',
      'Backdrop',
      'Button',
      'Column',
      'Divider',
      'Embed',
      'Fragment',
      'Grid',
      'Layer',
      'Row',
      'Text',
      'RichText',
      'Image',
      'Panel',
      'SafeArea',
      'Scroll',
      'Spacer',
      'Stack',
    ],
    fallback: 'reject-package',
  },
  {
    id: 'native-wgpu.embed-surface@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['view.embedLayers', 'view.characters', 'view.ui.overlays'],
    intentEvents: [],
    quiComponents: ['Embed'],
    fallback: 'reject-package',
  },
  {
    id: 'native-wgpu.input.pointer@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: ['view.choices', 'view.ui.overlays'],
    intentEvents: ['choice/select', 'ui/intent'],
    quiComponents: ['Backdrop', 'Box', 'Button', 'Embed', 'Panel'],
    fallback: 'reject-package',
  },
  {
    id: 'native-wgpu.input.text@1',
    target: 'native',
    version: '1.0.0',
    ownerPackage: '@quajs/native-renderer',
    projectionKeys: [],
    intentEvents: ['user/text_input'],
    fallback: 'reject-package',
  },
] as const

export function targetDependencies(target: QuaTargetBootstrap): TargetBundleManifest['dependencies'] {
  const shared = ['@quajs/engine', '@quajs/pipeline']
  switch (target) {
    case 'unity':
      return [...shared, '@quajs/unity-host', '@quajs/renderer-unity']
    case 'godot':
      return [...shared, '@quajs/godot-host', '@quajs/renderer-godot']
    case 'web':
      return [
        ...shared,
        '@quajs/assets-web',
        '@quajs/renderer-web/plugins/audio',
      ]
    case 'cocos':
      return [
        ...shared,
        '@quajs/cocos-host/runtime',
        '@quajs/assets-cocos',
        '@quajs/renderer-cocos/plugins/audio',
      ]
    case 'native':
      return [
        ...shared,
        '@quajs/native-contracts/bootstrap',
        { specifier: '@quajs/engine-native/native-host', runtime: true, source: 'static-import' },
        { specifier: '@quajs/assets-native', runtime: true, source: 'static-import' },
        { specifier: '@quajs/store-native', runtime: true, source: 'static-import' },
      ]
  }
}

export function rendererEntry(target: QuaTargetBootstrap): NonNullable<TargetBundleManifest['rendererEntries']>[number] {
  switch (target) {
    case 'unity':
      return { specifier: '@quajs/renderer-unity/plugins/ui', target: 'unity' }
    case 'godot':
      return { specifier: '@quajs/renderer-godot/plugins/ui', target: 'godot' }
    case 'web':
      return { specifier: '@quajs/renderer-vue/plugins/ui', target: 'web' }
    case 'cocos':
      return { specifier: '@quajs/renderer-cocos/plugins/ui', target: 'cocos' }
    case 'native':
      return { specifier: '@quajs/native-renderer/builtin', target: 'native' }
  }
}

export function nativeRendererInfo(): NonNullable<TargetBundleManifest['nativeRenderer']> {
  return createTargetBundleNativeRendererInfo({
    version: '0.1.0',
    backendVersion: 'wgpu-0.20',
    capabilities: NATIVE_RENDERER_CAPABILITIES,
  }, sha256Fixture)
}

export function nativeRuntimeInfo(): NonNullable<TargetBundleManifest['nativeRuntime']> {
  return createTargetBundleNativeRuntimeInfo({
    jsEngineVersion: 'hermes-static-d660d29e;hermes-aot-c-api-4;hbc-100',
    nativeRuntimeVersion: '0.1.0',
    assetAdapterVersion: '0.1.0',
    storeAdapterVersion: '0.1.0',
  })
}

export function targetBundleManifest(overrides: Partial<TargetBundleManifest> = {}): TargetBundleManifest {
  return targetBundleManifestFor('native', overrides)
}

export function targetBundleManifestFor(
  target: QuaTargetBootstrap,
  overrides: Partial<TargetBundleManifest> = {},
): TargetBundleManifest {
  const targetCoreSelection = createTargetCoreSelection(target)
  return {
    schemaVersion: 1,
    target,
    profile: 'release',
    platform: PLATFORM_BY_TARGET[target],
    app: {
      bundleId: `dev.quajs.${target}.fixture`,
      version: '1.0.0',
      buildNumber: '100',
      icon: 'AppIcon.icns',
    },
    ...(target === 'native'
      ? {
          nativeRenderer: nativeRendererInfo(),
          nativeRuntime: nativeRuntimeInfo(),
        }
      : {}),
    targetCoreResolver: targetCoreSelection.targetCoreResolver,
    selectedCorePluginFamily: targetCoreSelection.selectedCorePluginFamily,
    selectedCoreAdapters: targetCoreSelection.selectedCoreAdapters,
    dependencies: targetDependencies(target),
    rendererEntries: [rendererEntry(target)],
    runtimePackages: [
      {
        id: 'runtime.chapter.1',
        executableDependencies: ['@quajs/character'],
        rendererEntries: [{ specifier: `@quajs/${target}-renderer/ui`, target }],
      },
    ],
    ...overrides,
  }
}

export function sha256Fixture(payload: string): string {
  return `fixture-${payload.length}`
}
