# @quajs/vite-plugin

Vite integration for QuaEngine projects, handling QuaScript compilation, plugin discovery, dev VFS assets, Quack bundling, and optional Web security headers.

## Features

- **Project Configuration & PWA**: Resolve `qua.project.yaml` into `virtual:qua-project` (`quaProject`, `quaWebRuntime`), inject HTML metadata/icons, and emit Web manifest/PWA outputs
- **QuaScript Compilation**: Transform `qs` template literals and standalone `.qs` files with plugin decorator support
- **Plugin Discovery**: Discover and bundle QuaJS plugins from `package.json` metadata and `qua.plugins.json`
- **Asset Bundling**: Serve assets through dev VFS during development and bundle them with Quack for production
- **Web Security**: Generate CSP (`csp.txt`), Trusted Types policies, and Subresource Integrity (`sri`) metadata under `dist/qua-security/*`
- **Development Server**: HMR notifications for scripts, assets, and plugins
- **Feature Plugin Slots**: Compose external Vite plugins for feature-specific HMR via `vitePlugins`

## Installation

```bash
pnpm add -D @quajs/vite-plugin
```

## Basic Usage

```javascript
// vite.config.js
import { quaEngine } from '@quajs/vite-plugin'

export default {
  plugins: [
    ...quaEngine({
      vitePlugins: [
        createMyFeatureVitePlugin(),
      ],
    }),
  ]
}
```

## Configuration

```javascript
// vite.config.js
import { quaEngine } from '@quajs/vite-plugin'

export default {
  plugins: [
    ...quaEngine({
      // Unified project configuration (virtual:qua-project, HTML metadata, PWA outputs)
      projectConfig: {
        enabled: true,
      },

      // Script compilation options
      scriptCompiler: {
        autoCollectDecorators: true,
        enabled: true,
        include: /\.(qs|ts|tsx|js|jsx)$/,
        exclude: /node_modules/,
        projectRoot: process.cwd()
      },

      // Plugin discovery options
      pluginDiscovery: {
        enabled: true,
        generateVirtualRegistry: true,
        autoBundlePlugins: true
      },

      // Asset bundling options
      assetBundling: {
        enabled: true,
        source: 'assets',
        output: 'dist/assets',
        format: 'auto', // 'qpk' | 'zip' | 'auto'
        devVfs: true,
        devVfsBase: '/@qua-assets',
        ignore: ['**/*.tmp'],
        solidAudio: {
          enabled: false,
        },
        plugins: [],
        compression: {
          algorithm: 'deflate', // 'none' | 'deflate' | 'lzma'
          level: 6
        },
        encryption: {
          enabled: false,
          algorithm: 'xor', // 'none' | 'xor' | 'custom'
          key: 'your-encryption-key'
        }
      },

      // Production Web security outputs (dist/qua-security/*)
      webSecurity: {
        enabled: true,
        csp: {
          mode: 'hash',
          allowWebAssembly: false, // set true to add 'wasm-unsafe-eval' when using live audio effects
          allowRuntimeBlobModules: false,
          trustedTypes: true,
        },
        sri: {
          enabled: true,
          algorithm: 'sha384',
        },
      },

      // Development server options
      devServer: {
        hotReloadScripts: true,
        watchAssets: true
      },

      // Feature-specific Vite plugins
      vitePlugins: [
        createMyFeatureVitePlugin(),
      ]
    })
  ]
}
```

## Individual Plugins

You can also use individual plugins for more control:

```javascript
import {
  projectConfigPlugin,
  quackPlugin,
  quaEnginePlugin,
  quaScriptCompilerPlugin,
  webSecurityPlugin,
} from '@quajs/vite-plugin'

export default {
  plugins: [
    projectConfigPlugin({ enabled: true }),
    quaScriptCompilerPlugin({ projectRoot: './src' }),
    quaEnginePlugin({ generateVirtualRegistry: true }),
    quackPlugin({ format: 'qpk', source: './game-assets' }),
    webSecurityPlugin({ csp: { allowWebAssembly: true }, sri: { enabled: true } }),
  ]
}
```

## Project Config and Web Security

- **`projectConfig` (`projectConfigPlugin`)**: Loads and validates `qua.project.yaml` / `.yml` / `.json`, exposes `virtual:qua-project` exporting normalized `quaProject` metadata and `quaWebRuntime`, injects HTML title/theme/icon tags, and emits Web manifest and PWA assets when configured.
- **`webSecurity` (`webSecurityPlugin`)**: Computes script/style hashes, optional Subresource Integrity (`sri`) attributes, `trustedTypes` directives, and `csp` policy headers (`allowWebAssembly: true` adds `'wasm-unsafe-eval'` for live audio effects; `allowRuntimeBlobModules: true` adds `blob:` only when Blob module fallback is explicitly enabled), writing deployment metadata under `dist/qua-security/*` (including `csp.txt`).

## Plugin Discovery

The plugin automatically discovers QuaJS plugins from:

1. **Package dependencies**: Dependencies with explicit `quajs` metadata in package.json
2. **Custom registry**: Plugins defined in `qua.plugins.json`

### Virtual Plugin Registry

When `generateVirtualRegistry` is enabled, you can import discovered plugins:

```typescript
// Access the virtual plugin registry
import { hasPlugins, pluginMeta, plugins } from 'virtual:qua-plugins'

// Use discovered plugins
if (hasPlugins) {
  const audioPlugin = plugins['@quajs/plugin-audio']
  // Initialize plugin...
}
```

## Asset Processing

The Quack integration provides:

- **Asset Discovery**: Automatically finds game assets
- **Bundle Creation**: Creates optimized asset bundles
- **Manifest Generation**: Provides asset metadata
- **Development Watching**: Hot reload for asset changes

## Development Features

### Hot Module Replacement

- **Script HMR**: Automatic reload for QuaScript changes
- **Asset HMR**: Live updates for game assets
- **Plugin HMR**: Reload when plugins change
- **Feature HMR**: External plugins can own their own hot-update rules through `vitePlugins`

### Development Events

Listen for custom events in your client code:

```javascript
if (import.meta.hot) {
  import.meta.hot.on('qua-assets:update', (data) => {
    console.warn('Asset changed:', data.file)
    // Reload asset...
  })

  import.meta.hot.on('qua-script-update', (data) => {
    console.warn('Script updated:', data.file)
    // Recompile script...
  })
}
```

Feature-specific modules such as animation, sprite, character, story graph, inventory, gallery, or achievement should keep their HMR/build logic inside separate Vite plugins or package metadata and pass host-level Vite behavior through `vitePlugins`, so the host stays a composer instead of a monolith.

## Build Pipeline

The plugin creates an integrated build pipeline:

1. **Plugin Discovery**: Scan for QuaJS plugins
2. **Script Compilation**: Transform QuaScript templates
3. **Asset Bundling**: Process game assets with Quack
4. **Bundle Generation**: Create optimized bundles
5. **Manifest Creation**: Generate asset manifests

## TypeScript Support

Full TypeScript support with proper type definitions:

```typescript
import type { QuaEngineVitePluginOptions } from '@quajs/vite-plugin'

const config: QuaEngineVitePluginOptions = {
  scriptCompiler: {
    autoCollectDecorators: true,
    enabled: true,
    projectRoot: './src'
  }
}
```

When `scriptCompiler.autoCollectDecorators` or `scriptCompiler.decoratorMappings` are omitted, the Vite integration falls back to QuaScript tooling config from `quascript.config.json`, `qua.config.json#quascript`, or `package.json#quascript`. Set `scriptCompiler.autoCollectDecorators: false` when you want the Vite config to override that and force decorators to come only from explicit `decoratorMappings` or from imports inside the current `.qs` / host module.

Standalone `.qs` files compile through the core QuaScript compiler as TypeScript, then the Vite adapter passes that output through Vite's Oxc transform for browser-ready JavaScript. Package-local decorators such as `@ChapterSelect`, `@GrantInventoryItem`, `@SetBackground`, and `@PlayBGM` are resolved through the shared QuaScript decorator discovery path. Inside `.qs`, use `<script lang="ts">` for imports/types and `<script setup lang="ts">` for factory-local bindings:

```qs
<script lang="ts">
import { formatName } from './logic.ts'

export interface Scope {
  playerName: string
}
</script>

<script setup lang="ts">
const displayName = formatName(scope.playerName)
</script>

Yuki: Hello ${displayName}!
```

## Advanced Configuration

### Custom Plugin Discovery

```json
// qua.plugins.json
{
  "version": "1.0",
  "plugins": [
    {
      "name": "custom-plugin",
      "entry": "./plugins/custom.js",
      "enabled": true
    }
  ]
}
```

### Environment-Specific Config

```javascript
export default {
  plugins: [
    ...quaEngine({
      assetBundling: {
        format: process.env.NODE_ENV === 'production' ? 'qpk' : 'zip',
        compression: {
          algorithm: process.env.NODE_ENV === 'production' ? 'lzma' : 'deflate'
        }
      }
    })
  ]
}
```

## License

Apache-2.0
