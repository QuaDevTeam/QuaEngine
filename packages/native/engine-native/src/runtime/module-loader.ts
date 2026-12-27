import type {
  GameStep,
  RuntimeLoadedMigrationModule,
  RuntimeLoadedPluginModule,
  RuntimeLoadedSceneModule,
  RuntimeLoadedScriptModule,
  RuntimeLoadedUiSurfaceModule,
  RuntimeModuleLoadContext,
  RuntimeModuleLoader,
  RuntimePackageExecutionMode,
  RuntimePackagePluginManifest,
  RuntimePackageSceneManifest,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageUiSurfaceManifest,
  RuntimeScriptModuleRecord,
  StepContext,
} from '@quajs/engine'
import type {
  NativeJsEvaluationRequest,
  NativeJsEvaluationResponse,
  NativeJsGameStepCommand,
  NativeJsGameStepDescriptor,
  NativeJsGameStepFactoryCallRequest,
  NativeJsGameStepFactoryCallResponse,
  NativeJsGameStepHelperCallRequest,
  NativeJsGameStepResumeRequest,
  NativeJsGameStepRunRequest,
  NativeJsGameStepRunResponse,
  NativeJsModuleExportCallRequest,
  NativeJsModuleExportCallResponse,
  NativeJsModuleNamespaceRecord,
  NativeJsModuleNamespaceSummary,
  NativeJsPipelineListenerDispatchRequest,
  NativeJsPipelineListenerDispatchResponse,
  NativeJsPipelineSubscriptionChange,
  NativeJsRuntimeModuleKind,
  NativeJsSandboxLimits,
  QuaNativeHostApi,
  QuaNativeHostInfo,
} from '@quajs/native-contracts'
import {
  assertNativeJsEvaluationRequest,
  assertNativeJsEvaluationResponse,
  assertNativeJsGameStepCommand,
  assertNativeJsGameStepFactoryCallResponse,
  assertNativeJsGameStepHelperCallRequest,
  assertNativeJsGameStepRunResponse,
  assertNativeJsPipelineListenerDispatchResponse,
  createNativeJsEvaluationRequest,
  createNativeJsGameStepFactoryCallRequest,
  createNativeJsGameStepResumeRequest,
  createNativeJsGameStepRunRequest,
  createNativeJsModuleExportCallRequest,
  createNativeJsPipelineListenerDispatchRequest,
  extractHermesBytecodeVersion,
  isForbiddenNativeAssetReference,
  isForbiddenNativePayload,
  isHermesBytecodeModuleAsset,
  parseNativeJsModuleExportCallResponse,
} from '@quajs/native-contracts'

declare const TextDecoder: {
  new(): { decode: (input: Uint8Array) => string }
}

export type NativeRuntimeModuleRecord
  = | RuntimeScriptModuleRecord
    | RuntimePackageSceneManifest
    | RuntimePackagePluginManifest
    | RuntimePackageStoreMigrationManifest
    | RuntimePackageUiSurfaceManifest

interface NativeRuntimeModuleVariantRecord {
  assetName?: string
  module?: string
  name?: string
  path?: string
  relativePath?: string
}

interface NativeRuntimeModuleRecordWithVariants {
  variants?: Record<string, NativeRuntimeModuleVariantRecord>
}

export interface NativeRuntimeModuleEvaluationContext {
  assetName: string
  bundleName: string
  bytes: Uint8Array
  code: string
  executionMode: RuntimePackageExecutionMode
  kind: NativeRuntimeModuleKind
  packageId: string
  request: NativeJsEvaluationRequest
  record: NativeRuntimeModuleRecord
}

export type NativeRuntimeModuleKind = 'script' | 'scene' | 'engine-plugin' | 'store-migration' | 'ui-surface'

export type NativeRuntimeModuleEvaluator = (
  ctx: NativeRuntimeModuleEvaluationContext,
) => unknown | Promise<unknown>

export interface NativeRuntimeModuleLoaderOptions {
  /** Trusted evaluator for `executionMode: 'direct'` packages. Never used for sandboxed packages. */
  evaluator?: NativeRuntimeModuleEvaluator
  /** Resident JS evaluator preferred over `evaluator` for `executionMode: 'direct'` packages (zero JSON serialization). */
  directEvaluator?: NativeRuntimeModuleEvaluator
  /**
   * Isolated evaluator for `executionMode: 'sandboxed'` packages. Loading a sandboxed
   * package throws when it is missing; there is no fallback to a trusted evaluator.
   */
  sandboxEvaluator?: NativeRuntimeModuleEvaluator
  /** Optional host metadata resolver used to select precompiled `.hbc` variants on Hermes AOT hosts. */
  getHostInfo?: () => QuaNativeHostInfo | undefined | Promise<QuaNativeHostInfo | undefined>
  limits?: Partial<NativeJsSandboxLimits>
  moduleKinds?: readonly NativeRuntimeModuleKind[]
}

export type NativeJsModuleNamespaceResolver = (
  moduleNamespaceId: string,
  ctx: NativeRuntimeModuleEvaluationContext,
  response: NativeJsEvaluationResponse,
) => unknown | Promise<unknown>

export type NativeJsJsonExportFunction = (...args: readonly unknown[]) => Promise<unknown>

export type NativeJsGameStepFactoryFunction = (scope?: unknown) => Promise<GameStep[]>

export type NativeJsStepContextSerializer = (ctx: StepContext) => Record<string, unknown> | undefined

export type NativeJsStepCommandExecutor = (
  ctx: StepContext,
  command: NativeJsGameStepCommand,
) => Promise<void>

export type NativeJsHelperFunction = (
  engine: StepContext['engine'],
  ...args: readonly unknown[]
) => unknown | Promise<unknown>

export type NativeJsHelperModuleRegistry = Readonly<Record<string, Readonly<Record<string, NativeJsHelperFunction>>>>

export type NativeJsHelperCallExecutor = (
  ctx: StepContext,
  request: NativeJsGameStepHelperCallRequest,
) => Promise<unknown>

export type NativeJsPipelineListenerDispatcher = (
  request: NativeJsPipelineListenerDispatchRequest,
) => Promise<NativeJsPipelineListenerDispatchResponse>

interface NativeJsPipelineSubscriptionRecord {
  event: string
  listener: (context: any) => Promise<void>
  moduleNamespaceId: string
  pipeline: StepContext['pipeline']
}

export interface NativeJsPipelineSubscriptionBridge {
  apply: (
    ctx: StepContext,
    changes: readonly NativeJsPipelineSubscriptionChange[] | undefined,
  ) => void
  releaseModuleNamespace: (moduleNamespaceId: string) => void
  dispose: () => void
}

export function createNativeHostJsModuleEvaluator(
  host: Pick<QuaNativeHostApi, 'evaluateJsModule'>,
  resolveModuleNamespace: NativeJsModuleNamespaceResolver,
): NativeRuntimeModuleEvaluator {
  return async (ctx) => {
    if (!host.evaluateJsModule) {
      throw new Error('Native host does not provide JavaScript module evaluation.')
    }
    assertNativeJsEvaluationRequest(ctx.request)
    const response = await host.evaluateJsModule(ctx.request)
    const moduleNamespaceId = assertNativeJsEvaluationResponse(response)
    return await resolveModuleNamespace(moduleNamespaceId, ctx, response)
  }
}

export async function callNativeJsModuleExport(
  host: Pick<QuaNativeHostApi, 'callJsModuleExport'>,
  request: NativeJsModuleExportCallRequest,
): Promise<unknown> {
  if (!host.callJsModuleExport) {
    throw new Error('Native host does not provide JavaScript module export calls.')
  }
  const response: NativeJsModuleExportCallResponse = await host.callJsModuleExport(request)
  return parseNativeJsModuleExportCallResponse(response)
}

export async function callNativeJsGameStepFactory(
  host: Pick<QuaNativeHostApi, 'callJsGameStepFactory'>,
  request: NativeJsGameStepFactoryCallRequest,
): Promise<NativeJsGameStepDescriptor[]> {
  if (!host.callJsGameStepFactory) {
    throw new Error('Native host does not provide JavaScript GameStep factory calls.')
  }
  const response: NativeJsGameStepFactoryCallResponse = await host.callJsGameStepFactory(request)
  return assertNativeJsGameStepFactoryCallResponse(response)
}

export async function callNativeJsGameStepRun(
  host: Pick<QuaNativeHostApi, 'callJsGameStepRun'>,
  request: NativeJsGameStepRunRequest,
): Promise<NativeJsGameStepRunResponse> {
  if (!host.callJsGameStepRun) {
    throw new Error('Native host does not provide JavaScript GameStep run calls.')
  }
  const response: NativeJsGameStepRunResponse = await host.callJsGameStepRun(request)
  return assertNativeJsGameStepRunResponse(response)
}

export async function callNativeJsGameStepResume(
  host: Pick<QuaNativeHostApi, 'resumeJsGameStepRun'>,
  request: NativeJsGameStepResumeRequest,
): Promise<NativeJsGameStepRunResponse> {
  if (!host.resumeJsGameStepRun) {
    throw new Error('Native host does not provide JavaScript GameStep continuation resume calls.')
  }
  const response: NativeJsGameStepRunResponse = await host.resumeJsGameStepRun(request)
  return assertNativeJsGameStepRunResponse(response)
}

export async function callNativeJsPipelineListenerDispatch(
  host: Pick<QuaNativeHostApi, 'dispatchJsPipelineListener'>,
  request: NativeJsPipelineListenerDispatchRequest,
): Promise<NativeJsPipelineListenerDispatchResponse> {
  if (!host.dispatchJsPipelineListener) {
    throw new Error('Native host does not provide JavaScript pipeline listener dispatch calls.')
  }
  const response: NativeJsPipelineListenerDispatchResponse = await host.dispatchJsPipelineListener(request)
  return assertNativeJsPipelineListenerDispatchResponse(response)
}

export function createNativeJsJsonExportFunction(
  host: Pick<QuaNativeHostApi, 'callJsModuleExport'>,
  moduleNamespaceId: string,
  exportName: string,
): NativeJsJsonExportFunction {
  return async (...args: readonly unknown[]) => {
    return await callNativeJsModuleExport(host, createNativeJsModuleExportCallRequest({
      moduleNamespaceId,
      exportName,
      args,
    }))
  }
}

export function createNativeHostJsJsonModuleNamespaceResolver(
  host: Pick<QuaNativeHostApi, 'callJsModuleExport'>,
): NativeJsModuleNamespaceResolver {
  return (moduleNamespaceId) => {
    return new Proxy(Object.create(null), {
      get(_target, property) {
        if (property === Symbol.toStringTag)
          return 'NativeJsJsonModuleNamespace'
        if (property === 'then')
          return undefined
        if (typeof property !== 'string')
          return undefined
        return createNativeJsJsonExportFunction(host, moduleNamespaceId, property)
      },
      has(_target, property) {
        return typeof property === 'string' && property !== 'then'
      },
    })
  }
}

export interface CreateNativeHostJsGameStepModuleNamespaceResolverOptions {
  executeStepCommand?: NativeJsStepCommandExecutor
  executeHelperCall?: NativeJsHelperCallExecutor
  helperModules?: NativeJsHelperModuleRegistry
  pipelineSubscriptionBridge?: NativeJsPipelineSubscriptionBridge
  serializeStepContext?: NativeJsStepContextSerializer
}

export function createNativeJsGameStepFactoryFunction(
  host: Pick<QuaNativeHostApi, 'callJsGameStepFactory' | 'callJsGameStepRun' | 'resumeJsGameStepRun'>,
  moduleNamespaceId: string,
  exportName: string,
  options: CreateNativeHostJsGameStepModuleNamespaceResolverOptions = {},
): NativeJsGameStepFactoryFunction {
  return async (scope?: unknown) => {
    const descriptors = await callNativeJsGameStepFactory(host, createNativeJsGameStepFactoryCallRequest({
      moduleNamespaceId,
      exportName,
      scope,
    }))
    return descriptors.map(descriptor => createNativeJsGameStepProxy(host, descriptor, options))
  }
}

export function createNativeHostJsGameStepModuleNamespaceResolver(
  host: Pick<QuaNativeHostApi, 'callJsGameStepFactory' | 'callJsGameStepRun' | 'resumeJsGameStepRun'>,
  options: CreateNativeHostJsGameStepModuleNamespaceResolverOptions = {},
): NativeJsModuleNamespaceResolver {
  return (moduleNamespaceId, ctx) => {
    if (ctx.kind !== 'script') {
      throw new Error(`Native JavaScript GameStep namespace resolver can only load script modules, not ${ctx.kind} modules.`)
    }
    return new Proxy(Object.create(null), {
      get(_target, property) {
        if (property === Symbol.toStringTag)
          return 'NativeJsGameStepModuleNamespace'
        if (property === 'then')
          return undefined
        if (typeof property !== 'string')
          return undefined
        return createNativeJsGameStepFactoryFunction(host, moduleNamespaceId, property, options)
      },
      has(_target, property) {
        return typeof property === 'string' && property !== 'then'
      },
    })
  }
}

function createNativeJsGameStepProxy(
  host: Pick<QuaNativeHostApi, 'callJsGameStepRun' | 'resumeJsGameStepRun'>,
  descriptor: NativeJsGameStepDescriptor,
  options: CreateNativeHostJsGameStepModuleNamespaceResolverOptions,
): GameStep {
  if (!descriptor.uuid || typeof descriptor.uuid !== 'string') {
    throw new TypeError('Native JavaScript GameStep descriptor requires a uuid.')
  }
  if (!descriptor.runHandleId || typeof descriptor.runHandleId !== 'string') {
    throw new TypeError(`Native JavaScript GameStep descriptor "${descriptor.uuid}" requires a runHandleId.`)
  }
  return {
    uuid: descriptor.uuid,
    ...(descriptor.metadataJson !== undefined ? { metadata: JSON.parse(descriptor.metadataJson) } : {}),
    run: async (ctx) => {
      let response = await callNativeJsGameStepRun(host, createNativeJsGameStepRunRequest({
        runHandleId: descriptor.runHandleId,
        ctx: (options.serializeStepContext || defaultNativeJsStepContextSerializer)(ctx),
      }))
      const executeStepCommand = options.executeStepCommand || executeNativeJsGameStepCommand
      const executeHelperCall = options.executeHelperCall
        || ((ctx, request) => executeNativeJsGameStepHelperCall(ctx, request, options.helperModules))
      const pipelineSubscriptions = options.pipelineSubscriptionBridge
      while (true) {
        for (const command of response.commands || []) {
          await executeStepCommand(ctx, command)
        }
        if (response.pipelineSubscriptions?.length) {
          if (!pipelineSubscriptions) {
            throw new Error('Native JavaScript GameStep returned pipeline subscription changes, but no pipeline subscription bridge is installed.')
          }
          pipelineSubscriptions.apply(ctx, response.pipelineSubscriptions)
        }
        if (response.pendingWait) {
          const payload = await ctx.engine.waitFor(response.pendingWait.event as never)
          response = await callNativeJsGameStepResume(host, createNativeJsGameStepResumeRequest({
            resumeHandleId: response.pendingWait.resumeHandleId,
            payload,
          }))
          continue
        }
        if (response.pendingTranslation) {
          const options = response.pendingTranslation.optionsJson === undefined
            ? undefined
            : JSON.parse(response.pendingTranslation.optionsJson)
          const payload = await ctx.t(response.pendingTranslation.key, options)
          response = await callNativeJsGameStepResume(host, createNativeJsGameStepResumeRequest({
            resumeHandleId: response.pendingTranslation.resumeHandleId,
            payload,
          }))
          continue
        }
        if (response.pendingPipelineEmit) {
          const payload = response.pendingPipelineEmit.payloadJson === undefined
            ? undefined
            : JSON.parse(response.pendingPipelineEmit.payloadJson)
          await ctx.pipeline.emit(response.pendingPipelineEmit.event, payload)
          response = await callNativeJsGameStepResume(host, createNativeJsGameStepResumeRequest({
            resumeHandleId: response.pendingPipelineEmit.resumeHandleId,
          }))
          continue
        }
        if (response.pendingHelperCall) {
          const payload = await executeHelperCall(ctx, response.pendingHelperCall)
          response = await callNativeJsGameStepResume(host, createNativeJsGameStepResumeRequest({
            resumeHandleId: response.pendingHelperCall.resumeHandleId,
            payload,
          }))
          continue
        }
        return
      }
    },
  }
}

export function createNativeJsPipelineSubscriptionBridge(
  host: Pick<QuaNativeHostApi, 'dispatchJsPipelineListener'>,
  options: {
    executeStepCommand?: NativeJsStepCommandExecutor
    serializePipelineContext?: (context: any) => Record<string, unknown>
  } = {},
): NativeJsPipelineSubscriptionBridge {
  const subscriptions = new Map<string, NativeJsPipelineSubscriptionRecord>()
  const releasedNamespaces = new Set<string>()
  let disposed = false
  const executeStepCommand = options.executeStepCommand || executeNativeJsGameStepCommand
  const serializePipelineContext = options.serializePipelineContext || defaultNativeJsPipelineContextSerializer

  const isSubscriptionActive = (subscriptionId: string, moduleNamespaceId?: string): boolean => {
    if (disposed)
      return false
    if (moduleNamespaceId && releasedNamespaces.has(moduleNamespaceId))
      return false
    return subscriptions.has(subscriptionId)
  }

  const unsubscribe = (subscriptionId: string): void => {
    const existing = subscriptions.get(subscriptionId)
    if (!existing)
      return
    existing.pipeline.off(existing.event, existing.listener as any)
    subscriptions.delete(subscriptionId)
  }

  const applyChanges = (
    ctx: StepContext,
    changes: readonly NativeJsPipelineSubscriptionChange[] | undefined,
  ): void => {
    if (!changes?.length || disposed)
      return
    for (const change of changes) {
      unsubscribe(change.subscriptionId)
      if (change.op === 'unsubscribe') {
        continue
      }
      if (change.moduleNamespaceId && releasedNamespaces.has(change.moduleNamespaceId)) {
        continue
      }
      const listener = async (context: any) => {
        if (!isSubscriptionActive(change.subscriptionId, change.moduleNamespaceId))
          return
        const response = await callNativeJsPipelineListenerDispatch(
          host,
          createNativeJsPipelineListenerDispatchRequest({
            subscriptionId: change.subscriptionId,
            context: serializePipelineContext(context),
          }),
        )
        if (!isSubscriptionActive(change.subscriptionId, change.moduleNamespaceId))
          return
        for (const command of response.commands || []) {
          if (!isSubscriptionActive(change.subscriptionId, change.moduleNamespaceId))
            return
          await executeStepCommand(ctx, command)
        }
        if (!isSubscriptionActive(change.subscriptionId, change.moduleNamespaceId))
          return
        applyChanges(ctx, response.pipelineSubscriptions)
      }
      subscriptions.set(change.subscriptionId, {
        event: change.event,
        listener,
        moduleNamespaceId: change.moduleNamespaceId,
        pipeline: ctx.pipeline,
      })
      ctx.pipeline.on(change.event, listener as any)
    }
  }

  return {
    apply(ctx, changes) {
      applyChanges(ctx, changes)
    },
    releaseModuleNamespace(moduleNamespaceId) {
      releasedNamespaces.add(moduleNamespaceId)
      for (const [subscriptionId, record] of subscriptions) {
        if (record.moduleNamespaceId === moduleNamespaceId) {
          record.pipeline.off(record.event, record.listener as any)
          subscriptions.delete(subscriptionId)
        }
      }
    },
    dispose() {
      disposed = true
      for (const record of subscriptions.values()) {
        record.pipeline.off(record.event, record.listener as any)
      }
      subscriptions.clear()
    },
  }
}

export async function executeNativeJsGameStepCommand(
  ctx: StepContext,
  command: NativeJsGameStepCommand,
): Promise<void> {
  assertNativeJsGameStepCommand(command)
  const args = command.argsJson === undefined ? [] : JSON.parse(command.argsJson)
  if (!Array.isArray(args)) {
    throw new TypeError(`Native JavaScript GameStep command ${command.target}.${command.method} argsJson must be a JSON array.`)
  }
  const method = ctx.engine?.[command.method as keyof typeof ctx.engine]
  if (typeof method !== 'function') {
    throw new TypeError(`Native JavaScript GameStep command ${command.target}.${command.method} is not available on StepContext.`)
  }
  await (method as (...args: unknown[]) => unknown).apply(ctx.engine, args)
}

export function createNativeJsHelperCallExecutor(
  helperModules: NativeJsHelperModuleRegistry,
): NativeJsHelperCallExecutor {
  return (ctx, request) => executeNativeJsGameStepHelperCall(ctx, request, helperModules)
}

export async function executeNativeJsGameStepHelperCall(
  ctx: StepContext,
  request: NativeJsGameStepHelperCallRequest,
  helperModules: NativeJsHelperModuleRegistry = {},
): Promise<unknown> {
  assertNativeJsGameStepHelperCallRequest(request)
  const helperModule = helperModules[request.module]
  const helper = helperModule?.[request.exportName]
  if (typeof helper !== 'function') {
    throw new TypeError(`Native JavaScript helper ${request.module}.${request.exportName} is not registered in the host helper resolver.`)
  }
  const args = request.argsJson === undefined ? [] : JSON.parse(request.argsJson)
  if (!Array.isArray(args)) {
    throw new TypeError(`Native JavaScript helper ${request.module}.${request.exportName} argsJson must be a JSON array.`)
  }
  return await helper(ctx.engine, ...args)
}

function defaultNativeJsStepContextSerializer(ctx: StepContext): Record<string, unknown> {
  return {
    stepId: ctx.stepId,
    ...(ctx.previousStepId ? { previousStepId: ctx.previousStepId } : {}),
  }
}

function defaultNativeJsPipelineContextSerializer(context: any): Record<string, unknown> {
  return {
    event: {
      type: context.event?.type,
      payload: context.event?.payload,
      timestamp: context.event?.timestamp,
      id: context.event?.id,
    },
    handled: context.handled === true,
    stopPropagation: context.stopPropagation === true,
  }
}

export async function releaseNativeJsModuleNamespace(
  host: Pick<QuaNativeHostApi, 'releaseJsModuleNamespace'>,
  moduleNamespaceId: string,
): Promise<NativeJsModuleNamespaceRecord | undefined> {
  return await host.releaseJsModuleNamespace?.(moduleNamespaceId)
}

export async function releaseNativeJsPackageNamespaces(
  host: Pick<QuaNativeHostApi, 'releaseJsPackageNamespaces'>,
  packageId: string,
): Promise<NativeJsModuleNamespaceRecord[]> {
  return await host.releaseJsPackageNamespaces?.(packageId) || []
}

export async function getNativeJsNamespaceSummary(
  host: Pick<QuaNativeHostApi, 'getJsNamespaceSummary'>,
): Promise<NativeJsModuleNamespaceSummary | undefined> {
  return await host.getJsNamespaceSummary?.()
}

export async function getNativeJsPackageNamespaceSummary(
  host: Pick<QuaNativeHostApi, 'getJsPackageNamespaceSummary'>,
  packageId: string,
): Promise<NativeJsModuleNamespaceSummary | undefined> {
  return await host.getJsPackageNamespaceSummary?.(packageId)
}

export function createNativeRuntimeModuleLoader(options: NativeRuntimeModuleLoaderOptions): RuntimeModuleLoader {
  const enabledKinds = new Set<NativeRuntimeModuleKind>(
    options.moduleKinds || ['script', 'scene', 'engine-plugin', 'store-migration', 'ui-surface'],
  )
  let cachedHostInfo: QuaNativeHostInfo | undefined
  let hostInfoResolved = false
  const resolveHostHbcVersion = async (): Promise<number | undefined> => {
    if (!options.getHostInfo)
      return undefined
    if (!hostInfoResolved) {
      cachedHostInfo = await options.getHostInfo()
      hostInfoResolved = true
    }
    return cachedHostInfo ? extractHermesBytecodeVersion(cachedHostInfo.runtime.jsEngineVersion) : undefined
  }
  const loadModule = async <TLoaded>(
    kind: NativeRuntimeModuleKind,
    record: NativeRuntimeModuleRecord,
    ctx: RuntimeModuleLoadContext,
  ): Promise<TLoaded> => {
    const executionMode: RuntimePackageExecutionMode = ctx.executionMode || 'direct'
    const evaluator = resolveNativeRuntimeModuleEvaluator(options, executionMode, ctx.package.id)
    const hbcVersion = await resolveHostHbcVersion()
    const assetName = getNativeRuntimeModuleAssetName(record, kind, hbcVersion, ctx.package.id)
    const asset = await ctx.assets.getAsset('scripts', assetName, {
      bundleName: ctx.bundle.bundleName,
      ...(ctx.bundle.bundleVersionKey && { bundleVersionKey: ctx.bundle.bundleVersionKey }),
      targetPackageId: ctx.package.id,
      locale: ctx.locale,
    })
    const code = isHermesBytecodeModuleAsset(assetName) ? '' : new TextDecoder().decode(asset.data)
    const request = createNativeJsEvaluationRequest({
      assetName,
      bundleName: ctx.bundle.bundleName,
      bytes: asset.data,
      code,
      kind: toJsRuntimeModuleKind(kind),
      limits: options.limits,
      packageId: ctx.package.id,
    })
    const loaded = await evaluator({
      assetName,
      bundleName: ctx.bundle.bundleName,
      bytes: asset.data,
      code,
      executionMode,
      kind,
      packageId: ctx.package.id,
      request,
      record,
    })
    return normalizeLoadedNativeModule<TLoaded>(loaded, assetName, kind)
  }

  return {
    ...(enabledKinds.has('engine-plugin')
      ? { loadEnginePluginModule: (record, ctx) => loadModule<RuntimeLoadedPluginModule>('engine-plugin', record, ctx) }
      : {}),
    ...(enabledKinds.has('scene')
      ? { loadSceneModule: (record, ctx) => loadModule<RuntimeLoadedSceneModule>('scene', record, ctx) }
      : {}),
    ...(enabledKinds.has('script')
      ? { loadScriptModule: (record, ctx) => loadModule<RuntimeLoadedScriptModule>('script', record, ctx) }
      : {}),
    ...(enabledKinds.has('store-migration')
      ? { loadStoreMigrationModule: (record, ctx) => loadModule<RuntimeLoadedMigrationModule>('store-migration', record, ctx) }
      : {}),
    ...(enabledKinds.has('ui-surface')
      ? { loadUiSurfaceModule: (record, ctx) => loadModule<RuntimeLoadedUiSurfaceModule>('ui-surface', record, ctx) }
      : {}),
  }
}

function resolveNativeRuntimeModuleEvaluator(
  options: NativeRuntimeModuleLoaderOptions,
  executionMode: RuntimePackageExecutionMode,
  packageId: string,
): NativeRuntimeModuleEvaluator {
  if (executionMode === 'sandboxed') {
    // The host evaluators bridge engine helpers into the module, so they are not a sandbox.
    if (!options.sandboxEvaluator)
      throw new Error(`Sandboxed runtime package ${packageId} requires an explicit sandboxEvaluator.`)
    return options.sandboxEvaluator
  }
  const evaluator = options.directEvaluator || options.evaluator
  if (!evaluator)
    throw new Error(`Native runtime requires an evaluator for ${executionMode} execution.`)
  return evaluator
}

function toJsRuntimeModuleKind(kind: NativeRuntimeModuleKind): NativeJsRuntimeModuleKind {
  switch (kind) {
    case 'engine-plugin':
      return 'enginePlugin'
    case 'store-migration':
      return 'storeMigration'
    case 'ui-surface':
      return 'uiSurface'
    case 'scene':
    case 'script':
      return kind
  }
}

function getNativeRuntimeModuleAssetName(
  record: NativeRuntimeModuleRecord,
  kind: NativeRuntimeModuleKind,
  hbcVersion?: number,
  packageId?: string,
): string {
  if (!record.assetName) {
    throw new Error(`Native runtime ${kind} module loading requires an assetName declared in the runtime package manifest.`)
  }
  assertNativeRuntimeModuleAssetName(record.assetName, kind, 'assetName')
  assertNativeRuntimeModuleVariants(record, kind)
  if (hbcVersion !== undefined) {
    if (isHermesBytecodeModuleAsset(record.assetName)) {
      return record.assetName
    }
    const variantKey = `hermes-hbc-${hbcVersion}`
    const variant = (record as NativeRuntimeModuleRecordWithVariants).variants?.[variantKey]
    const variantAsset = variant?.assetName || variant?.path || variant?.relativePath || variant?.name
    if (variantAsset && isHermesBytecodeModuleAsset(variantAsset)) {
      return variantAsset
    }
    throw new Error(
      `Runtime package "${packageId || '<unknown>'}" ${kind} module "${record.assetName}" has no precompiled "${variantKey}" bytecode variant required by Hermes AOT runtime.`,
    )
  }
  return record.assetName
}

function assertNativeRuntimeModuleVariants(record: NativeRuntimeModuleRecord, kind: NativeRuntimeModuleKind): void {
  const variants = (record as NativeRuntimeModuleRecordWithVariants).variants
  for (const [variantName, variant] of Object.entries(variants || {})) {
    if (variant.assetName)
      assertNativeRuntimeModuleAssetName(variant.assetName, kind, `variants.${variantName}.assetName`)
    if (variant.module)
      assertNativeRuntimeModuleAssetName(variant.module, kind, `variants.${variantName}.module`)
    if (variant.name)
      assertNativeRuntimeModuleAssetName(variant.name, kind, `variants.${variantName}.name`)
    if (variant.path)
      assertNativeRuntimeModuleAssetName(variant.path, kind, `variants.${variantName}.path`)
    if (variant.relativePath)
      assertNativeRuntimeModuleAssetName(variant.relativePath, kind, `variants.${variantName}.relativePath`)
  }
}

function assertNativeRuntimeModuleAssetName(assetName: string, kind: NativeRuntimeModuleKind, field: string): void {
  if (isForbiddenNativeModuleSpecifier(assetName)) {
    throw new Error(`Native runtime ${kind} module ${field} "${assetName}" must be a package-relative script asset.`)
  }
  if (isForbiddenNativePayload(assetName)) {
    throw new Error(`Native runtime ${kind} module ${field} "${assetName}" must not reference a native payload.`)
  }
  if (!isNativeScriptModuleAsset(assetName)) {
    throw new Error(`Native runtime ${kind} module ${field} "${assetName}" must reference a JavaScript module asset.`)
  }
}

function isForbiddenNativeModuleSpecifier(assetName: string): boolean {
  return assetName.includes('\\') || isForbiddenNativeAssetReference(assetName)
}

function isNativeScriptModuleAsset(assetName: string): boolean {
  const normalized = stripAssetReferenceSuffix(assetName).toLowerCase().split(/[\\/]/).pop() || ''
  return normalized.endsWith('.js')
    || normalized.endsWith('.mjs')
    || normalized.endsWith('.cjs')
    || normalized.endsWith('.hbc')
}

function stripAssetReferenceSuffix(assetName: string): string {
  const suffixIndex = assetName.search(/[?#]/)
  return suffixIndex >= 0 ? assetName.slice(0, suffixIndex) : assetName
}

function normalizeLoadedNativeModule<TLoaded>(
  loaded: unknown,
  assetName: string,
  kind: NativeRuntimeModuleKind,
): TLoaded {
  if (!loaded || typeof loaded !== 'object') {
    throw new TypeError(`Native runtime ${kind} module "${assetName}" did not evaluate to a module namespace object.`)
  }
  return loaded as TLoaded
}
