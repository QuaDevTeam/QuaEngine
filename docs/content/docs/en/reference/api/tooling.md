---
title: "Compiler, Bundler, and Tooling API"
description: "API reference for @quajs/script-compiler, @quajs/quack, @quajs/audio-effects, @quajs/generative, @quajs/vite-plugin, @quajs/project-inspector, @quajs/language-server, create-qua-game, and utility packages."
order: 5
---

QuaEngine's compiler and tooling packages handle script compilation, multi-target asset and project bundling, Vite dev integration, static project inspection, language-server support, and shared utilities.

---

## `@quajs/script-compiler`

- **Subpath exports**: `.`; **CLI command**: `qua-script`
- **See also**: [QuaScript syntax and compiler README](/docs/en/reference/quascript)

### Compiler Entry Points

```ts
import { compileQuaScriptModuleToTsAsync } from '@quajs/script-compiler';

const tsCode = await compileQuaScriptModuleToTsAsync(source, {
  projectRoot: process.cwd(),
  autoCollectDecorators: true
});
```

| Function / Class | Signature and key methods | Description |
| --- | --- | --- |
| `compileQuaScript` / `compileQuaScriptAsync` | `(source, options?) => string \| Promise<string>` | Compiles inline scripts or snippets into executable JS/TS; `options` supports `autoCollectDecorators`, `decoratorMappings`, `projectRoot`, `hotReload`, `decoratorCompilers`, and `moduleId` (prefix used for deterministic step IDs) |
| `compileQuaScriptModuleToTs` / `compileQuaScriptModuleToTsAsync` | `(source, options?) => string \| Promise<string>` | Compiles standalone `.qs` modules (including `<script lang="ts">` and `Scope` declarations) into typed TypeScript modules |
| `QuaScriptParser` | `parse(source): ParsedQuaScript`, `static scanTemplateText(text)` | Lexer and syntax parser |
| `QuaScriptTransformer` | `registerDecoratorCompilers`, `transformSource`, `transformSourceWithMap`, `transformModuleSource`, `transformModuleSourceWithMap`, `transformParsedModuleSource` | Transforms ASTs into runtime step code with source maps |
| `PluginAwareQuaScriptTransformer` | `createPluginAwareTransformer`, `createPluginAwareTransformerAsync` | Automatically loads plugin decorator compilers discovered by `@quajs/plugin-discovery` |
| `HotReloadAwareTransformer` & `HotReloadManager` | `createHotReloadAwareTransformer`, `getHotReloadManager`, `resetHotReloadManager` | Script HMR support that preserves the active execution point during development |
| `quaScriptPlugin(options?)` | Vite plugin factory | Adds standalone `.qs` compilation to Vite (use `@quajs/vite-plugin` for full projects) |

### Formatting, Linting, Outline, and Localization Helpers

- **Configuration and document parsing**: `DEFAULT_QUASCRIPT_TOOLING_CONFIG`, `loadQuaScriptToolingConfig`, `mergeQuaScriptToolingConfig`, `resolveQuaScriptDecoratorCompileOptions`, `fileMatchesQuaScriptConfig`, `resolveQuaScriptFiles`, `parseQuaScriptDocument`, `extractQuaScriptStoryDeclaration`, `collectQuaScriptOutline`, `generateQuaScriptModuleDeclaration`, `createLineStarts`, `positionAt`, `rangeFromOffsets`.
- **Formatting and static diagnostics**: `formatQuaScript`, `formatQuaScriptDocument`, `formatQuaScriptWithEdits`, `lintQuaScriptSource`, `collectQuaScriptStyleDiagnostics`, `getQuaScriptFixAllEdits`, `QUASCRIPT_STYLE_RULES`, `applyQuaScriptLintRules`, `applyQuaScriptTextEdits`, `createFullDocumentEdit`, `createMinimalTextEdit`, `summarizeQuaScriptDiagnostics`.
- **Script localization overlays**: `extractQuaScriptLocalizableUnits`, `createQuaScriptLocaleSkeleton`, `createQuaScriptLocaleSyncState`, `syncQuaScriptLocale`, `applyQuaScriptLocaleOverlay`, `compileLocalizedQuaScriptModuleToTs`, `compileLocalizedQuaScriptModuleToTsAsync`.
- **Decorator mapping resolution**: `DEFAULT_DECORATOR_MAPPINGS`, `mergeDecoratorMappings`, `collectDecoratorImportSources`, `collectImportedDecoratorMappings`, `resolveBaseDecoratorMappings`, `resolveDecoratorMappingsForModuleSource`, `resolveDecoratorMappingsForProgram`, `loadPackageDecoratorMappingsSync`, `loadProjectDecoratorMappings`, `loadProjectDecoratorCompilers`.

---

## `@quajs/quack`

- **Subpath exports**: `.`, `./plugins`, `./project`, `./qpk-reader`; **CLI command**: `quack`
- **See also**: [Quack bundler reference README](/docs/en/reference/quack) · [Project configuration guide](/docs/en/guides/project-config)

### Asset Bundling and Patching (`.`)

| Symbol | Key methods / Responsibility |
| --- | --- |
| `defineConfig(config: QuackConfig)` | Typed configuration helper for `quack.config.ts` |
| `QuackBundler` | `bundle(manifestName?)`, `bundleWorkspace(bundleName?)`, `bundleWorkspaceBundle(def, wsConfig)`, `getConfig()`, `addPlugin(plugin)`, `removePlugin(name)` |
| `QPKBundler` / `ZipBundler` / `WorkspaceManager` / `PatchGenerator` / `VersionManager` | Binary QPK packaging, ZIP packaging, multi-bundle workspaces, incremental diff patches, and version comparisons |
| `buildLocalePack(options)` | Builds standalone locale pack Runtime QPKs |
| Effects on raw recordings | `processAudioEffects`, `processAudioFile`, `defineAudioProcessor`, `AUDIO_EFFECTS_CONFIG_FILE`; CLI `quack audio process` and `quack audio effects` ([guide](/docs/en/reference/quack#sound-effects-on-raw-files)) |
| Media and analysis helpers | `AssetDetector`, `MediaMetadataExtractor`, `MetadataGenerator`, `EncryptionManager`, `PluginManager` |
| QPK signing, in-memory builder, and Host SDK | `readQpkBundle`, `readQpkSummary`, `readQpkBuffer`, `readQpkBufferSummary`, `buildRuntimePackageBuffer`, `validateRuntimePackage`, `buildHostSdkArtifact`, `generateP384KeyPair`, `signQpkFile`, `verifyQpkFile`, `verifyQpkBuffer`, `signRuntimePackageManifest`, `verifyRuntimePackageSignature`, `QUA_RUNTIME_SIGNATURE_ALGORITHM` (`ecdsa-p384-sha384`), `createRuntimePackageSignaturePayload`, `stripRuntimePackageSignature`, `canonicalJson`, `base64UrlEncode` / `base64UrlDecode`, `readKeyFile` |

### Multi-Target Project Builds and Isolation Checks (`./project` and `.`)

- **Project config loading and diagnostics**: `findQuaProjectConfigFile`, `loadQuaProjectConfig`, `tryLoadQuaProjectConfig`, `validateQuaProjectConfig`, `normalizeQuaProjectConfig`, `doctorQuaProjectConfig`, `createQuaHostCompatibility`.
- **Multi-target production builds**: `buildQuaProjectProduction`, `buildQuaProjectCocosWorkspace`, `buildQuaProjectGodotWorkspace`, `buildQuaProjectUnityWorkspace`, `buildQuaProjectEmbeddedModule`, `syncQuaProjectCocos`.
- **Target manifests and isolation assertions**: `createQuaProjectWebRuntimeConfig`, `createQuaProjectWebManifest`, `createQuaProjectWebAssets`, `createQuaProjectAssetTargets`, `mergeQuaProjectAssetTargets`, `createQuaProjectNativeAssetTarget`, `createQuaProjectNativeArtifactPlans`, `createQuaProjectNativeTargetBundleManifest`, `emitQuaProjectNativeTargetBundleManifest`, `emitQuaTargetBundleManifest`, `normalizeQuaProjectNativeBuildConfig`, `normalizeQuaProjectNativeCargoFeatures`, `hasQuaProjectNativeCargoFeature`, `assertLoadedQuackPluginTargetIsolation`, `assertQuackPluginReferencesTargetIsolation`, `assertQuackPluginSpecifiersTargetIsolation`, `assertQuackTargetPluginManifestIsolation`, `targetFromAssetPlatform`.

### Built-in Plugins and QPK Reader Subpaths

- **`@quajs/quack/plugins`**: `QuackPlugin`, `EncryptionPlugin`, `AssetPipelinePlugin`, `BundleAnalyzerPlugin`, `ImageOptimizationPlugin`, `QuaAudioPlugin`, `QuaLixPlugin`, `packAudioAssetsIntoSolidBank`, `packVideoAssetsWithQuaLix`, `transcodeAudioBufferToQaa`, `transcodeVideoBufferToQlx`, `AESEncryptionPlugin`, `MultiLayerEncryptionPlugin`, `SimpleRotationPlugin`.
- **`@quajs/quack/qpk-reader`**: `readQpkSummary`, `readQpkBundle`, `readQpkEntries`, `readQpkBuffer`, `readQpkBufferSummary` (side-effect-free QPK header and entry inspection for build checks, inspectors, and in-memory pipelines).

---

## `@quajs/audio-effects`

- **Subpath exports**: `.`, `./processor`
- **See also**: [Audio effects and presets README](/docs/en/reference/audio-effects) · [Quack effects on raw files](/docs/en/reference/quack#sound-effects-on-raw-files)
- **Presets, validation, and JSON Schema (`.`)**: `AUDIO_EFFECT_PRESETS`, `AUDIO_LIVE_EFFECT_PRESETS`, `AUDIO_EFFECT_STEP_RANGES`, `normalizeAudioEffect(effect)`, `normalizeAudioLiveEffect(effect)`, and `createAudioEffectsSchema()` (browser-safe JSON Schema generator for `audio.effects.yaml` completions and validation).
- **DSP effect chain (`./processor`)**: `createAudioEffectChain(steps, options?)`, the shared audio effect processor used by both offline file rendering and live runtime tracks.

---

## `@quajs/generative`

- **Subpath exports**: `.`
- **See also**: [Generative ACP/MCP pipeline README](/docs/en/reference/generative) · [Runtime QPK packages](/docs/en/guides/runtime-packages)
- Standardized **ACP + MCP** orchestration, in-memory verification, and cross-version migration service for generative Runtime QPKs, supporting both server-side and zero-source-disclosure player-side runs.
- **Key exports**:
  - **Context extraction and verification**: `extractGenerativeContext(engine, options?)` (`disclosurePolicy: 'full' | 'player-safe'`), `verifyDraftInMemory(draft, options?)` (five-stage offline verifier), `validateUiSurfaceForWgpu(projection)`.
  - **ACP client and workspace gatekeeper**: `AcpJsonRpcClient`, `AcpResponseError`, `AcpTurnTimeoutError`, `createScopedWorkspaceFsGatekeeper(rootDir)`.
  - **MCP server**: `QuaGenerativeMcpServer`, `QUA_MCP_TOOL_DEFINITIONS` (`qua_inspect_context`, `qua_validate_draft`, `qua_generate_asset`, `qua_finalize_package`).
  - **Signers**: `createLocalDeviceP384Signer` (local P-384 device signing), `createRemoteAttestationSigner` (remote attestation signing service).
  - **Orchestration and DAG migration**: `createAcpGenerativeOrchestrator(options)` (`generatePackage`, `migrateRuntimePackage`, `migratePackageGraph`). It accepts `turnTimeoutMs` (30 minutes by default, `0` for no limit) and `onPermissionRequest`. Agent failures resolve with `ok: false`, and `workspaceRoot` is set when the draft workspace was kept. Migration keeps every asset except code and stylesheets, and the previous priority, activation mode and content mode.

---

## `@quajs/vite-plugin`

- **Subpath exports**: `.`
- **See also**: [Vite integration README](/docs/en/reference/vite)

```ts
import { defineConfig } from 'vite';
import quaEngine from '@quajs/vite-plugin';

export default defineConfig({
  plugins: [
    quaEngine({
      projectConfig: { enabled: true },
      scriptCompiler: { enabled: true },
      pluginDiscovery: { enabled: true },
      assetBundling: { enabled: true }
    })
  ]
});
```

- **Main entry**: `quaEngine(options?: QuaEngineVitePluginOptions): PluginOption[]` (also the default export).
- **Composable sub-plugins**: `projectConfigPlugin`, `quaScriptCompilerPlugin`, `quaEnginePlugin`, `quackPlugin`, `webSecurityPlugin`, and helper `flattenPluginOptions`.
- **Options (`QuaEngineVitePluginOptions`)**: `projectConfig`, `scriptCompiler`, `pluginDiscovery`, `assetBundling`, `vitePlugins`, `webSecurity`, `devServer`.

---

## `@quajs/project-inspector`

- **Subpath exports**: `.`
- Built for editors, CI, and static analysis to inspect a QuaEngine project's story tree, Runtime QPK dependency graph, package health, and asset lineage.
- **Key exports**:
  - `QuaProjectInspector` / `createQuaProjectInspector(options: QuaProjectInspectorOptions)`
  - Script story analysis: `collectQuaScriptStoryDiagnostics`, `getQuaScriptStoryDefinitions`, `getQuaScriptStoryTargetCompletions`
  - Snapshot types: `QuaProjectInspectorSnapshot`, `QuaStoryTreeSnapshot`, `QuaRuntimePackageGraphSnapshot`, `QuaPackageHealthReportSnapshot`, `QuaAssetLineageSnapshot`, `QuaInspectorRisk`.

---

## `@quajs/language-server`

- **Subpath exports**: `.`, `./server` (stdio LSP server), `./editor` (Monaco / Shiki / TextMate integration); **CLI command**: `qua-language-server`
- **See also**: [QuaScript language server README](/docs/en/reference/language-server)
- **Core analysis and LSP features (`.`)**: `analyzeQuaScript`, `lintQuaScript`, `formatQuaScriptDocumentEdits`, `getQuaScriptCompletions`, `getQuaScriptHover`, `getQuaScriptDefinitions`, `getQuaScriptCodeActions`, `getQuaScriptSignatureHelp`, `createQuaScriptVirtualTypeScript`, `createQuaScriptVirtualDocument`, `mapSourceOffsetToVirtualOffset`, `mapVirtualOffsetToSourceOffset`, `mapVirtualRangeToSourceRange`, `checkTypeScriptProject`, `QuaScriptTypeScriptSession`, `uriToFilePath`.
- **Editor highlighting and completions (`./editor`)**: `QUASCRIPT_LANGUAGE_ID`, `QUASCRIPT_LANGUAGE_ALIASES`, `QUASCRIPT_FILE_EXTENSIONS`, `QUASCRIPT_MIME_TYPES`, `quascriptMonacoLanguageConfiguration`, `quascriptMonarchLanguage`, `quascriptTextMateGrammar`, `quascriptShikiLanguage`, `quascriptSnippetCompletions`, `createQuaScriptMonacoSnippetCompletionItems`, `registerQuaScriptMonacoLanguage`.

---

## `create-qua-game`

- **Subpath exports**: `.`; **CLI command**: `create-qua-game`
- **See also**: [Project scaffolding CLI README](/docs/en/reference/create-qua-game)
- **Programmatic API**: `createQuaGame`, `scaffoldProject`, `createTemplateVariables`, `inferProjectName`, `normalizeProjectName`, `detectPackageManager`, `getInstallCommand`, `getRunScriptCommand`, `isPackageManager`, `DEFAULT_TEMPLATE_NAME`, `getTemplate`, `listTemplates`.

---

## Shared Utilities and Logger

### `@quajs/utils` (`packages/utils/common`)

| Category | Exported functions |
| --- | --- |
| **Collections and objects** | `chunk`, `compact`, `difference`, `findIndex`, `findLastIndex`, `flattenArray`, `groupBy`, `intersection`, `partition`, `sample`, `sampleSize`, `shuffle`, `sortBy`, `union`, `uniq`, `uniqBy`; `deepClone`, `deepMerge`, `isPlainObject`, `omit`, `pick`, `hasPath`, `getPath`, `setPath`, `flatten`, `unflatten` |
| **Functions and IDs** | `debounce`, `throttle`, `once`, `memoize`, `curry`, `pipe`, `compose`, `partial`, `negate`, `retry`; `generateId`, `generateUUID`, `generateNanoId`, `generateTimestampId`, `generateShortId`, `generateSecureId` |
| **Strings and dates** | `capitalize`, `camelCase`, `kebabCase`, `snakeCase`, `pascalCase`, `truncate`, `slugify`, `escapeHtml`, `unescapeHtml`, `padStart`, `padEnd`; `formatDate`, `parseDate`, `addDays`/`addMonths`/`addYears`, `startOf*`/`endOf*`, `diffInDays`/`diffInHours`/`diffInMinutes`, `isAfter`/`isBefore`/`isSameDay`, `isWeekend`, `isLeapYear`, `getDaysInMonth` |
| **Types, validation, semver, and safety** | `assertType`, `coerce`, `getType`, `isArray`, `isEqual`, `isEmpty`, `isNil`, `isPromise`, etc.; `isEmail`, `isUrl`, `isUUID`, `isHexColor`, `isJSON`, `isBase64`, `validateRange`, `validateLength`; `isValidSemverVersion`, `parseSemverVersion`, `compareSemverVersions`, `isSemverAtLeast`; `DEFAULT_FORBIDDEN_CODE_ASSET_EXTENSIONS`, `isForbiddenCodeAsset`, `isUnsafePackageAssetReference` |

### `@quajs/logger` (`packages/utils/logger`)

- **Key exports**: `createLogger`, `getPackageLogger`, `setGlobalLogLevel`, `clearLoggerCache`, `Logger`, `LogLevel` (plus types `LogEntry`, `LoggerConfig`, `LoggerInstance`).
