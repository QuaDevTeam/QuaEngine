---
title: "编译、打包与工具链 API"
description: "@quajs/script-compiler、@quajs/quack、@quajs/audio-effects、@quajs/generative、@quajs/vite-plugin、@quajs/project-inspector、@quajs/language-server、create-qua-game 与工具库参考。"
order: 5
---

QuaEngine 的编译与工具链包涵盖剧本编译、多目标资源与项目打包、Vite 开发集成、项目静态检查、语言服务及通用工具库。

---

## `@quajs/script-compiler`

- **子路径导出**：`.`；**CLI 命令**：`qua-script`
- **补充阅读**：[QuaScript 语法与编译器 README](/docs/reference/quascript)

### 编译入口

```ts
import { compileQuaScriptModuleToTsAsync } from '@quajs/script-compiler';

const tsCode = await compileQuaScriptModuleToTsAsync(source, {
  projectRoot: process.cwd(),
  autoCollectDecorators: true
});
```

| 函数 / 类 | 签名与核心方法 | 说明 |
| --- | --- | --- |
| `compileQuaScript` / `compileQuaScriptAsync` | `(source, options?) => string \| Promise<string>` | 将内联或脚本片段编译为可执行 JS/TS 代码；`options` 支持 `autoCollectDecorators`、`decoratorMappings`、`projectRoot`、`hotReload`、`decoratorCompilers`、`moduleId`（步骤 ID 以此名称开头） |
| `compileQuaScriptModuleToTs` / `compileQuaScriptModuleToTsAsync` | `(source, options?) => string \| Promise<string>` | 将独立 `.qs` 模块（含 `<script lang="ts">` 与 `Scope` 声明）编译为带完整类型的 TypeScript 模块 |
| `QuaScriptParser` | `parse(source): ParsedQuaScript`、`static scanTemplateText(text)` | 词法与语法解析器 |
| `QuaScriptTransformer` | `registerDecoratorCompilers`、`transformSource`、`transformSourceWithMap`、`transformModuleSource`、`transformModuleSourceWithMap`、`transformParsedModuleSource` | 将 AST 转换为带 Source Map 的运行时步骤代码 |
| `PluginAwareQuaScriptTransformer` | `createPluginAwareTransformer`、`createPluginAwareTransformerAsync` | 自动加载 `@quajs/plugin-discovery` 发现的插件装饰器编译器 |
| `HotReloadAwareTransformer` & `HotReloadManager` | `createHotReloadAwareTransformer`、`getHotReloadManager`、`resetHotReloadManager` | 开发期保留当前执行点的剧本热更新支持 |
| `quaScriptPlugin(options?)` | Vite 插件工厂 | 将 `.qs` 编译单独接入 Vite（完整项目建议使用 `@quajs/vite-plugin`） |

### 格式化、Lint、大纲与本地化工具

- **配置与文档解析**：`DEFAULT_QUASCRIPT_TOOLING_CONFIG`、`loadQuaScriptToolingConfig`、`mergeQuaScriptToolingConfig`、`resolveQuaScriptDecoratorCompileOptions`、`fileMatchesQuaScriptConfig`、`resolveQuaScriptFiles`、`parseQuaScriptDocument`、`extractQuaScriptStoryDeclaration`、`collectQuaScriptOutline`、`generateQuaScriptModuleDeclaration`、`createLineStarts`、`positionAt`、`rangeFromOffsets`。
- **格式化与静态检查**：`formatQuaScript`、`formatQuaScriptDocument`、`formatQuaScriptWithEdits`、`lintQuaScriptSource`、`collectQuaScriptStyleDiagnostics`、`getQuaScriptFixAllEdits`、`QUASCRIPT_STYLE_RULES`、`applyQuaScriptLintRules`、`applyQuaScriptTextEdits`、`createFullDocumentEdit`、`createMinimalTextEdit`、`summarizeQuaScriptDiagnostics`。
- **剧本多语言叠加**：`extractQuaScriptLocalizableUnits`、`createQuaScriptLocaleSkeleton`、`createQuaScriptLocaleSyncState`、`syncQuaScriptLocale`、`applyQuaScriptLocaleOverlay`、`compileLocalizedQuaScriptModuleToTs`、`compileLocalizedQuaScriptModuleToTsAsync`。
- **装饰器映射解析**：`DEFAULT_DECORATOR_MAPPINGS`、`mergeDecoratorMappings`、`collectDecoratorImportSources`、`collectImportedDecoratorMappings`、`resolveBaseDecoratorMappings`、`resolveDecoratorMappingsForModuleSource`、`resolveDecoratorMappingsForProgram`、`loadPackageDecoratorMappingsSync`、`loadProjectDecoratorMappings`、`loadProjectDecoratorCompilers`。

---

## `@quajs/quack`

- **子路径导出**：`.`、`./plugins`、`./project`、`./qpk-reader`；**CLI 命令**：`quack`
- **补充阅读**：[Quack 打包参考 README](/docs/reference/quack) · [项目配置指南](/docs/guides/project-config)

### 资源打包与补丁（`.`）

| 符号 | 核心方法 / 职责 |
| --- | --- |
| `defineConfig(config: QuackConfig)` | `quack.config.ts` 类型化配置辅助函数 |
| `QuackBundler` | `bundle(manifestName?)`、`bundleWorkspace(bundleName?)`、`bundleWorkspaceBundle(def, wsConfig)`、`getConfig()`、`addPlugin(plugin)`、`removePlugin(name)` |
| `QPKBundler` / `ZipBundler` / `WorkspaceManager` / `PatchGenerator` / `VersionManager` | QPK 二进制封包、ZIP 封包、多包工作区管理、增量差分补丁生成与版本对比 |
| `buildLocalePack(options)` | 构建独立语言包 Runtime QPK |
| 原始录音音效 | `processAudioEffects`、`processAudioFile`、`defineAudioProcessor`、`AUDIO_EFFECTS_CONFIG_FILE`；CLI `quack audio process` 与 `quack audio effects`（[使用说明](/docs/reference/quack#为原始录音添加音效)） |
| 媒体与分析工具 | `AssetDetector`、`MediaMetadataExtractor`、`MetadataGenerator`、`EncryptionManager`、`PluginManager` |
| QPK 签名、内存构建与 Host SDK | `readQpkBundle`、`readQpkSummary`、`readQpkBuffer`、`readQpkBufferSummary`、`buildRuntimePackageBuffer`、`validateRuntimePackage`、`buildHostSdkArtifact`、`generateP384KeyPair`、`signQpkFile`、`verifyQpkFile`、`verifyQpkBuffer`、`signRuntimePackageManifest`、`verifyRuntimePackageSignature`、`QUA_RUNTIME_SIGNATURE_ALGORITHM`（`ecdsa-p384-sha384`）、`createRuntimePackageSignaturePayload`、`stripRuntimePackageSignature`、`canonicalJson`、`base64UrlEncode` / `base64UrlDecode`、`readKeyFile` |

### 多目标项目构建与隔离校验（`./project` 与 `.`）

- **项目配置加载与诊断**：`findQuaProjectConfigFile`、`loadQuaProjectConfig`、`tryLoadQuaProjectConfig`、`validateQuaProjectConfig`、`normalizeQuaProjectConfig`、`doctorQuaProjectConfig`、`createQuaHostCompatibility`。
- **多目标生产构建**：`buildQuaProjectProduction`、`buildQuaProjectCocosWorkspace`、`buildQuaProjectGodotWorkspace`、`buildQuaProjectUnityWorkspace`、`buildQuaProjectEmbeddedModule`、`syncQuaProjectCocos`。
- **目标清单与隔离断言**：`createQuaProjectWebRuntimeConfig`、`createQuaProjectWebManifest`、`createQuaProjectWebAssets`、`createQuaProjectAssetTargets`、`mergeQuaProjectAssetTargets`、`createQuaProjectNativeAssetTarget`、`createQuaProjectNativeArtifactPlans`、`createQuaProjectNativeTargetBundleManifest`、`emitQuaProjectNativeTargetBundleManifest`、`emitQuaTargetBundleManifest`、`normalizeQuaProjectNativeBuildConfig`、`normalizeQuaProjectNativeCargoFeatures`、`hasQuaProjectNativeCargoFeature`、`assertLoadedQuackPluginTargetIsolation`、`assertQuackPluginReferencesTargetIsolation`、`assertQuackPluginSpecifiersTargetIsolation`、`assertQuackTargetPluginManifestIsolation`、`targetFromAssetPlatform`。

### 内置插件与 QPK 读取子路径

- **`@quajs/quack/plugins`**：`QuackPlugin`、`EncryptionPlugin`、`AssetPipelinePlugin`、`BundleAnalyzerPlugin`、`ImageOptimizationPlugin`、`QuaAudioPlugin`、`QuaLixPlugin`、`packAudioAssetsIntoSolidBank`、`packVideoAssetsWithQuaLix`、`transcodeAudioBufferToQaa`、`transcodeVideoBufferToQlx`、`AESEncryptionPlugin`、`MultiLayerEncryptionPlugin`、`SimpleRotationPlugin`。
- **`@quajs/quack/qpk-reader`**：`readQpkSummary`、`readQpkBundle`、`readQpkEntries`、`readQpkBuffer`、`readQpkBufferSummary`（供构建验证、检查器与内存管线无副作用读取 QPK 内容与头信息）。

---

## `@quajs/audio-effects`

- **子路径导出**：`.`、`./processor`
- **补充阅读**：[音频效果与预设 README](/docs/reference/audio-effects) · [Quack 原始录音音效](/docs/reference/quack#为原始录音添加音效)
- **预设、校验与 JSON Schema（`.`）**：`AUDIO_EFFECT_PRESETS`、`AUDIO_LIVE_EFFECT_PRESETS`、`AUDIO_EFFECT_STEP_RANGES`、`normalizeAudioEffect(effect)`、`normalizeAudioLiveEffect(effect)`、`createAudioEffectsSchema()`（生成 `audio.effects.yaml` 的 JSON Schema，可在浏览器与编辑器中直接运行，用于配置补全与静态校验）。
- **DSP 处理链（`./processor`）**：`createAudioEffectChain(steps, options?)`，为构建期录音离线渲染与运行时音轨实时音效提供同一套音频处理链。

---

## `@quajs/generative`

- **子路径导出**：`.`
- **补充阅读**：[Generative ACP/MCP 生成服务 README](/docs/reference/generative) · [追加章节与 Runtime QPK](/docs/guides/runtime-packages)
- 面向生成式 Runtime QPK 的标准化 **ACP + MCP** 编排、内存验证与跨版本迁移服务包，支持服务端与玩家侧零源码披露运行。
- **核心导出**：
  - **上下文提取与内存验证**：`extractGenerativeContext(engine, options?)`（支持 `disclosurePolicy: 'full' | 'player-safe'`）、`verifyDraftInMemory(draft, options?)`（5 阶段离线验证）、`validateUiSurfaceForWgpu(projection)`。
  - **ACP 客户端与工作区门禁**：`AcpJsonRpcClient`、`AcpResponseError`、`AcpTurnTimeoutError`、`createScopedWorkspaceFsGatekeeper(rootDir)`。
  - **MCP Server**：`QuaGenerativeMcpServer`、`QUA_MCP_TOOL_DEFINITIONS`（`qua_inspect_context`、`qua_validate_draft`、`qua_generate_asset`、`qua_finalize_package`）。
  - **签名器**：`createLocalDeviceP384Signer`（本地设备 P-384 签名）、`createRemoteAttestationSigner`（远程签名服务证明）。
  - **编排与拓扑迁移**：`createAcpGenerativeOrchestrator(options)`（`generatePackage`、`migrateRuntimePackage`、`migratePackageGraph`）。支持 `turnTimeoutMs`（默认 30 分钟，`0` 表示不限时）与 `onPermissionRequest`。Agent 失败时返回 `ok: false`；保留了草稿工作区时会提供 `workspaceRoot`。迁移会保留代码与样式表以外的全部资源，以及原有的优先级、激活模式和内容模式。

---

## `@quajs/vite-plugin`

- **子路径导出**：`.`
- **补充阅读**：[Vite 集成 README](/docs/reference/vite)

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

- **主入口**：`quaEngine(options?: QuaEngineVitePluginOptions): PluginOption[]`（同时作为默认导出）。
- **可独立组合的子插件**：`projectConfigPlugin`、`quaScriptCompilerPlugin`、`quaEnginePlugin`、`quackPlugin`、`webSecurityPlugin`，以及辅助函数 `flattenPluginOptions`。
- **配置项 `QuaEngineVitePluginOptions`**：`projectConfig`、`scriptCompiler`、`pluginDiscovery`、`assetBundling`、`vitePlugins`、`webSecurity`、`devServer`。

---

## `@quajs/project-inspector`

- **子路径导出**：`.`
- 供编辑器、CI 与静态分析使用，用于采集 QuaEngine 项目的故事树、Runtime QPK 依赖图、包健康度与资源血缘。
- **核心导出**：
  - `QuaProjectInspector` / `createQuaProjectInspector(options: QuaProjectInspectorOptions)`
  - 剧本故事分析：`collectQuaScriptStoryDiagnostics`、`getQuaScriptStoryDefinitions`、`getQuaScriptStoryTargetCompletions`
  - 快照类型：`QuaProjectInspectorSnapshot`、`QuaStoryTreeSnapshot`、`QuaRuntimePackageGraphSnapshot`、`QuaPackageHealthReportSnapshot`、`QuaAssetLineageSnapshot`、`QuaInspectorRisk`。

---

## `@quajs/language-server`

- **子路径导出**：`.`、`./server`（stdio LSP 服务端）、`./editor`（Monaco / Shiki / TextMate 集成）；**CLI 命令**：`qua-language-server`
- **补充阅读**：[QuaScript 语言服务 README](/docs/reference/language-server)
- **核心分析与 LSP 能力（`.`）**：`analyzeQuaScript`、`lintQuaScript`、`formatQuaScriptDocumentEdits`、`getQuaScriptCompletions`、`getQuaScriptHover`、`getQuaScriptDefinitions`、`getQuaScriptCodeActions`、`getQuaScriptSignatureHelp`、`createQuaScriptVirtualTypeScript`、`createQuaScriptVirtualDocument`、`mapSourceOffsetToVirtualOffset`、`mapVirtualOffsetToSourceOffset`、`mapVirtualRangeToSourceRange`、`checkTypeScriptProject`、`QuaScriptTypeScriptSession`、`uriToFilePath`。
- **编辑器高亮与补全（`./editor`）**：`QUASCRIPT_LANGUAGE_ID`、`QUASCRIPT_LANGUAGE_ALIASES`、`QUASCRIPT_FILE_EXTENSIONS`、`QUASCRIPT_MIME_TYPES`、`quascriptMonacoLanguageConfiguration`、`quascriptMonarchLanguage`、`quascriptTextMateGrammar`、`quascriptShikiLanguage`、`quascriptSnippetCompletions`、`createQuaScriptMonacoSnippetCompletionItems`、`registerQuaScriptMonacoLanguage`。

---

## `create-qua-game`

- **子路径导出**：`.`；**CLI 命令**：`create-qua-game`
- **补充阅读**：[项目脚手架 README](/docs/reference/create-qua-game)
- **编程接口**：`createQuaGame`、`scaffoldProject`、`createTemplateVariables`、`inferProjectName`、`normalizeProjectName`、`detectPackageManager`、`getInstallCommand`、`getRunScriptCommand`、`isPackageManager`、`DEFAULT_TEMPLATE_NAME`、`getTemplate`、`listTemplates`。

---

## 通用工具与日志库

### `@quajs/utils`（`packages/utils/common`）

| 分类 | 导出函数 |
| --- | --- |
| **集合与对象** | `chunk`、`compact`、`difference`、`findIndex`、`findLastIndex`、`flattenArray`、`groupBy`、`intersection`、`partition`、`sample`、`sampleSize`、`shuffle`、`sortBy`、`union`、`uniq`、`uniqBy`；`deepClone`、`deepMerge`、`isPlainObject`、`omit`、`pick`、`hasPath`、`getPath`、`setPath`、`flatten`、`unflatten` |
| **函数与 ID** | `debounce`、`throttle`、`once`、`memoize`、`curry`、`pipe`、`compose`、`partial`、`negate`、`retry`；`generateId`、`generateUUID`、`generateNanoId`、`generateTimestampId`、`generateShortId`、`generateSecureId` |
| **字符串与日期** | `capitalize`、`camelCase`、`kebabCase`、`snakeCase`、`pascalCase`、`truncate`、`slugify`、`escapeHtml`、`unescapeHtml`、`padStart`、`padEnd`；`formatDate`、`parseDate`、`addDays`/`addMonths`/`addYears`、`startOf*`/`endOf*`、`diffInDays`/`diffInHours`/`diffInMinutes`、`isAfter`/`isBefore`/`isSameDay`、`isWeekend`、`isLeapYear`、`getDaysInMonth` |
| **类型、校验、版本与安全** | `assertType`、`coerce`、`getType`、`isArray`、`isEqual`、`isEmpty`、`isNil`、`isPromise` 等；`isEmail`、`isUrl`、`isUUID`、`isHexColor`、`isJSON`、`isBase64`、`validateRange`、`validateLength`；`isValidSemverVersion`、`parseSemverVersion`、`compareSemverVersions`、`isSemverAtLeast`；`DEFAULT_FORBIDDEN_CODE_ASSET_EXTENSIONS`、`isForbiddenCodeAsset`、`isUnsafePackageAssetReference` |

### `@quajs/logger`（`packages/utils/logger`）

- **核心导出**：`createLogger`、`getPackageLogger`、`setGlobalLogLevel`、`clearLoggerCache`、`Logger`、`LogLevel`（及类型 `LogEntry`、`LoggerConfig`、`LoggerInstance`）。
