import type {
  NativeGuardBundleManifest,
  NativeGuardRuntimePackageManifest,
  NativeGuardRuntimePackageModuleVariantManifest,
} from './index'

export { DEFAULT_FORBIDDEN_CODE_ASSET_EXTENSIONS as DEFAULT_FORBIDDEN_NATIVE_PAYLOAD_EXTENSIONS, isUnsafePackageAssetReference as isForbiddenNativeAssetReference, isForbiddenCodeAsset as isForbiddenNativePayload } from '@quajs/quaui/asset-references'

const RESOURCE_REFERENCE_FIELDS = new Set([
  'asset',
  'assetName',
  'assetPath',
  'assets',
  'audio',
  'background',
  'backgroundImage',
  'fallback',
  'fallbackImage',
  'font',
  'fonts',
  'href',
  'image',
  'images',
  'media',
  'module',
  'name',
  'path',
  'poster',
  'qss',
  'qui',
  'relativePath',
  'resource',
  'resources',
  'src',
  'style',
  'surface',
  'thumbnail',
  'tokens',
  'uri',
  'url',
  'video',
] as const)

const RESOURCE_OBJECT_VALUE_FIELDS = new Set([
  'assetName',
  'href',
  'module',
  'name',
  'path',
  'relativePath',
  'src',
  'uri',
  'url',
] as const)

export function collectRuntimePackageAssetNames(runtimePackage: NativeGuardRuntimePackageManifest, bundleManifest?: NativeGuardBundleManifest): string[] {
  const names = new Set<string>()
  for (const script of runtimePackage.scripts || []) {
    addAssetName(names, script.assetName)
    addRuntimeModuleVariantAssetNames(names, script.variants)
  }
  for (const scene of runtimePackage.scenes || []) {
    addAssetName(names, scene.assetName)
    addAssetName(names, scene.module)
    addRuntimeModuleVariantAssetNames(names, scene.variants)
  }
  for (const plugin of runtimePackage.plugins || []) {
    addAssetName(names, plugin.assetName)
    addAssetName(names, plugin.module)
    addRuntimeModuleVariantAssetNames(names, plugin.variants)
  }
  for (const migration of runtimePackage.storeMigrations || []) {
    addAssetName(names, migration.assetName)
    addRuntimeModuleVariantAssetNames(names, migration.variants)
  }
  for (const surface of runtimePackage.uiSurfaces || []) {
    addAssetName(names, surface.assetName)
    addRuntimeModuleVariantAssetNames(names, surface.variants)
    for (const qssAsset of surface.qssAssets || []) {
      addAssetName(names, qssAsset)
    }
  }
  addAssetName(names, runtimePackage.sourceSnapshotAssetName)
  addAssetName(names, runtimePackage.contract?.typesAssetName)
  for (const assetsByName of Object.values(bundleManifest?.assets || {})) {
    for (const asset of Object.values(assetsByName || {})) {
      addAssetName(names, asset.path)
      addAssetName(names, asset.relativePath)
      addAssetName(names, asset.name)
      for (const variant of Object.values(asset.variants || {})) {
        addAssetName(names, variant.name)
        addAssetName(names, variant.path)
        addAssetName(names, variant.relativePath)
      }
    }
  }
  collectDeclaredResourceReferences(runtimePackage, names)
  return Array.from(names)
}

function addRuntimeModuleVariantAssetNames(
  names: Set<string>,
  variants: Record<string, NativeGuardRuntimePackageModuleVariantManifest> | undefined,
): void {
  for (const variant of Object.values(variants || {})) {
    addAssetName(names, variant.assetName)
    addAssetName(names, variant.module)
    addAssetName(names, variant.name)
    addAssetName(names, variant.path)
    addAssetName(names, variant.relativePath)
  }
}

function addAssetName(names: Set<string>, value: string | undefined): void {
  if (typeof value === 'string')
    names.add(value)
}

function collectDeclaredResourceReferences(
  value: unknown,
  names: Set<string>,
  resourceContext = false,
  seen = new Set<object>(),
): void {
  if (!value || typeof value !== 'object')
    return
  if (seen.has(value))
    return
  seen.add(value)

  if (Array.isArray(value)) {
    for (const entry of value) {
      if (resourceContext && typeof entry === 'string') {
        addAssetName(names, entry)
        continue
      }
      collectDeclaredResourceReferences(entry, names, resourceContext, seen)
    }
    return
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const isResourceField = RESOURCE_REFERENCE_FIELDS.has(key as never)
    if (typeof entry === 'string') {
      if (
        isResourceField
        || (resourceContext && RESOURCE_OBJECT_VALUE_FIELDS.has(key as never))
      ) {
        addAssetName(names, entry)
      }
      continue
    }

    collectDeclaredResourceReferences(entry, names, resourceContext || isResourceField, seen)
  }
}
