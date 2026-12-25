import type { BundleIdentity } from '@quajs/assets'
import type { CompressionAlgorithm, EncryptionAlgorithm, QuackConfig, QuackPlugin } from '@quajs/quack'
import type { PluginOption } from 'vite'

export interface QuaEngineVitePluginOptions {
  /** Shared Qua project manifest integration for project metadata, target packaging, icons, and virtual runtime config. */
  projectConfig?: boolean | {
    enabled?: boolean
    configPath?: string
  }

  /** Enable QuaScript compilation */
  scriptCompiler?: {
    /** Automatically collect decorators from discovered plugin metadata. */
    autoCollectDecorators?: boolean
    enabled?: boolean
    include?: string | RegExp | (string | RegExp)[]
    exclude?: string | RegExp | (string | RegExp)[]
    /** Custom decorator mappings */
    decoratorMappings?: Record<string, any>
    /** Project root for plugin discovery */
    projectRoot?: string
  }

  /** Enable plugin discovery and bundling */
  pluginDiscovery?: {
    enabled?: boolean
    /** Generate virtual plugin registry module */
    generateVirtualRegistry?: boolean
    /** Auto-bundle discovered plugins */
    autoBundlePlugins?: boolean
  }

  /** Enable Quack asset bundling */
  assetBundling?: {
    enabled?: boolean
    /** Source directory for assets */
    source?: string
    /** Output directory for bundles */
    output?: string
    /** Bundle format: 'auto', 'qpk', 'zip' */
    format?: 'auto' | 'qpk' | 'zip'
    /** Serve assets through a development VFS instead of bundling during dev */
    devVfs?: boolean
    /** Base route for the development VFS */
    devVfsBase?: string
    /** Exclude authoring or other target files when bundling with Quack. */
    ignore?: string[]
    /** Set false to keep pre-encoded tracks in their original format in a QPK. */
    solidAudio?: QuackConfig['solidAudio']
    /** Compression settings */
    compression?: {
      algorithm?: CompressionAlgorithm
      level?: number
    }
    /** Encryption settings */
    encryption?: {
      enabled?: boolean
      algorithm?: EncryptionAlgorithm
      key?: string
    }
    /** Quack plugins contributed by feature packages */
    plugins?: readonly QuackPlugin[]
  }

  /** Additional Vite plugins contributed by feature packages */
  vitePlugins?: readonly PluginOption[]

  /** Web packaging security helpers for CSP, SRI, and runtime module policies */
  webSecurity?: {
    enabled?: boolean
    csp?: {
      mode?: 'hash' | 'nonce' | 'both'
      allowRuntimeBlobModules?: boolean
      /** Add `'wasm-unsafe-eval'` to `script-src`. Live audio effects need it. */
      allowWebAssembly?: boolean
      trustedTypes?: boolean
      connectSrc?: string[]
      reportUri?: string
    }
    sri?: {
      enabled?: boolean
      algorithm?: 'sha384' | 'sha512'
    }
  }

  /** Development server enhancements */
  devServer?: {
    /** Enable hot reload for scripts */
    hotReloadScripts?: boolean
    /** Enable asset watching */
    watchAssets?: boolean
  }
}

export interface VirtualPluginRegistryEntry {
  name: string
  entry: string
  decorators: Record<string, {
    function: string
    module: string
  }>
  apis: string[]
}

export interface AssetBundleManifest {
  /** Emitted, versioned static bundle path relative to the Vite output root. */
  bundleFile?: string
  bundleIdentity?: BundleIdentity
  version: string
  buildNumber: string | number
  totalFiles: number
  totalSize: number
  assets: Record<string, any>
  locales: string[]
  merkleRoot?: string
}
