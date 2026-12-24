import {
  DEFAULT_FORBIDDEN_NATIVE_PAYLOAD_EXTENSIONS,
  isForbiddenNativeAssetReference,
  isForbiddenNativePayload,
} from '../package-guard'
import { nativeBytesToWire } from './capabilities'

export type NativeJsRuntimeModuleKind = 'script' | 'scene' | 'enginePlugin' | 'storeMigration' | 'uiSurface'

export const NATIVE_JS_GAME_STEP_ENGINE_COMMAND_METHODS = [
  'showDialogue',
  'hideDialogue',
  'showChoices',
  'clearChoices',
  'jumpToChoice',
  'gotoScene',
  'pushScene',
  'popScene',
  'setBackgroundProjection',
  'setAnimationProjection',
  'removeAnimationProjection',
  'clearAnimationProjections',
  'showCharacter',
  'hideCharacter',
  'moveCharacter',
  'setCharacterExpression',
  'setCharacterSprite',
  'showUI',
  'hideUI',
  'updateUI',
  'setPluginProjection',
  'setLayoutProjection',
  'setFlowControlOptions',
  'setDialogueOptions',
  'setFlowControlMode',
  'setFlowControlPolicy',
  'resetFlowControlPolicy',
  'saveToSlot',
  'loadFromSlot',
  'quickSave',
  'quickLoad',
  'autoSave',
  'createRollbackAnchor',
  'markRollbackBoundary',
  'fixRollback',
  'startAuto',
  'stopAuto',
  'startSkip',
  'stopSkip',
  'startFastForward',
  'stopFastForward',
] as const

export type NativeJsGameStepEngineCommandMethod = typeof NATIVE_JS_GAME_STEP_ENGINE_COMMAND_METHODS[number]

export interface NativeJsGameStepCommand {
  target: 'engine'
  method: NativeJsGameStepEngineCommandMethod
  argsJson?: string
}

export interface NativeJsRuntimeModuleRecord {
  assetName: string
  bundleName: string
  packageId: string
  kind: NativeJsRuntimeModuleKind
  code: string
  bytes: number[]
}

export interface NativeJsSandboxLimits {
  maxModuleBytes: number
  /**
   * Optional CPU execution budget per entry into the JavaScript engine in milliseconds.
   * `0` disables the hard execution-time watchdog (recommended default for trusted/generative runtime packages).
   * Positive integers (`1..=60_000`) enforce a hard interrupt limit for untrusted sandboxes.
   */
  maxExecutionTimeMs: number
}

export interface NativeJsEvaluationRequest {
  module: NativeJsRuntimeModuleRecord
  limits: NativeJsSandboxLimits
}

export interface NativeJsEvaluationResponse {
  ok: boolean
  moduleNamespaceId?: string
  error?: NativeJsEvaluationError
}

export interface NativeJsModuleExportCallRequest {
  moduleNamespaceId: string
  exportName: string
  argsJson?: string
}

export interface NativeJsModuleExportCallResponse {
  ok: boolean
  valueJson?: string
  error?: NativeJsEvaluationError
}

export interface NativeJsGameStepFactoryCallRequest {
  moduleNamespaceId: string
  exportName: string
  scopeJson?: string
}

export interface NativeJsGameStepDescriptor {
  uuid: string
  runHandleId: string
  metadataJson?: string
}

export interface NativeJsGameStepFactoryCallResponse {
  ok: boolean
  steps?: NativeJsGameStepDescriptor[]
  error?: NativeJsEvaluationError
}

export interface NativeJsGameStepRunRequest {
  runHandleId: string
  ctxJson?: string
}

export interface NativeJsGameStepWaitRequest {
  resumeHandleId: string
  event: string
}

export interface NativeJsGameStepTranslationRequest {
  resumeHandleId: string
  key: string
  optionsJson?: string
}

export interface NativeJsGameStepPipelineEmitRequest {
  resumeHandleId: string
  event: string
  payloadJson?: string
}

export type NativeJsPipelineSubscriptionOperation = 'subscribe' | 'unsubscribe'

export interface NativeJsPipelineSubscriptionChange {
  op: NativeJsPipelineSubscriptionOperation
  subscriptionId: string
  moduleNamespaceId: string
  event: string
}

export interface NativeJsPipelineListenerDispatchRequest {
  subscriptionId: string
  contextJson: string
}

export interface NativeJsPipelineListenerDispatchResponse {
  ok: boolean
  commands?: NativeJsGameStepCommand[]
  pipelineSubscriptions?: NativeJsPipelineSubscriptionChange[]
  error?: NativeJsEvaluationError
}

export interface NativeJsGameStepHelperCallRequest {
  resumeHandleId: string
  module: string
  exportName: string
  argsJson?: string
}

export interface NativeJsGameStepResumeRequest {
  resumeHandleId: string
  payloadJson?: string
}

export interface NativeJsGameStepRunResponse {
  ok: boolean
  commands?: NativeJsGameStepCommand[]
  pendingWait?: NativeJsGameStepWaitRequest
  pendingTranslation?: NativeJsGameStepTranslationRequest
  pendingPipelineEmit?: NativeJsGameStepPipelineEmitRequest
  pendingHelperCall?: NativeJsGameStepHelperCallRequest
  pipelineSubscriptions?: NativeJsPipelineSubscriptionChange[]
  error?: NativeJsEvaluationError
}

export interface NativeJsModuleNamespaceRecord {
  id: string
  packageId: string
  bundleName: string
  assetName: string
  kind: NativeJsRuntimeModuleKind
  moduleBytes: number
  codeBytes: number
  revision: number
}

export interface NativeJsModuleNamespaceSummary {
  namespaceCount: number
  packageCount: number
  moduleBytes: number
  codeBytes: number
  totalBytes: number
}

export interface NativeJsReleaseNamespaceRequest {
  moduleNamespaceId: string
}

export interface NativeJsReleasePackageRequest {
  packageId: string
}

export type NativeJsEvaluationErrorCode
  = | 'missingAssetName'
    | 'forbiddenAssetName'
    | 'forbiddenNativePayload'
    | 'unsupportedModuleAsset'
    | 'moduleTooLarge'
    | 'missingModuleNamespace'
    | 'missingExportName'
    | 'missingExport'
    | 'exportNotCallable'
    | 'invalidArguments'
    | 'invalidScope'
    | 'invalidStepContext'
    | 'invalidStepFactoryResult'
    | 'invalidStepDescriptor'
    | 'missingRunHandle'
    | 'missingResumeHandle'
    | 'invalidWaitEvent'
    | 'invalidTranslationRequest'
    | 'invalidPipelineRequest'
    | 'invalidHelperCallRequest'
    | 'invalidResumePayload'
    | 'stepRunFailed'
    | 'unsupportedStepContextCommand'
    | 'unsupportedReturnValue'
    | 'evaluationFailed'
    | 'unsupportedRuntime'

export interface NativeJsEvaluationError {
  code: NativeJsEvaluationErrorCode
  message: string
  assetName?: string
  detail?: string
}

export interface NativeJsEvaluationValidationResult {
  ok: boolean
  errors: NativeJsEvaluationError[]
}

export interface ValidateNativeJsEvaluationRequestOptions {
  forbiddenExtensions?: readonly string[] | ReadonlySet<string>
}

export const DEFAULT_NATIVE_JS_SANDBOX_LIMITS: NativeJsSandboxLimits = {
  maxModuleBytes: 4 * 1024 * 1024,
  maxExecutionTimeMs: 0,
}

export interface CreateNativeJsEvaluationRequestInput {
  assetName: string
  bundleName: string
  packageId: string
  kind: NativeJsRuntimeModuleKind
  code: string
  bytes: Uint8Array
  limits?: Partial<NativeJsSandboxLimits>
}

export function createNativeJsEvaluationRequest(
  input: CreateNativeJsEvaluationRequestInput,
): NativeJsEvaluationRequest {
  const request = {
    module: {
      assetName: input.assetName,
      bundleName: input.bundleName,
      packageId: input.packageId,
      kind: input.kind,
      code: input.code,
      bytes: nativeBytesToWire(input.bytes),
    },
    limits: {
      ...DEFAULT_NATIVE_JS_SANDBOX_LIMITS,
      ...(input.limits || {}),
    },
  }
  assertNativeJsEvaluationRequest(request)
  return request
}

export function assertNativeJsEvaluationResponse(
  response: NativeJsEvaluationResponse,
): string {
  if (!response.ok) {
    throw new Error(response.error?.message || 'Native JavaScript module evaluation failed.')
  }
  if (!response.moduleNamespaceId) {
    throw new Error('Native JavaScript module evaluation succeeded without a module namespace id.')
  }
  return response.moduleNamespaceId
}

export function assertNativeJsModuleExportCallResponse(
  response: NativeJsModuleExportCallResponse,
): string | undefined {
  if (!response.ok) {
    throw new Error(response.error?.message || 'Native JavaScript module export call failed.')
  }
  return response.valueJson
}

export function parseNativeJsModuleExportCallResponse(
  response: NativeJsModuleExportCallResponse,
): unknown {
  const valueJson = assertNativeJsModuleExportCallResponse(response)
  return valueJson === undefined ? undefined : JSON.parse(valueJson)
}

export function assertNativeJsGameStepFactoryCallResponse(
  response: NativeJsGameStepFactoryCallResponse,
): NativeJsGameStepDescriptor[] {
  if (!response.ok) {
    throw new Error(response.error?.message || 'Native JavaScript GameStep factory call failed.')
  }
  if (!Array.isArray(response.steps)) {
    throw new TypeError('Native JavaScript GameStep factory call succeeded without step descriptors.')
  }
  return response.steps
}

export function assertNativeJsGameStepRunResponse(
  response: NativeJsGameStepRunResponse,
): NativeJsGameStepRunResponse {
  if (!response.ok) {
    throw new Error(response.error?.message || 'Native JavaScript GameStep run failed.')
  }
  const commands = response.commands || []
  if (!Array.isArray(commands)) {
    throw new TypeError('Native JavaScript GameStep run commands must be an array.')
  }
  commands.forEach(assertNativeJsGameStepCommand)
  if (response.pendingWait !== undefined) {
    assertNativeJsGameStepWaitRequest(response.pendingWait)
  }
  if (response.pendingTranslation !== undefined) {
    assertNativeJsGameStepTranslationRequest(response.pendingTranslation)
  }
  if (response.pendingPipelineEmit !== undefined) {
    assertNativeJsGameStepPipelineEmitRequest(response.pendingPipelineEmit)
  }
  if (response.pendingHelperCall !== undefined) {
    assertNativeJsGameStepHelperCallRequest(response.pendingHelperCall)
  }
  const pipelineSubscriptions = response.pipelineSubscriptions || []
  if (!Array.isArray(pipelineSubscriptions)) {
    throw new TypeError('Native JavaScript GameStep pipelineSubscriptions must be an array.')
  }
  pipelineSubscriptions.forEach(assertNativeJsPipelineSubscriptionChange)
  const pendingCount = Number(response.pendingWait !== undefined)
    + Number(response.pendingTranslation !== undefined)
    + Number(response.pendingPipelineEmit !== undefined)
    + Number(response.pendingHelperCall !== undefined)
  if (pendingCount > 1) {
    throw new Error('Native JavaScript GameStep run response can only contain one pending continuation.')
  }
  return {
    ...response,
    commands,
    pipelineSubscriptions,
  }
}

export function assertNativeJsPipelineListenerDispatchResponse(
  response: NativeJsPipelineListenerDispatchResponse,
): NativeJsPipelineListenerDispatchResponse {
  if (!response.ok) {
    throw new Error(response.error?.message || 'Native JavaScript pipeline listener dispatch failed.')
  }
  const commands = response.commands || []
  if (!Array.isArray(commands)) {
    throw new TypeError('Native JavaScript pipeline listener dispatch commands must be an array.')
  }
  commands.forEach(assertNativeJsGameStepCommand)
  const pipelineSubscriptions = response.pipelineSubscriptions || []
  if (!Array.isArray(pipelineSubscriptions)) {
    throw new TypeError('Native JavaScript pipeline listener dispatch pipelineSubscriptions must be an array.')
  }
  pipelineSubscriptions.forEach(assertNativeJsPipelineSubscriptionChange)
  return {
    ...response,
    commands,
    pipelineSubscriptions,
  }
}

export function createNativeJsModuleExportCallRequest(input: {
  moduleNamespaceId: string
  exportName: string
  args?: readonly unknown[]
}): NativeJsModuleExportCallRequest {
  const request = {
    moduleNamespaceId: input.moduleNamespaceId,
    exportName: input.exportName,
    argsJson: input.args ? JSON.stringify(input.args) : undefined,
  }
  assertNativeJsModuleExportCallRequest(request)
  return request
}

export function createNativeJsGameStepFactoryCallRequest(input: {
  moduleNamespaceId: string
  exportName?: string
  scope?: unknown
}): NativeJsGameStepFactoryCallRequest {
  const scopeJson = stringifyOptionalJsonObject(input.scope, 'Native JavaScript GameStep factory scope')
  const request = {
    moduleNamespaceId: input.moduleNamespaceId,
    exportName: input.exportName || 'default',
    ...(scopeJson !== undefined ? { scopeJson } : {}),
  }
  assertNativeJsGameStepFactoryCallRequest(request)
  return request
}

export function createNativeJsGameStepRunRequest(input: {
  runHandleId: string
  ctx?: unknown
}): NativeJsGameStepRunRequest {
  const ctxJson = stringifyOptionalJsonObject(input.ctx, 'Native JavaScript GameStep run context')
  const request = {
    runHandleId: input.runHandleId,
    ...(ctxJson !== undefined ? { ctxJson } : {}),
  }
  assertNativeJsGameStepRunRequest(request)
  return request
}

export function createNativeJsGameStepResumeRequest(input: {
  resumeHandleId: string
  payload?: unknown
}): NativeJsGameStepResumeRequest {
  const payloadJson = stringifyOptionalJsonValue(input.payload, 'Native JavaScript GameStep resume payload')
  const request = {
    resumeHandleId: input.resumeHandleId,
    ...(payloadJson !== undefined ? { payloadJson } : {}),
  }
  assertNativeJsGameStepResumeRequest(request)
  return request
}

export function createNativeJsPipelineListenerDispatchRequest(input: {
  subscriptionId: string
  context: unknown
}): NativeJsPipelineListenerDispatchRequest {
  const contextJson = stringifyOptionalJsonObject(input.context, 'Native JavaScript pipeline listener context')
  const request = {
    subscriptionId: input.subscriptionId,
    contextJson: contextJson || '{}',
  }
  assertNativeJsPipelineListenerDispatchRequest(request)
  return request
}

export function assertNativeJsModuleExportCallRequest(
  request: NativeJsModuleExportCallRequest,
): void {
  if (!isSafeJsBridgeHandle(request.moduleNamespaceId)) {
    throw new Error('Native JavaScript module export call requires a safe moduleNamespaceId.')
  }
  if (!isSafeJsBridgeHandle(request.exportName)) {
    throw new Error('Native JavaScript module export call requires a safe exportName.')
  }
  if (['__proto__', 'prototype', 'constructor'].includes(request.exportName)) {
    throw new Error(`Native JavaScript module export "${request.exportName}" is blocked at the bridge boundary.`)
  }
  if (request.argsJson !== undefined) {
    const trimmed = request.argsJson.trim()
    if (!trimmed.startsWith('[')) {
      throw new Error('Native JavaScript module export call argsJson must be a JSON array.')
    }
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) {
      throw new TypeError('Native JavaScript module export call argsJson must be a JSON array.')
    }
  }
}

export function assertNativeJsGameStepFactoryCallRequest(
  request: NativeJsGameStepFactoryCallRequest,
): void {
  assertSafeJsBridgeHandle(request.moduleNamespaceId, 'Native JavaScript GameStep factory call requires a safe moduleNamespaceId.')
  assertSafeJsBridgeHandle(request.exportName, 'Native JavaScript GameStep factory call requires a safe exportName.')
  if (['__proto__', 'prototype', 'constructor'].includes(request.exportName)) {
    throw new Error(`Native JavaScript GameStep factory export "${request.exportName}" is blocked at the bridge boundary.`)
  }
  assertOptionalJsonObject(request.scopeJson, 'Native JavaScript GameStep factory scopeJson')
}

export function assertNativeJsGameStepRunRequest(
  request: NativeJsGameStepRunRequest,
): void {
  assertSafeJsBridgeHandle(request.runHandleId, 'Native JavaScript GameStep run requires a safe runHandleId.')
  assertOptionalJsonObject(request.ctxJson, 'Native JavaScript GameStep run ctxJson')
}

export function assertNativeJsGameStepResumeRequest(
  request: NativeJsGameStepResumeRequest,
): void {
  assertSafeJsBridgeHandle(request.resumeHandleId, 'Native JavaScript GameStep resume requires a safe resumeHandleId.')
  assertOptionalJsonValue(request.payloadJson, 'Native JavaScript GameStep resume payloadJson')
}

export function assertNativeJsGameStepWaitRequest(
  request: NativeJsGameStepWaitRequest,
): void {
  assertSafeJsBridgeHandle(request.resumeHandleId, 'Native JavaScript GameStep pending wait requires a safe resumeHandleId.')
  if (!isSafeJsBridgeText(request.event)) {
    throw new Error('Native JavaScript GameStep pending wait requires a safe event name.')
  }
}

export function assertNativeJsGameStepTranslationRequest(
  request: NativeJsGameStepTranslationRequest,
): void {
  assertSafeJsBridgeHandle(request.resumeHandleId, 'Native JavaScript GameStep pending translation requires a safe resumeHandleId.')
  if (!isSafeJsBridgeText(request.key)) {
    throw new Error('Native JavaScript GameStep pending translation requires a safe translation key.')
  }
  assertOptionalJsonObjectOrArray(request.optionsJson, 'Native JavaScript GameStep pending translation optionsJson')
}

export function assertNativeJsGameStepPipelineEmitRequest(
  request: NativeJsGameStepPipelineEmitRequest,
): void {
  assertSafeJsBridgeHandle(request.resumeHandleId, 'Native JavaScript GameStep pending pipeline emit requires a safe resumeHandleId.')
  if (!isSafeJsBridgeText(request.event)) {
    throw new Error('Native JavaScript GameStep pending pipeline emit requires a safe event name.')
  }
  assertOptionalJsonValue(request.payloadJson, 'Native JavaScript GameStep pending pipeline emit payloadJson')
}

export function assertNativeJsPipelineSubscriptionChange(
  change: NativeJsPipelineSubscriptionChange,
): void {
  if (change.op !== 'subscribe' && change.op !== 'unsubscribe') {
    throw new Error('Native JavaScript pipeline subscription change requires op "subscribe" or "unsubscribe".')
  }
  assertSafeJsBridgeHandle(change.subscriptionId, 'Native JavaScript pipeline subscription change requires a safe subscriptionId.')
  assertSafeJsBridgeHandle(change.moduleNamespaceId, 'Native JavaScript pipeline subscription change requires a safe moduleNamespaceId.')
  if (!isSafeJsBridgeText(change.event)) {
    throw new Error('Native JavaScript pipeline subscription change requires a safe event name.')
  }
}

export function assertNativeJsPipelineListenerDispatchRequest(
  request: NativeJsPipelineListenerDispatchRequest,
): void {
  assertSafeJsBridgeHandle(request.subscriptionId, 'Native JavaScript pipeline listener dispatch requires a safe subscriptionId.')
  assertOptionalJsonObject(request.contextJson, 'Native JavaScript pipeline listener dispatch contextJson')
}

export function assertNativeJsGameStepHelperCallRequest(
  request: NativeJsGameStepHelperCallRequest,
): void {
  assertSafeJsBridgeHandle(request.resumeHandleId, 'Native JavaScript GameStep pending helper call requires a safe resumeHandleId.')
  if (!isSafeJsBridgeText(request.module)) {
    throw new Error('Native JavaScript GameStep pending helper call requires a safe module name.')
  }
  if (!isSafeJsBridgeHandle(request.exportName)) {
    throw new Error('Native JavaScript GameStep pending helper call requires a safe exportName.')
  }
  if (['__proto__', 'prototype', 'constructor'].includes(request.exportName)) {
    throw new Error(`Native JavaScript GameStep helper export "${request.exportName}" is blocked at the bridge boundary.`)
  }
  assertOptionalJsonArray(request.argsJson, 'Native JavaScript GameStep pending helper call argsJson')
}

export function assertNativeJsGameStepCommand(
  command: NativeJsGameStepCommand,
): void {
  if (!command || typeof command !== 'object') {
    throw new Error('Native JavaScript GameStep command must be an object.')
  }
  if (command.target !== 'engine') {
    throw new Error('Native JavaScript GameStep command target must be "engine".')
  }
  if (!isNativeJsGameStepEngineCommandMethod(command.method)) {
    throw new Error(`Native JavaScript GameStep command method "${String(command.method)}" is not allowlisted.`)
  }
  assertOptionalJsonArray(command.argsJson, `Native JavaScript GameStep command ${command.method} argsJson`)
}

export function isNativeJsGameStepEngineCommandMethod(
  value: unknown,
): value is NativeJsGameStepEngineCommandMethod {
  return typeof value === 'string'
    && (NATIVE_JS_GAME_STEP_ENGINE_COMMAND_METHODS as readonly string[]).includes(value)
}

export function validateNativeJsEvaluationRequest(
  request: NativeJsEvaluationRequest,
  options: ValidateNativeJsEvaluationRequestOptions = {},
): NativeJsEvaluationValidationResult {
  const errors: NativeJsEvaluationError[] = []
  const assetName = request.module.assetName
  const forbiddenExtensions = normalizeForbiddenNativePayloadExtensions(options.forbiddenExtensions)

  if (!assetName) {
    errors.push({
      code: 'missingAssetName',
      message: 'Native JavaScript module evaluation requires a package-relative assetName.',
    })
  }
  else {
    if (isForbiddenNativeJsModuleAssetName(assetName)) {
      errors.push({
        code: 'forbiddenAssetName',
        assetName,
        message: `Native JavaScript module assetName "${assetName}" must be package-relative and use forward-slash package paths.`,
      })
    }
    if (isForbiddenNativePayload(assetName, forbiddenExtensions)) {
      errors.push({
        code: 'forbiddenNativePayload',
        assetName,
        message: `Native JavaScript module assetName "${assetName}" must not reference a native payload.`,
      })
    }
    if (!isNativeJsModuleAsset(assetName)) {
      errors.push({
        code: 'unsupportedModuleAsset',
        assetName,
        message: `Native JavaScript module assetName "${assetName}" must reference a JavaScript or Hermes bytecode module asset (.js, .mjs, .cjs, or .hbc).`,
      })
    }
  }

  if (!Number.isSafeInteger(request.limits.maxExecutionTimeMs) || request.limits.maxExecutionTimeMs < 0 || request.limits.maxExecutionTimeMs > 60_000) {
    errors.push({ code: 'invalidArguments', assetName, message: 'Native JavaScript maxExecutionTimeMs must be an integer between 0 and 60000 (0 = unlimited).' })
  }

  const maxModuleBytes = request.limits.maxModuleBytes
  collectJsModuleByteLimitErrors(errors, assetName, 'module bytes', request.module.bytes.length, maxModuleBytes)
  collectJsModuleByteLimitErrors(errors, assetName, 'code bytes', utf8ByteLength(request.module.code), maxModuleBytes)

  return {
    ok: errors.length === 0,
    errors,
  }
}

export function assertNativeJsEvaluationRequest(
  request: NativeJsEvaluationRequest,
  options: ValidateNativeJsEvaluationRequestOptions = {},
): void {
  const result = validateNativeJsEvaluationRequest(request, options)
  if (!result.ok) {
    throw new Error(result.errors.map(error => error.message).join('; '))
  }
}

function normalizeForbiddenNativePayloadExtensions(
  forbiddenExtensions: readonly string[] | ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  return new Set(Array.from(forbiddenExtensions || DEFAULT_FORBIDDEN_NATIVE_PAYLOAD_EXTENSIONS)
    .map(extension => extension.toLowerCase()))
}

function isForbiddenNativeJsModuleAssetName(assetName: string): boolean {
  return assetName.includes('\\') || isForbiddenNativeAssetReference(assetName)
}

export function isHermesBytecodeModuleAsset(assetName: string): boolean {
  const normalized = stripAssetReferenceSuffix(assetName).toLowerCase().split(/[\\/]/).pop() || ''
  return normalized.endsWith('.hbc')
}

function isNativeJsModuleAsset(assetName: string): boolean {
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

function collectJsModuleByteLimitErrors(
  errors: NativeJsEvaluationError[],
  assetName: string,
  field: string,
  actualBytes: number,
  maxModuleBytes: number,
): void {
  if (actualBytes <= maxModuleBytes)
    return
  errors.push({
    code: 'moduleTooLarge',
    assetName,
    detail: `${field}: ${actualBytes}; maxModuleBytes: ${maxModuleBytes}`,
    message: `Native JavaScript module "${assetName || '<missing>'}" ${field} length ${actualBytes} exceeds maxModuleBytes ${maxModuleBytes}.`,
  })
}

function isSafeJsBridgeHandle(value: string): boolean {
  return isSafeJsBridgeText(value)
}

function isSafeJsBridgeText(value: string): boolean {
  return value.trim() === value
    && value.length > 0
    && value.length <= 256
    // eslint-disable-next-line no-control-regex
    && !/[\u0000-\u001F\u007F]/.test(value)
}

function assertSafeJsBridgeHandle(value: string, message: string): void {
  if (!isSafeJsBridgeHandle(value)) {
    throw new Error(message)
  }
}

function stringifyOptionalJsonObject(value: unknown, label: string): string | undefined {
  if (value === undefined)
    return undefined
  const json = JSON.stringify(value)
  if (json === undefined) {
    throw new Error(`${label} must be JSON-serializable.`)
  }
  assertOptionalJsonObject(json, `${label} JSON`)
  return json
}

function stringifyOptionalJsonValue(value: unknown, label: string): string | undefined {
  if (value === undefined)
    return undefined
  const json = JSON.stringify(value)
  if (json === undefined) {
    throw new Error(`${label} must be JSON-serializable.`)
  }
  assertOptionalJsonValue(json, `${label} JSON`)
  return json
}

function assertOptionalJsonObject(json: string | undefined, label: string): void {
  if (json === undefined)
    return
  const trimmed = json.trim()
  if (!trimmed.startsWith('{')) {
    throw new Error(`${label} must be a JSON object.`)
  }
  const parsed = JSON.parse(trimmed)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
}

function assertOptionalJsonArray(json: string | undefined, label: string): void {
  if (json === undefined)
    return
  const trimmed = json.trim()
  if (!trimmed.startsWith('[')) {
    throw new Error(`${label} must be a JSON array.`)
  }
  const parsed = JSON.parse(trimmed)
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${label} must be a JSON array.`)
  }
}

function assertOptionalJsonObjectOrArray(json: string | undefined, label: string): void {
  if (json === undefined)
    return
  const trimmed = json.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    throw new Error(`${label} must be a JSON object or array.`)
  }
  const parsed = JSON.parse(trimmed)
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`${label} must be a JSON object or array.`)
  }
}

function assertOptionalJsonValue(json: string | undefined, label: string): void {
  if (json === undefined)
    return
  const trimmed = json.trim()
  if (!trimmed) {
    throw new Error(`${label} must be valid JSON.`)
  }
  JSON.parse(trimmed)
}

function utf8ByteLength(input: string): number {
  let bytes = 0
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index)
    if (code < 0x80) {
      bytes += 1
    }
    else if (code < 0x800) {
      bytes += 2
    }
    else if (code >= 0xD800 && code <= 0xDBFF) {
      const next = input.charCodeAt(index + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4
        index += 1
      }
      else {
        bytes += 3
      }
    }
    else {
      bytes += 3
    }
  }
  return bytes
}
