import type {
  DraftDiagnostic,
  DryRunVerificationResult,
  RuntimePackageDraft,
  VerifyDraftOptions,
} from './types'
import { basename, dirname } from 'node:path'
import { buildRuntimePackageBuffer, HermesSdkError } from '@quajs/quack'
import { analyzeQssSource } from '@quajs/quaui/runtime'
import ts from 'typescript'
import { runIsolatedDryRun } from './dry-run-isolate'
import { scanModuleImports } from './module-imports'

export { validateUiSurfaceForWgpu } from './surface-validation'

/**
 * Full 5-stage in-memory verification of a generative runtime package draft:
 * 1. Static TypeScript check against Host SDK + upstream `.d.ts` contracts
 * 2. Static QSS analysis via QuaUI `analyzeQssSource`
 * 3. Project custom validation hooks (`ProjectValidationHook[]`)
 * 4. In-memory Quack build & gatekeeper (`buildRuntimePackageBuffer`)
 * 5. Headless `QuaEngine` Dry-Run (mount upstream -> activate/upgrade -> render every `uiSurface` -> wgpu validate -> probe callbacks -> Save/Load/Rollback -> run every script step and scene -> unload)
 */
export async function verifyDraftInMemory(
  draft: RuntimePackageDraft,
  options: VerifyDraftOptions = {},
): Promise<DryRunVerificationResult> {
  const diagnostics: DraftDiagnostic[] = []
  const unverified = {
    surfacesTested: [],
    scriptsTested: [],
    scenesTested: [],
    callbacksProbed: 0,
    saveLoadVerified: false,
    rollbackVerified: false,
    upgradeVerified: false,
  }

  // Drafts can come from an agent as plain JSON.
  const malformed = findMalformedFiles(draft)
  if (malformed.length > 0)
    return { ok: false, diagnostics: malformed, ...unverified }

  // Stage 1: Static TypeScript check in virtual filesystem
  if (!options.skipStaticTypecheck) {
    diagnostics.push(...runVirtualTypecheck(draft, options))
  }

  // Stage 2: Static QSS validation
  for (const [filePath, rawContent] of Object.entries(draft.files || {})) {
    if (!filePath.toLowerCase().endsWith('.qss'))
      continue
    const text = typeof rawContent === 'string' ? rawContent : new TextDecoder().decode(rawContent)
    try {
      const analysis = analyzeQssSource(text)
      for (const qssDiag of analysis.diagnostics || []) {
        if (qssDiag.severity === 'info')
          continue
        diagnostics.push({
          stage: 'static-qss',
          severity: qssDiag.severity === 'error' ? 'error' : 'warning',
          code: qssDiag.code || 'invalid-qss',
          file: filePath,
          line: qssDiag.range ? qssDiag.range.start.line + 1 : undefined,
          column: qssDiag.range ? qssDiag.range.start.character + 1 : undefined,
          message: qssDiag.message,
        })
      }
    }
    catch (error) {
      diagnostics.push({
        stage: 'static-qss',
        severity: 'error',
        code: 'invalid-qss',
        file: filePath,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Stage 3: Project custom validation hooks
  for (const hook of options.validationHooks || []) {
    try {
      const hookDiagnostics = await hook.validateDraft(draft, options.context)
      diagnostics.push(...hookDiagnostics)
    }
    catch (error) {
      diagnostics.push({
        stage: 'project-hook',
        severity: 'error',
        code: `hook-${hook.id}-failed`,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (diagnostics.some(d => d.severity === 'error')) {
    return { ok: false, diagnostics, ...unverified }
  }

  // Stage 4: In-memory QPK build & Quack gatekeeper
  let built
  try {
    built = await buildRuntimePackageBuffer({
      ...draft,
      // The host decides what its decorators mean, so its contract wins over the draft's mappings.
      baseDecorators: {
        ...draft.baseDecorators,
        ...Object.fromEntries((options.hostSdk?.quascriptDecorators || []).map(decorator => [
          decorator.name.replace(/^@/, ''),
          { function: decorator.helper, module: decorator.module },
        ])),
      },
      signing: undefined,
      hermesAot: options.hermesAot,
      baseAssetPaths: options.baseAssetPaths ?? draft.baseAssetPaths,
      validate: true,
    })
    for (const diag of built.validation.diagnostics) {
      diagnostics.push({
        stage: 'static-guard',
        severity: diag.severity,
        code: diag.code,
        file: diag.assetName,
        message: diag.message,
      })
    }
  }
  catch (error) {
    // The host has to install the SDK. An agent cannot repair its draft to fix this.
    if (error instanceof HermesSdkError)
      throw error
    diagnostics.push({
      stage: 'build',
      severity: 'error',
      code: 'build-failed',
      message: error instanceof Error ? error.message : String(error),
    })
    return { ok: false, diagnostics, ...unverified }
  }

  const imports = scanModuleImports(built.runtimePackage, built.assets, draft, options)
  if (imports.diagnostics.length > 0)
    return { ok: false, diagnostics: [...diagnostics, ...imports.diagnostics], built, ...unverified }

  try {
    const result = await runIsolatedDryRun({
      manifest: built.runtimePackage,
      hostSdk: options.hostSdk && {
        gameVersion: options.hostSdk.gameVersion,
        engineContractVersion: options.hostSdk.engineContractVersion,
        hostContractVersion: options.hostSdk.hostContractVersion,
        pluginContracts: options.hostSdk.pluginContracts,
      },
      hostModules: imports.hostModules,
      probeCallbacks: options.probeCallbacks,
      storyInputs: options.storyInputs,
      upstreamPackageIds: options.upstreamQpkBuffers?.map(pkg => pkg.packageId),
      migrationTest: options.migrationTest && { seedScopes: options.migrationTest.seedScopes },
    }, {
      draft: built.buffer,
      upstream: options.upstreamQpkBuffers?.map(pkg => pkg.buffer) || [],
      previous: options.migrationTest?.previousQpkBuffer,
    })
    diagnostics.push(...result.diagnostics)
    if (result.upgradeVerified && options.migrationTest?.verifyScopes) {
      for (const message of await options.migrationTest.verifyScopes(result.migrationScopes)) {
        diagnostics.push({ stage: 'migration-upgrade', severity: 'error', code: 'migration-scope-assertion-failed', message })
        result.upgradeVerified = false
      }
    }
    const { migrationScopes: _scopes, ...checks } = result
    return { ...checks, built, diagnostics, ok: diagnostics.every(item => item.severity !== 'error') }
  }
  catch (error) {
    diagnostics.push({
      stage: 'dry-run',
      severity: 'error',
      code: 'dry-run-exception',
      message: error instanceof Error ? error.message : String(error),
    })
    return { ok: false, diagnostics, built, ...unverified }
  }
}

const VIRTUAL_AMBIENT_CORE_DTS = `
declare module '@quajs/quaui/jsx-runtime' {
  export const Fragment: unique symbol;
  export function jsx(type: any, props: any, key?: any): any;
  export function jsxs(type: any, props: any, key?: any): any;
  export namespace JSX {
    interface IntrinsicElements {
      [elemName: string]: any;
    }
    type Element = any;
  }
}
declare module '@quajs/quaui' {
  export const Fragment: unique symbol;
  export function quiElement(type: any, props?: any, ...children: any[]): any;
  export type QuiNode = any;
  export type QuiChildren = any;
  export function Panel(props?: any): any;
  export function Box(props?: any): any;
  export function Row(props?: any): any;
  export function Column(props?: any): any;
  export function Stack(props?: any): any;
  export function Grid(props?: any): any;
  export function Scroll(props?: any): any;
  export function Table(props?: any): any;
  export function TableRow(props?: any): any;
  export function TableCell(props?: any): any;
  export function SafeArea(props?: any): any;
  export function Layer(props?: any): any;
  export function Backdrop(props?: any): any;
  export function Divider(props?: any): any;
  export function Spacer(props?: any): any;
  export function Text(props?: any): any;
  export function RichText(props?: any): any;
  export function Span(props?: any): any;
  export function Image(props?: any): any;
  export function Button(props?: any): any;
  export function TextField(props?: any): any;
  export function TextArea(props?: any): any;
  export function Checkbox(props?: any): any;
  export function Radio(props?: any): any;
  export function Slider(props?: any): any;
  export function Switch(props?: any): any;
  export function Select(props?: any): any;
  export function Progress(props?: any): any;
  export function Label(props?: any): any;
  export function List(props?: any): any;
  export function ListItem(props?: any): any;
  export function VirtualList(props?: any): any;
  export function Dialog(props?: any): any;
  export function Drawer(props?: any): any;
  export function Popup(props?: any): any;
  export function Embed(props?: any): any;
}
declare module '@quajs/quaui/runtime' {
  export function createQuiActions(options?: string | { scope?: string }): any;
  export function compileQuiTsxProjection(root: any, options?: any): any;
  export function analyzeQssSource(source: string): any;
}
declare module '@quajs/plugin-ui-surface' {
  export function defineUiSurface<TProps extends Record<string, unknown> = Record<string, unknown>>(def: {
    id: string;
    surfaceKey?: string;
    watchScopes?: readonly string[];
    render: (ctx: {
      surfaceId: string;
      surfaceKey: string;
      packageId?: string;
      engine: any;
      props: Readonly<TProps>;
      locale: string;
      getScope: <T = unknown>(scopeId: string) => T | undefined;
      getScopeValue: <T = unknown>(scopeId: string, fallback: T) => T;
      renderSlot: (slotName: string, slotProps?: Record<string, unknown>) => any;
      close: () => Promise<void>;
      updateProps: (nextProps: Partial<TProps>) => Promise<void>;
    }) => any;
    qss?: string;
    slot?: string;
    slotTarget?: string;
    order?: number;
    modal?: boolean;
    hostMode?: 'document' | 'overlay' | 'stage-overlay' | 'embedded-stage';
    overlayStack?: boolean;
    zIndex?: number;
    overlayOptions?: Record<string, unknown>;
    onIntent?: (payload: any, ctx: any) => void | Promise<void>;
    onOpen?: (ctx: any) => void | Promise<void>;
    onClose?: (ctx: any) => void | Promise<void>;
  }): any;
  export function UiSlot(props: { id?: string, name?: string, props?: Record<string, unknown>, fallback?: any }): any;
  export function openUiSurfaceWithEngine(engine: any, surfaceId: string, props?: Record<string, unknown>, options?: Record<string, unknown>): Promise<void>;
  export function closeUiSurfaceWithEngine(engine: any, surfaceId: string, options?: Record<string, unknown>): Promise<void>;
  export function updateUiSurfaceWithEngine(engine: any, surfaceId: string, props?: Record<string, unknown>, options?: Record<string, unknown>): Promise<void>;
}
declare module '@quajs/engine' {
  export class BaseEnginePlugin {
    readonly name: string;
    readonly version?: string;
    init?(context: any): void | Promise<void>;
    destroy?(): void | Promise<void>;
    [key: string]: any;
  }
  export const LogicToRenderEvents: Record<string, string>;
  export const RenderToLogicEvents: Record<string, string>;
  export const EngineEvents: Record<string, string>;
  export type QuaEngineInterface = any;
  export type GameStep = any;
  export type StepContext = any;
  export type EnginePlugin = any;
  export function createGameStep(uuid: string, run: (ctx: any) => void | Promise<void>, metadata?: Record<string, unknown>): any;
}
declare module '@quajs/character' {
  export function speakWithEngine(engine: any, character: any, text: any, options?: any): Promise<void>;
  export function narrateWithEngine(engine: any, text: any, options?: any): Promise<void>;
  export function showWithEngine(engine: any, character: any, options?: any): Promise<void>;
  export function hideWithEngine(engine: any, character: any): Promise<void>;
  export function hideAllCharactersWithEngine(engine: any): Promise<void>;
  export function moveWithEngine(engine: any, character: any, position: any): Promise<void>;
  export function expressionWithEngine(engine: any, character: any, expression?: string): Promise<void>;
  export function spriteWithEngine(engine: any, character: any, sprite?: string): Promise<void>;
}
declare module '@quajs/plugin-story-graph' {
  export function setStoryMetadataWithEngine(engine: any, metadata: Record<string, unknown>): Promise<void>;
  export function emitStoryEventWithEngine(engine: any, event: string, payload?: unknown): Promise<void>;
}
`

function findMalformedFiles(draft: RuntimePackageDraft): DraftDiagnostic[] {
  const report = (message: string, file?: string): DraftDiagnostic => ({
    stage: 'build',
    severity: 'error',
    code: 'invalid-draft',
    ...(file !== undefined ? { file } : {}),
    message,
  })
  const files: unknown = draft.files ?? {}
  if (typeof files !== 'object' || Array.isArray(files))
    return [report('"files" must be an object that maps each path to its content.')]
  return Object.entries(files as object)
    .filter(([, content]) => typeof content !== 'string' && !(content instanceof Uint8Array))
    .map(([file]) => report(`The content of "${file}" must be a string or a Uint8Array.`, file))
}

function runVirtualTypecheck(
  draft: RuntimePackageDraft,
  options: VerifyDraftOptions,
): DraftDiagnostic[] {
  const virtualFiles = new Map<string, string>()
  const rootNames: string[] = []

  const coreDtsPath = '/__virtual__/qua-core.d.ts'
  virtualFiles.set(coreDtsPath, VIRTUAL_AMBIENT_CORE_DTS)
  rootNames.push(coreDtsPath)

  // Load Host SDK public declarations (zero game source!)
  for (const [declPath, content] of Object.entries(options.hostSdk?.declarations || {})) {
    const normalized = `/__virtual__/host-sdk/${declPath.replace(/^\/+/, '')}`
    virtualFiles.set(normalized, content)
    rootNames.push(normalized)
  }

  // Load upstream package `.d.ts` contracts (from context + explicit upstream buffers)
  for (const pkg of options.context?.mountedPackages || []) {
    if (pkg.typesDts) {
      const normalized = `/__virtual__/upstream/${pkg.packageId}/contract.d.ts`
      virtualFiles.set(normalized, pkg.typesDts)
      rootNames.push(normalized)
    }
  }
  for (const upstream of options.upstreamQpkBuffers || []) {
    if (upstream.typesDts) {
      const normalized = `/__virtual__/upstream/${upstream.packageId}/contract.d.ts`
      virtualFiles.set(normalized, upstream.typesDts)
      rootNames.push(normalized)
    }
  }
  for (const [declPath, content] of Object.entries(options.extraAmbientDts || {})) {
    const normalized = `/__virtual__/ambient/${declPath.replace(/^\/+/, '')}`
    virtualFiles.set(normalized, content)
    rootNames.push(normalized)
  }

  // Load draft TS / TSX files
  for (const [filePath, rawContent] of Object.entries(draft.files || {})) {
    const lower = filePath.toLowerCase()
    if (!lower.endsWith('.ts') && !lower.endsWith('.tsx'))
      continue
    const text = typeof rawContent === 'string' ? rawContent : new TextDecoder().decode(rawContent)
    const normalized = `/__virtual__/draft/${filePath.replace(/^\/+/, '')}`
    virtualFiles.set(normalized, text)
    rootNames.push(normalized)
  }

  if (rootNames.every(name => name.endsWith('.d.ts'))) {
    return []
  }

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@quajs/quaui',
    noEmit: true,
    types: [],
    skipLibCheck: true,
    esModuleInterop: true,
    strict: false,
    noImplicitAny: false,
    allowSyntheticDefaultImports: true,
  }

  const baseHost = ts.createCompilerHost(compilerOptions, true)
  const libDirectory = dirname(ts.getDefaultLibFilePath(compilerOptions))
  const isStandardLibrary = (name: string) => dirname(name) === libDirectory && /^lib(?:\.[a-z0-9]+)*\.d\.ts$/.test(basename(name))
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists(fileName) {
      if (virtualFiles.has(fileName))
        return true
      return isStandardLibrary(fileName) && baseHost.fileExists(fileName)
    },
    readFile(fileName) {
      if (virtualFiles.has(fileName))
        return virtualFiles.get(fileName)
      return isStandardLibrary(fileName) ? baseHost.readFile(fileName) : undefined
    },
    getSourceFile(fileName, languageVersion, onError) {
      const content = virtualFiles.get(fileName)
      if (content !== undefined) {
        return ts.createSourceFile(fileName, content, languageVersion, true)
      }
      return isStandardLibrary(fileName) ? baseHost.getSourceFile(fileName, languageVersion, onError) : undefined
    },
    resolveModuleNames(moduleNames, containingFile) {
      return moduleNames.map((specifier) => {
        if (specifier.startsWith('./') || specifier.startsWith('../')) {
          const baseDir = containingFile.slice(0, containingFile.lastIndexOf('/'))
          const resolvedBase = resolveVirtualRelative(baseDir, specifier)
          const stripped = resolvedBase.replace(/\.(?:js|mjs|cjs|ts|tsx)$/, '')
          for (const candidate of [resolvedBase, `${stripped}.ts`, `${stripped}.tsx`, `${stripped}.d.ts`]) {
            if (virtualFiles.has(candidate)) {
              return {
                resolvedFileName: candidate,
                extension: candidate.endsWith('.tsx') ? ts.Extension.Tsx : candidate.endsWith('.d.ts') ? ts.Extension.Dts : ts.Extension.Ts,
                isExternalLibraryImport: false,
              }
            }
          }
        }
        return undefined
      })
    },
    writeFile() {},
  }

  const program = ts.createProgram(rootNames, compilerOptions, host)
  const diagnostics: DraftDiagnostic[] = []
  for (const sourceFile of program.getSourceFiles()) {
    if (!sourceFile.fileName.startsWith('/__virtual__/draft/'))
      continue
    const fileDiagnostics = [
      ...program.getSyntacticDiagnostics(sourceFile),
      ...program.getSemanticDiagnostics(sourceFile),
    ]
    for (const diag of fileDiagnostics) {
      if (diag.category !== ts.DiagnosticCategory.Error)
        continue
      // Ignore TS2307 only for unresolved ambient third-party specifiers if not a relative import
      const msg = ts.flattenDiagnosticMessageText(diag.messageText, '\n')
      let line: number | undefined
      let column: number | undefined
      if (diag.file && diag.start !== undefined) {
        const pos = diag.file.getLineAndCharacterOfPosition(diag.start)
        line = pos.line + 1
        column = pos.character + 1
      }
      diagnostics.push({
        stage: 'static-ts',
        severity: 'error',
        code: `TS${diag.code}`,
        file: sourceFile.fileName.replace('/__virtual__/draft/', ''),
        line,
        column,
        message: msg,
      })
    }
  }

  return diagnostics
}

function resolveVirtualRelative(baseDir: string, specifier: string): string {
  const parts = baseDir.split('/').filter(Boolean)
  for (const segment of specifier.split('/')) {
    if (segment === '.' || segment === '')
      continue
    if (segment === '..') {
      parts.pop()
    }
    else {
      parts.push(segment)
    }
  }
  return `/${parts.join('/')}`
}
