import type { BundleLoadProgress } from '@quajs/assets'

export const ASSET_LOADING_PLUGIN_ID = 'asset-loading'
export const ASSET_LOADING_RETRY = 'asset-loading/retry'
export const ASSET_LOADING_RENDERER_PROGRESS = 'asset-loading/renderer-progress'
export const ASSET_LOADING_STARTUP_CHECK = 'asset-loading/startup-check'

/** Standalone Native desktop only. All times are whole, non-negative milliseconds. */
export interface NativeStartupTiming {
  /** From the first complete loading frame. Defaults to 400. */
  revealAfterMs?: number
  /** From the first successful loading presentation. Defaults to 450. */
  minVisibleMs?: number
  /** Extra time for the game to replace a loader after GPU readiness. Defaults to 450. */
  handoffGraceMs?: number
}

export interface NativeStartupContext {
  readonly title: string
  readonly attempt: number
  readonly phase: AssetLoadingProjection['phase']
  readonly progress: number | null
  /** Monotonic time since the first complete loading frame, in milliseconds. */
  readonly elapsedMs: number
  /** The host has finished the GPU preparation and is waiting for the next view. */
  readonly finishing: boolean
}

/** Waits are relative to this check and must be positive whole milliseconds. */
export type NativeStartupDecision = 'show' | 'skip' | { waitMs: number }

export interface NativeStartupOptions extends NativeStartupTiming {
  /** Called only when the host could reveal the loading scene. Never runs per frame. */
  strategy?: (context: NativeStartupContext) => NativeStartupDecision
}

export interface AssetLoadingPluginOptions {
  nativeStartup?: NativeStartupOptions | 'skip'
}

/** Renderer data only. The strategy itself stays in the game VM. */
export interface NativeStartupProjection extends NativeStartupTiming {
  checkId?: number
  skip?: boolean
}

/** Required GPU images, distinct from optional story lookahead. Bytes stay in QPK. */
export interface AssetLoadingImage {
  assetType: 'images' | 'characters'
  assetName: string
  provenance?: { contentPackageId?: string, requiredRuntimePackages?: readonly string[] }
}

export interface AssetLoadingPreparation {
  id: string
  images: readonly AssetLoadingImage[]
}

export interface AssetLoadingProjection {
  visible: boolean
  title: string
  state: 'loading' | 'error' | 'ready'
  phase: BundleLoadProgress['phase'] | 'preparing' | 'loading-local'
  progress: number | null
  loaded: number
  total: number
  bundleName?: string
  bundleIndex?: number
  bundleCount?: number
  cacheHit?: boolean
  error?: string
  attempt: number
  preparation?: AssetLoadingPreparation
  nativeStartup?: NativeStartupProjection
}

export type AssetLoadingUpdate = Partial<Pick<AssetLoadingProjection, 'phase' | 'progress' | 'loaded' | 'total' | 'bundleName' | 'bundleIndex' | 'bundleCount' | 'cacheHit' | 'preparation'>>
