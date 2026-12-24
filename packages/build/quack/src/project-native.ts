import type {
  TargetBundleDependencyReference,
  TargetBundleManifest,
  TargetBundleNativeRendererInfo,
  TargetBundleNativeRuntimeInfo,
  TargetBundlePackageReference,
  TargetBundleProjectGraphRecord,
  TargetBundleRendererEntryReference,
  TargetBundleRuntimePackageRecord,
} from '@quajs/native-contracts'
import type { AssetBundleTarget } from './core/types'
import type {
  NormalizedQuaProjectConfig,
  QuaProjectLayoutInput,
  QuaProjectNativePlatform,
  QuaProjectNativeProfile,
} from './project'
import type { QuaProjectNativeBuildConfig } from './project-native-build'
import type { EmittedQuaTargetBundleManifest } from './project-target-bundle'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createTargetCoreSelection, isHermesAotRuntimeVersion } from '@quajs/native-contracts'
import {
  hasQuaProjectNativeCargoFeature,
  nativeAssetTargetForPlatform,
  QUA_NATIVE_HERMES_AOT_CARGO_FEATURE,
  QUA_NATIVE_JSC_CARGO_FEATURE,
} from './project-native-build'
import {
  emitQuaTargetBundleManifest,
  QUA_TARGET_BUNDLE_MANIFEST_FILE,
} from './project-target-bundle'

export const QUA_NATIVE_TARGET_BUNDLE_MANIFEST_FILE = QUA_TARGET_BUNDLE_MANIFEST_FILE

export interface QuaProjectNativeArtifactPlan {
  target: 'native'
  platform: QuaProjectNativePlatform
  profile: QuaProjectNativeProfile
  outputDir: string
  versionSegment: string
  artifactDir: string
  app: {
    bundleId: string
    version: string
    buildNumber: string
    icon?: string
  }
  layout: QuaProjectLayoutInput
  assetTarget?: AssetBundleTarget
  build: QuaProjectNativeBuildConfig
}

export interface QuaProjectNativeTargetBundleManifestOptions {
  dependencies?: readonly (TargetBundlePackageReference | TargetBundleDependencyReference)[]
  nativeRenderer: TargetBundleNativeRendererInfo
  nativeRuntime: TargetBundleNativeRuntimeInfo
  projectGraphs?: readonly TargetBundleProjectGraphRecord[]
  rendererEntries?: readonly (TargetBundlePackageReference | TargetBundleRendererEntryReference)[]
  runtimePackages?: readonly TargetBundleRuntimePackageRecord[]
}

export interface EmitQuaProjectNativeTargetBundleManifestOptions
  extends QuaProjectNativeTargetBundleManifestOptions {
  manifestPath?: string
}

export type EmittedQuaProjectNativeTargetBundleManifest = EmittedQuaTargetBundleManifest

export function nativeAppIcon(project: NormalizedQuaProjectConfig, platform: QuaProjectNativePlatform): string | undefined {
  const desktop = platform !== 'ios' && platform !== 'android'
  return project.targets.native?.app.icon ?? (desktop ? project.icons.desktop : undefined) ?? project.icons.source
}

export function createQuaProjectNativeArtifactPlans(
  project: NormalizedQuaProjectConfig,
): QuaProjectNativeArtifactPlan[] {
  const native = project.targets.native
  if (!native?.enabled) {
    return []
  }

  const versionSegment = `${sanitizePathSegment(native.app.version)}-${sanitizePathSegment(native.app.buildNumber)}`
  const plans: QuaProjectNativeArtifactPlan[] = []
  for (const profile of native.profiles) {
    for (const platform of native.platforms) {
      const desktopTextures = profile === 'release' && ['macos', 'windows', 'linux'].includes(platform)
        ? native.distribution.desktopTextures
        : undefined
      const assetTarget = desktopTextures
        ? { name: `native-${platform}`, ...native.assetTarget, nativeTextures: { ...native.assetTarget?.nativeTextures, ...desktopTextures } }
        : native.assetTarget
      plans.push({
        target: 'native',
        platform,
        profile,
        outputDir: native.outputDir,
        versionSegment,
        artifactDir: join(native.outputDir, profile, versionSegment, platform),
        app: { ...native.app, icon: nativeAppIcon(project, platform) },
        layout: native.layout,
        assetTarget: nativeAssetTargetForPlatform(assetTarget, platform),
        build: { ...native.build },
      })
    }
  }
  return plans
}

export function createQuaProjectNativeTargetBundleManifest(
  plan: QuaProjectNativeArtifactPlan,
  options: QuaProjectNativeTargetBundleManifestOptions,
): TargetBundleManifest {
  assertNativeJscCargoFeature(plan, options.nativeRuntime)
  const targetCore = createTargetCoreSelection('native')
  const dependencies = options.dependencies || []
  const rendererEntries = options.rendererEntries || []
  const runtimePackages = options.runtimePackages || []
  return {
    schemaVersion: 1,
    target: 'native',
    profile: plan.profile,
    platform: plan.platform,
    app: { ...plan.app },
    nativeRenderer: { ...options.nativeRenderer },
    nativeRuntime: { ...options.nativeRuntime },
    targetCoreResolver: targetCore.targetCoreResolver,
    selectedCorePluginFamily: targetCore.selectedCorePluginFamily,
    selectedCoreAdapters: targetCore.selectedCoreAdapters,
    dependencies,
    rendererEntries,
    runtimePackages,
    projectGraphs: createNativeProjectGraphs(plan, {
      dependencies,
      projectGraphs: options.projectGraphs || [],
      rendererEntries,
      runtimePackages,
    }),
  }
}

export async function emitQuaProjectNativeTargetBundleManifest(
  plan: QuaProjectNativeArtifactPlan,
  options: EmitQuaProjectNativeTargetBundleManifestOptions,
): Promise<EmittedQuaProjectNativeTargetBundleManifest> {
  const manifest = createQuaProjectNativeTargetBundleManifest(plan, options)
  const manifestPath = options.manifestPath || join(plan.artifactDir, QUA_NATIVE_TARGET_BUNDLE_MANIFEST_FILE)
  await assertNativeReleaseManifestWritable(plan, manifest, manifestPath)
  return emitQuaTargetBundleManifest({
    artifactDir: plan.artifactDir,
    expectedTarget: 'native',
    manifest,
    manifestPath,
  })
}

function assertNativeJscCargoFeature(
  plan: QuaProjectNativeArtifactPlan,
  nativeRuntime: TargetBundleNativeRuntimeInfo,
): void {
  if (nativeRuntime.jscVersion === 'unsupported') {
    return
  }
  if (isHermesAotRuntimeVersion(nativeRuntime.jscVersion)) {
    if (hasQuaProjectNativeCargoFeature(plan.build, QUA_NATIVE_HERMES_AOT_CARGO_FEATURE)) {
      return
    }
    throw new Error(
      `Native ${plan.profile}/${plan.platform} artifact declares Static Hermes AOT runtime "${nativeRuntime.jscVersion}" but targets.native.build.cargoFeatures does not include "${QUA_NATIVE_HERMES_AOT_CARGO_FEATURE}".`,
    )
  }
  if (hasQuaProjectNativeCargoFeature(plan.build, QUA_NATIVE_JSC_CARGO_FEATURE)) {
    return
  }
  throw new Error(
    `Native ${plan.profile}/${plan.platform} artifact declares JavaScriptCore runtime "${nativeRuntime.jscVersion}" but targets.native.build.cargoFeatures does not include "${QUA_NATIVE_JSC_CARGO_FEATURE}". Add that Cargo feature or emit nativeRuntime.jscVersion: "unsupported" for no-JavaScriptCore builds.`,
  )
}

function sanitizePathSegment(value: string): string {
  return value.trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown'
}

async function assertNativeReleaseManifestWritable(
  plan: QuaProjectNativeArtifactPlan,
  manifest: TargetBundleManifest,
  manifestPath: string,
): Promise<void> {
  if (plan.profile !== 'release') {
    return
  }

  let existingJson: string
  try {
    existingJson = await readFile(manifestPath, 'utf8')
  }
  catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return
    }
    throw error
  }

  let existingManifest: unknown
  try {
    existingManifest = JSON.parse(existingJson)
  }
  catch (error) {
    throw new Error(
      `Native release artifact "${plan.artifactDir}" already contains an unreadable ${QUA_NATIVE_TARGET_BUNDLE_MANIFEST_FILE}; refusing to overwrite release ${plan.versionSegment}/${plan.platform}.`,
      { cause: error },
    )
  }

  if (isDeepStrictEqual(existingManifest, manifest)) {
    return
  }

  throw new Error(
    `Native release artifact "${plan.artifactDir}" already contains a different ${QUA_NATIVE_TARGET_BUNDLE_MANIFEST_FILE}; refusing to overwrite release ${plan.versionSegment}/${plan.platform}. Use a new app version/buildNumber or clean the release artifact deliberately.`,
  )
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

function createNativeProjectGraphs(
  plan: QuaProjectNativeArtifactPlan,
  options: {
    dependencies: NonNullable<TargetBundleManifest['dependencies']>
    projectGraphs: readonly TargetBundleProjectGraphRecord[]
    rendererEntries: NonNullable<TargetBundleManifest['rendererEntries']>
    runtimePackages: readonly TargetBundleRuntimePackageRecord[]
  },
): readonly TargetBundleProjectGraphRecord[] {
  return [
    ...options.projectGraphs,
    {
      id: `native.${plan.profile}.${plan.platform}.post-bundle`,
      kind: 'post-bundle',
      references: [
        ...options.dependencies,
        ...options.rendererEntries,
        ...options.runtimePackages.flatMap(runtimePackage => [
          ...(runtimePackage.executableDependencies || []),
          ...(runtimePackage.rendererEntries || []),
        ]),
      ],
    },
  ]
}
