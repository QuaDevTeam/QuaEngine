import type { RuntimePackageUiSurfaceManifest } from '@quajs/assets'
import type {
  DisabledTargetRecord,
  EngineContext,
  JsonSerializableRecord,
  LoadLifecycleContext,
  QuaEngineInterface,
  RendererUiIntentPayload,
  RuntimeLoadedUiSurfaceModule,
} from '@quajs/engine'
import type { EventListener, PipelineContext } from '@quajs/pipeline'
import type { BackdropProps, ButtonProps, FilePickerProps, QuiChildren, QuiNode, ScrollProps, SliderProps, TableCellProps, TextFieldProps } from '@quajs/quaui'
import type { NativeQssDocument, NativeUiSurfaceProjection, QuiActionsBinder } from '@quajs/quaui/runtime'
import { createRuntimeSurfaceKey, isValidRuntimeSurfaceKey } from '@quajs/assets'
import { BaseEnginePlugin, LogicToRenderEvents, onLogicToRender, RenderToLogicEvents, UI_OVERLAY_HOST_SCENE_ID } from '@quajs/engine'
import { Fragment } from '@quajs/quaui'
import { analyzeQssSource, compileQuiTsxProjection, createQuiActions } from '@quajs/quaui/runtime'

export const UI_SURFACE_PLUGIN_ID = 'ui-surface' as const

export interface UiSurfaceRenderContext<TProps extends Record<string, unknown> = Record<string, unknown>> {
  readonly surfaceId: string
  readonly surfaceKey: string
  readonly packageId?: string
  readonly engine: QuaEngineInterface
  readonly props: Readonly<TProps>
  readonly locale: string
  readonly viewport: { readonly width: number, readonly height: number }
  /** Read a scope snapshot from engine-owned `state.engine.scopes`. */
  getScope: <T extends JsonSerializableRecord = JsonSerializableRecord>(scopeId: string) => T | undefined
  /** Read a dot-path value from a scope. */
  getScopeValue: <T = unknown>(scopeId: string, path: string) => T | undefined
  /** Render all active contributions targeting a named cross-package UI slot. */
  renderSlot: (slotId: string, fallback?: QuiNode | null) => QuiNode | null
  /** Close this surface. */
  close: () => Promise<void>
  /** Update this surface's props and trigger re-projection. */
  updateProps: (patch: Partial<TProps>) => Promise<void>
}

export interface UiSurfaceIntentContext<TProps extends Record<string, unknown> = Record<string, unknown>> {
  readonly surfaceId: string
  readonly surfaceKey: string
  readonly packageId?: string
  readonly engine: QuaEngineInterface
  readonly props: Readonly<TProps>
  close: () => Promise<void>
  updateProps: (patch: Partial<TProps>) => Promise<void>
}

export interface UiSurfaceDefinition<TProps extends Record<string, unknown> = Record<string, unknown>> {
  id: string
  /** Optional explicit key; runtime packages default to `runtime/<packageId>/<id>` (no colons). */
  surfaceKey?: string
  packageId?: string
  requiredRuntimePackages?: readonly string[]
  slot?: 'overlay' | 'hud' | 'dialog' | 'panel' | 'custom'
  /** When set, registers this UI surface as a cross-package contribution inside `<UiSlot name={slotTarget} />`. */
  slotTarget?: string
  /** Ordering/priority for `<UiSlot>` contributions (higher renders first). */
  order?: number
  modal?: boolean
  hostMode?: 'none' | 'overlay' | 'scene'
  overlayStack?: 'hud' | 'modal' | 'toast' | 'custom'
  zIndex?: number
  watchScopes?: readonly string[]
  qss?: NativeQssDocument | string | ReadonlyArray<NativeQssDocument | string>
  render: (ctx: UiSurfaceRenderContext<TProps>) => QuiNode | null
  onIntent?: (payload: RendererUiIntentPayload, ctx: UiSurfaceIntentContext<TProps>) => void | Promise<void>
  metadata?: Record<string, unknown>
}

export interface UiSlotContribution {
  id: string
  ownerPackageId?: string
  priority?: number
  watchScopes?: readonly string[]
  qss?: NativeQssDocument | string | ReadonlyArray<NativeQssDocument | string>
  render: (ctx: UiSurfaceRenderContext) => QuiNode | null
}

export interface OpenUiSurfaceStateRecord {
  surfaceId: string
  surfaceKey: string
  overlayId: string
  props: Record<string, unknown>
  packageId?: string
  requiredRuntimePackages?: string[]
  openedAt: number
}

export interface UiSurfacePluginProjection {
  revision: number
  openSurfaces: Record<string, OpenUiSurfaceStateRecord>
}

export interface UiSlotProps {
  id?: string
  /** Alias for `id` (both `<UiSlot id="..." />` and `<UiSlot name="..." />` are accepted). */
  name?: string
  ctx?: UiSurfaceRenderContext
  fallback?: QuiNode | null
}

interface ActiveSurfaceRuntime {
  surfaceId: string
  surfaceKey: string
  overlayId: string
  actions: QuiActionsBinder
  actionOwnerPackages: Map<string, string>
  scopeDisposers: Array<() => void>
  watchedScopes: Set<string>
  lastProjection?: NativeUiSurfaceProjection
  /** The logical stage the surface was last compiled for. */
  viewport?: { readonly width: number, readonly height: number }
  reprojectScheduled: boolean
  pendingSlotIds: Set<string>
  requiredRuntimePackages: string[]
}

const ACTION_OWNER_PACKAGE_SYMBOL = Symbol.for('qua.ui-surface.action-owner-package')
type CallbackKey<Props> = Props extends unknown ? Extract<keyof Props, `on${string}`> : never
// Every callback prop of QuaUI. The type rejects a list that misses one.
const QUI_ACTION_PROPS: Record<CallbackKey<BackdropProps | ButtonProps | FilePickerProps | ScrollProps | SliderProps | TableCellProps | TextFieldProps>, true> = {
  onClick: true,
  onDismiss: true,
  onChange: true,
  onCancel: true,
  onCommit: true,
  onSubmit: true,
  onKeyDown: true,
  onPointerDown: true,
  onPointerUp: true,
  onPointerMove: true,
  onPointerEnter: true,
  onPointerLeave: true,
  onWheel: true,
  onContextMenu: true,
  onDoubleClick: true,
  onDragStart: true,
  onDrag: true,
  onDragEnd: true,
  onDragEnter: true,
  onDragLeave: true,
  onDrop: true,
  onResize: true,
  onScroll: true,
  onFocus: true,
  onBlur: true,
  onMount: true,
  onUpdate: true,
  onUnmount: true,
}
const QUI_ACTION_PROP_KEYS = Object.keys(QUI_ACTION_PROPS)

function tagQuiTreeActionOwner(node: QuiNode | null, ownerPackageId: string): QuiNode | null {
  if (!node || typeof node !== 'object') {
    return node
  }
  if (Array.isArray(node)) {
    return node.map(item => tagQuiTreeActionOwner(item as QuiNode, ownerPackageId)) as unknown as QuiNode
  }
  const obj = node as unknown as Record<string, unknown>
  const props = obj.props as Record<string, unknown> | undefined
  if (props && typeof props === 'object') {
    for (const key of QUI_ACTION_PROP_KEYS) {
      const val = props[key]
      if (typeof val === 'function' && !(ACTION_OWNER_PACKAGE_SYMBOL in val)) {
        ;(val as unknown as Record<symbol, string>)[ACTION_OWNER_PACKAGE_SYMBOL] = ownerPackageId
      }
    }
    if (Array.isArray(props.options)) {
      for (const opt of props.options) {
        if (opt && typeof opt === 'object') {
          const intent = (opt as Record<string, unknown>).intent
          if (typeof intent === 'function' && !(ACTION_OWNER_PACKAGE_SYMBOL in intent)) {
            ;(intent as unknown as Record<symbol, string>)[ACTION_OWNER_PACKAGE_SYMBOL] = ownerPackageId
          }
        }
      }
    }
    if (props.children !== undefined) {
      tagQuiTreeActionOwner(props.children as QuiNode, ownerPackageId)
    }
  }
  if (Array.isArray(obj.children)) {
    for (const child of obj.children) {
      tagQuiTreeActionOwner(child as QuiNode, ownerPackageId)
    }
  }
  return node
}

function createOwnerTrackingActionsBinder(
  base: QuiActionsBinder,
  actionOwnerPackages: Map<string, string>,
  defaultOwnerPackageId?: string,
): QuiActionsBinder {
  return {
    bind(nodeId, slot, callback) {
      const intent = base.bind(nodeId, slot, callback)
      const explicitOwner = (callback as unknown as Record<symbol, string | undefined>)[ACTION_OWNER_PACKAGE_SYMBOL]
      const owner = explicitOwner ?? defaultOwnerPackageId
      if (owner && intent.action) {
        actionOwnerPackages.set(intent.action, owner)
      }
      return intent
    },
    dispatch: (action, payload) => base.dispatch(action, payload),
    has: action => base.has(action),
    clear() {
      actionOwnerPackages.clear()
      base.clear()
    },
    get size() {
      return base.size
    },
  }
}

interface ActiveRenderSession {
  plugin: UiSurfacePlugin
  context: UiSurfaceRenderContext
  contributorPackages: Set<string>
  extraQss: NativeQssDocument[]
  referencedSlots: Set<string>
  referencedScopes: Set<string>
}

const activeRenderSessionStack: ActiveRenderSession[] = []

/**
 * Cross-package composition slot component usable directly inside QuaUI TSX.
 *
 * ```tsx
 * <Column id="hud">
 *   <UiSlot id="hud:badges" fallback={<Text>None</Text>} />
 * </Column>
 * ```
 */
export function UiSlot(props: UiSlotProps): QuiNode | null {
  const slotId = props.id || props.name
  if (!slotId) {
    return props.fallback ?? null
  }
  const session = activeRenderSessionStack[activeRenderSessionStack.length - 1]
  if (session) {
    return session.plugin.renderSlotWithinSession(session, slotId, props.fallback ?? null)
  }
  if (props.ctx) {
    return props.ctx.renderSlot(slotId, props.fallback ?? null)
  }
  return props.fallback ?? null
}

export function defineUiSurface<TProps extends Record<string, unknown> = Record<string, unknown>>(
  definition: UiSurfaceDefinition<TProps>,
): UiSurfaceDefinition<TProps> {
  return definition
}

export class UiSurfacePlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-ui-surface'
  readonly id = UI_SURFACE_PLUGIN_ID
  readonly version = '1.0.0'
  readonly description = 'Logic-layer QuaUI TSX surface lifecycle, reactive scope projection, cross-package UiSlot, and Fault Boundary'

  private readonly definitions = new Map<string, UiSurfaceDefinition<any>>()
  private readonly activeSurfaces = new Map<string, ActiveSurfaceRuntime>()
  /** Contributions per slot, keyed by owner and id so packages can reuse an id. */
  private readonly slotContributions = new Map<string, Map<string, UiSlotContribution>>()
  private readonly parsedQssCache = new Map<string, NativeQssDocument>()
  private readonly disposers: Array<() => void> = []
  private readonly pendingFaults: Array<Promise<void>> = []
  private hostEngine?: QuaEngineInterface
  /**
   * Surfaces going off screen. Hiding the last modal overlay returns to the checkpoint taken when it
   * opened, where the surface is still open.
   */
  private readonly hiding = new Map<string, 'close' | 'suspend'>()
  /** Closes a package surface whose id the host took over. */
  private takeover?: Promise<void>

  protected override setup(ctx: EngineContext): void {
    const intentListener: EventListener<RendererUiIntentPayload> = (pipelineCtx: PipelineContext<RendererUiIntentPayload>) => {
      return this.handleUiIntent(pipelineCtx.event.payload)
    }
    ctx.pipeline.on(RenderToLogicEvents.UI_INTENT, intentListener)
    this.disposers.push(() => ctx.pipeline.off(RenderToLogicEvents.UI_INTENT, intentListener))

    const assetListener = (change: { assetId?: string, path?: string }) => {
      if (change.assetId?.startsWith('locale:') || change.path === 'locale') {
        void this.reprojectAllOpenSurfaces()
      }
    }
    ctx.assets.on('asset:changed', assetListener)
    this.disposers.push(() => ctx.assets.off('asset:changed', assetListener))

    this.disposers.push(onLogicToRender(ctx.pipeline, LogicToRenderEvents.SCENE_CHANGE, async (payload) => {
      if (payload?.toScene === UI_OVERLAY_HOST_SCENE_ID || payload?.fromScene === UI_OVERLAY_HOST_SCENE_ID) {
        return
      }
      await this.syncWithProjectionState()
    }))

    // Percentages, viewport units and media queries resolve when a surface compiles.
    this.disposers.push(onLogicToRender(ctx.pipeline, LogicToRenderEvents.VIEW_UPDATE, ({ view }) => {
      for (const { surfaceId, viewport } of this.activeSurfaces.values()) {
        if (viewport && (viewport.width !== view.layout.width || viewport.height !== view.layout.height)) {
          this.scheduleReproject(surfaceId)
        }
      }
    }))
  }

  override async destroy(): Promise<void> {
    while (this.disposers.length > 0) {
      this.disposers.pop()?.()
    }
    for (const runtime of this.activeSurfaces.values()) {
      this.cleanupSurfaceRuntime(runtime)
    }
    this.activeSurfaces.clear()
    this.definitions.clear()
    this.slotContributions.clear()
    this.parsedQssCache.clear()
    this.hostEngine = undefined
    await super.destroy?.()
  }

  getProjection(): UiSurfacePluginProjection {
    const existing = this.getEngine().getPluginProjection<UiSurfacePluginProjection>(UI_SURFACE_PLUGIN_ID)
    return existing
      ? {
          revision: existing.revision,
          openSurfaces: { ...existing.openSurfaces },
        }
      : {
          revision: 0,
          openSurfaces: {},
        }
  }

  /**
   * Register a surface. A package cannot take an id that the host or another package owns.
   * The host may take over a package's id.
   */
  registerSurface<TProps extends Record<string, unknown> = Record<string, unknown>>(
    definition: UiSurfaceDefinition<TProps>,
  ): () => void {
    const existing = this.definitions.get(definition.id)
    if (existing && definition.packageId && existing.packageId !== definition.packageId) {
      throw new Error(
        `Runtime package "${definition.packageId}" cannot register UI surface "${definition.id}": ${existing.packageId ? `runtime package "${existing.packageId}"` : 'the host'} already owns this id. Use a unique id, contribute to a <UiSlot>, or replace the surface with "disables" and "replacedBy".`,
      )
    }
    const resolvedKey = resolveSurfaceKey(definition)
    if (existing && existing.packageId !== definition.packageId)
      this.takeover = this.suspendSurface(definition.id).catch(() => {})
    const normalized: UiSurfaceDefinition<TProps> = {
      ...definition,
      surfaceKey: resolvedKey,
    }
    this.definitions.set(definition.id, normalized)
    return () => {
      if (this.definitions.get(definition.id) === normalized) {
        this.definitions.delete(definition.id)
      }
    }
  }

  getRegisteredSurfaces(): UiSurfaceDefinition[] {
    return Array.from(this.definitions.values())
  }

  registerSlotContribution(slotId: string, contribution: UiSlotContribution): () => void {
    let map = this.slotContributions.get(slotId)
    if (!map) {
      map = new Map()
      this.slotContributions.set(slotId, map)
    }
    const key = slotContributionKey(contribution)
    map.set(key, contribution)
    this.scheduleReprojectForSlot(slotId)
    return () => {
      const current = this.slotContributions.get(slotId)
      if (current?.get(key) === contribution) {
        current.delete(key)
        if (current.size === 0) {
          this.slotContributions.delete(slotId)
        }
        this.scheduleReprojectForSlot(slotId)
      }
    }
  }

  getSlotContributions(slotId: string): UiSlotContribution[] {
    const canonicalSlotId = this.resolveSlotAlias(slotId)
    const entries = new Map<string, UiSlotContribution>()
    for (const key of canonicalSlotId === slotId ? [slotId] : [slotId, canonicalSlotId]) {
      const map = this.slotContributions.get(key)
      if (!map)
        continue
      for (const [contributionKey, contribution] of map.entries()) {
        entries.set(contributionKey, contribution)
      }
    }
    return Array.from(entries.values())
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
  }

  async openSurface<TProps extends Record<string, unknown> = Record<string, unknown>>(
    surfaceId: string,
    props: TProps = {} as TProps,
  ): Promise<NativeUiSurfaceProjection | undefined> {
    const definition = this.definitions.get(surfaceId)
    if (!definition) {
      throw new Error(`UI surface "${surfaceId}" is not registered.`)
    }
    if (this.isSurfaceDisabled(definition)) {
      return undefined
    }
    if (this.takeover) {
      await this.takeover
      this.takeover = undefined
    }

    const surfaceKey = definition.surfaceKey || resolveSurfaceKey(definition)
    const overlayId = createOverlayId(surfaceId)
    const projectionState = this.getProjection()
    const existing = projectionState.openSurfaces[surfaceId]
    const nextOpenRecord: OpenUiSurfaceStateRecord = {
      surfaceId,
      surfaceKey,
      overlayId,
      props: cloneRecord(props),
      ...(definition.packageId ? { packageId: definition.packageId } : {}),
      openedAt: ownsOpenRecord(definition, existing) ? existing.openedAt : Date.now(),
    }
    await this.commitOpenSurfaces({
      ...projectionState.openSurfaces,
      [surfaceId]: nextOpenRecord,
    })

    return await this.projectSurface(surfaceId)
  }

  async updateSurface(surfaceId: string, propsPatch: Record<string, unknown>): Promise<NativeUiSurfaceProjection | undefined> {
    const projectionState = this.getProjection()
    const existing = projectionState.openSurfaces[surfaceId]
    const definition = this.definitions.get(surfaceId)
    if (!existing || (definition && !ownsOpenRecord(definition, existing))) {
      return await this.openSurface(surfaceId, propsPatch)
    }
    const nextRecord: OpenUiSurfaceStateRecord = {
      ...existing,
      props: {
        ...existing.props,
        ...cloneRecord(propsPatch),
      },
    }
    await this.commitOpenSurfaces({
      ...projectionState.openSurfaces,
      [surfaceId]: nextRecord,
    })
    return await this.projectSurface(surfaceId)
  }

  async closeSurface(surfaceId: string): Promise<void> {
    const { openSurfaces } = this.getProjection()
    if (surfaceId in openSurfaces) {
      const nextOpen = { ...openSurfaces }
      delete nextOpen[surfaceId]
      await this.commitOpenSurfaces(nextOpen)
    }
    await this.hideSurface(surfaceId, 'close')
  }

  /** Take a surface off screen. Its open record stays, so it returns with its props. */
  private async suspendSurface(surfaceId: string): Promise<void> {
    await this.hideSurface(surfaceId, 'suspend')
  }

  private async hideSurface(surfaceId: string, reason: 'close' | 'suspend'): Promise<void> {
    const engine = this.getEngine()
    const runtime = this.activeSurfaces.get(surfaceId)
    const overlayId = runtime?.overlayId || createOverlayId(surfaceId)
    if (runtime) {
      this.cleanupSurfaceRuntime(runtime)
      this.activeSurfaces.delete(surfaceId)
    }
    if (!engine.getViewState().ui.overlays?.[overlayId]) {
      return
    }
    this.hiding.set(surfaceId, reason)
    try {
      await engine.hideUI(overlayId)
    }
    finally {
      this.hiding.delete(surfaceId)
    }
  }

  /**
   * Called by `RuntimeContentManager` when activating a dynamic QPK with `uiSurfaces[]`.
   */
  async activatePackageSurfaces(
    packageId: string,
    surfaces: readonly RuntimePackageUiSurfaceManifest[],
    loader: (surface: RuntimePackageUiSurfaceManifest) => Promise<RuntimeLoadedUiSurfaceModule>,
    options: { bundleName?: string } = {},
  ): Promise<void> {
    const engine = this.getEngine()
    const assets = engine.getAssets()
    this.deactivatedPackages.delete(packageId)
    this.purgeRegisteredPackageEntries(packageId)

    for (const surfaceManifest of surfaces) {
      const loaded = await loader(surfaceManifest)
      const qssDocs: NativeQssDocument[] = []
      for (const qssAsset of surfaceManifest.qssAssets || []) {
        const qssText = await assets.getText('data', qssAsset, {
          bundleName: options.bundleName,
          targetPackageId: packageId,
        })
        qssDocs.push(this.parseQss(qssText))
      }

      const extracted = extractSurfaceDefinitionFromModule(loaded, surfaceManifest, packageId, qssDocs)
      const slotTarget = surfaceManifest.slotTarget || extracted.slotTarget
      if (slotTarget) {
        this.registerSlotContribution(slotTarget, {
          id: extracted.id,
          ownerPackageId: packageId,
          priority: extracted.order ?? surfaceManifest.order ?? 0,
          watchScopes: extracted.watchScopes,
          qss: extracted.qss,
          render: extracted.render,
        })
        continue
      }

      this.registerSurface(extracted)
      if (ownsOpenRecord(extracted, this.getProjection().openSurfaces[extracted.id])) {
        await this.projectSurface(extracted.id)
      }
      else if (surfaceManifest.openOnActivate && !this.isSurfaceDisabled(extracted)) {
        await this.openSurface(extracted.id)
      }
    }
  }

  private readonly deactivatedPackages = new Set<string>()

  private purgeRegisteredPackageEntries(packageId: string): void {
    for (const [slotId, map] of [...this.slotContributions.entries()]) {
      let changed = false
      for (const [contribId, contrib] of [...map.entries()]) {
        if (contrib.ownerPackageId === packageId) {
          map.delete(contribId)
          changed = true
        }
      }
      if (map.size === 0) {
        this.slotContributions.delete(slotId)
      }
      if (changed) {
        this.scheduleReprojectForSlot(slotId)
      }
    }
    for (const [surfaceId, def] of [...this.definitions.entries()]) {
      if (def.packageId === packageId) {
        this.definitions.delete(surfaceId)
      }
    }
  }

  /** Take a stopped package's surfaces off screen. They return when it runs again. */
  async deactivatePackageSurfaces(packageId: string): Promise<void> {
    this.deactivatedPackages.add(packageId)
    for (const [surfaceId, def] of [...this.definitions.entries()]) {
      if (def.packageId === packageId && this.activeSurfaces.has(surfaceId)) {
        await this.suspendSurface(surfaceId)
      }
    }
    await this.reprojectSurfacesReferencingPackage(packageId)
  }

  /** Drop what a package registered. Its next activation registers it again. */
  async clearRuntimePackage(packageId: string): Promise<void> {
    await this.deactivatePackageSurfaces(packageId)
    this.purgeRegisteredPackageEntries(packageId)
    this.deactivatedPackages.delete(packageId)
  }

  /** The package leaves the game, so its surfaces do not come back. */
  override async onRuntimePackageUnload(ctx: EngineContext): Promise<void> {
    const packageId = ctx.runtimePackage?.package.id
    if (!packageId)
      return
    await this.clearRuntimePackage(packageId)
    const { openSurfaces } = this.getProjection()
    const remaining = Object.entries(openSurfaces).filter(([, record]) => record.packageId !== packageId)
    if (remaining.length < Object.keys(openSurfaces).length) {
      await this.commitOpenSurfaces(Object.fromEntries(remaining))
    }
  }

  override async onRuntimePackageDisable(record: DisabledTargetRecord): Promise<void> {
    if (record.targetKind === 'package') {
      await this.deactivatePackageSurfaces(record.targetId)
      // The engine also removed host overlays that depended on the package.
      await this.reprojectAllOpenSurfaces()
      return
    }
    if (record.targetKind === 'ui-surface') {
      if (this.activeSurfaces.has(record.targetId)) {
        await this.suspendSurface(record.targetId)
      }
      await this.reprojectAllOpenSurfaces()
      return
    }
    if (record.targetKind === 'slot-contribution') {
      await this.reprojectAllOpenSurfaces()
    }
  }

  override async onRuntimePackageEnable(target: { targetKind: DisabledTargetRecord['targetKind'], targetId: string }): Promise<void> {
    if (target.targetKind === 'package' || target.targetKind === 'slot-contribution' || target.targetKind === 'ui-surface') {
      await this.reprojectAllOpenSurfaces()
    }
  }

  override async onAfterRollback(): Promise<void> {
    await this.syncWithProjectionState()
  }

  override async onAfterJump(): Promise<void> {
    await this.syncWithProjectionState()
  }

  override async onAfterLoad(_ctx: LoadLifecycleContext): Promise<void> {
    await this.syncWithProjectionState()
  }

  /** Internal helper called by `<UiSlot>` and `ctx.renderSlot`. */
  renderSlotWithinSession(
    session: ActiveRenderSession,
    slotId: string,
    fallback: QuiNode | null,
  ): QuiNode | null {
    session.referencedSlots.add(slotId)
    const contributions = this.getSlotContributions(slotId)
    const renderedNodes: QuiNode[] = []
    const engine = this.getEngine()

    for (const contribution of contributions) {
      if (
        contribution.ownerPackageId
        && (
          this.deactivatedPackages.has(contribution.ownerPackageId)
          || engine.isRuntimeTargetDisabled('package', contribution.ownerPackageId)
        )
      ) {
        continue
      }
      if (
        engine.isRuntimeTargetDisabled('ui-surface', contribution.id)
        || engine.isRuntimeTargetDisabled('slot-contribution', contribution.id)
      ) {
        continue
      }
      for (const scopeId of contribution.watchScopes || []) {
        session.referencedScopes.add(scopeId)
      }
      try {
        const contribEngine = contribution.ownerPackageId && engine.getRuntimePackageEngine
          ? engine.getRuntimePackageEngine(contribution.ownerPackageId)
          : engine
        const contribCtx: UiSurfaceRenderContext = {
          ...session.context,
          engine: contribEngine,
          packageId: contribution.ownerPackageId ?? session.context.packageId,
          getScope: <T extends JsonSerializableRecord = JsonSerializableRecord>(scopeId: string) => {
            session.referencedScopes.add(scopeId)
            return contribEngine.getScopeState<T>(scopeId)
          },
          getScopeValue: <T = unknown>(scopeId: string, path: string) => {
            session.referencedScopes.add(scopeId)
            return contribEngine.getScopeValue<T>(scopeId, path)
          },
        }
        const rawNode = contribution.render(contribCtx)
        const node = rawNode && contribution.ownerPackageId
          ? tagQuiTreeActionOwner(rawNode, contribution.ownerPackageId)
          : rawNode
        if (node) {
          renderedNodes.push(node)
          if (contribution.ownerPackageId) {
            session.contributorPackages.add(contribution.ownerPackageId)
          }
          if (contribution.qss) {
            for (const doc of this.normalizeQssInput(contribution.qss)) {
              session.extraQss.push(doc)
            }
          }
        }
      }
      catch (error) {
        if (contribution.ownerPackageId) {
          this.pendingFaults.push(
            engine.quarantineRuntimePackage(contribution.ownerPackageId, 'ui-render', error, {
              surfaceId: session.context.surfaceId,
              slotId,
              contributionId: contribution.id,
            }).then(() => {}),
          )
          continue
        }
        throw error
      }
    }

    if (renderedNodes.length === 0) {
      return fallback
    }
    if (renderedNodes.length === 1) {
      return renderedNodes[0]
    }
    return Fragment({ children: renderedNodes as unknown as QuiChildren })
  }

  async projectSurface(surfaceId: string): Promise<NativeUiSurfaceProjection | undefined> {
    const definition = this.definitions.get(surfaceId)
    if (!definition) {
      return undefined
    }
    const engine = this.getEngine()
    if (this.isSurfaceDisabled(definition)) {
      return undefined
    }
    const projectionState = this.getProjection()
    const openRecord = projectionState.openSurfaces[surfaceId]
    if (!ownsOpenRecord(definition, openRecord)) {
      return undefined
    }

    let runtime = this.activeSurfaces.get(surfaceId)
    if (!runtime || runtime.surfaceKey !== openRecord.surfaceKey) {
      if (runtime)
        this.cleanupSurfaceRuntime(runtime)
      runtime = {
        surfaceId,
        surfaceKey: openRecord.surfaceKey,
        overlayId: openRecord.overlayId,
        actions: createQuiActions({ scope: openRecord.surfaceKey }),
        actionOwnerPackages: new Map(),
        scopeDisposers: [],
        watchedScopes: new Set(),
        reprojectScheduled: false,
        pendingSlotIds: new Set(),
        requiredRuntimePackages: [],
      }
      this.activeSurfaces.set(surfaceId, runtime)
    }

    const layout = engine.getViewState().layout
    const viewport = { width: layout.width, height: layout.height }
    // Record it before rendering, so a surface that fails for this stage is not retried on every view update.
    runtime.viewport = viewport
    const nextActionOwnerPackages = new Map<string, string>()
    const nextActions = createOwnerTrackingActionsBinder(
      createQuiActions({ scope: runtime.surfaceKey }),
      nextActionOwnerPackages,
      definition.packageId,
    )
    const contributorPackages = new Set<string>(definition.requiredRuntimePackages || [])
    if (definition.packageId) {
      contributorPackages.add(definition.packageId)
    }
    const extraQss: NativeQssDocument[] = []
    const referencedSlots = new Set<string>()
    const referencedScopes = new Set<string>(definition.watchScopes || [])
    const surfaceEngine = definition.packageId && engine.getRuntimePackageEngine
      ? engine.getRuntimePackageEngine(definition.packageId)
      : engine

    const renderContext: UiSurfaceRenderContext = {
      surfaceId,
      surfaceKey: runtime.surfaceKey,
      packageId: definition.packageId,
      engine: surfaceEngine,
      props: openRecord.props,
      locale: engine.getLocale(),
      viewport,
      getScope: <T extends JsonSerializableRecord = JsonSerializableRecord>(scopeId: string) => {
        referencedScopes.add(scopeId)
        return surfaceEngine.getScopeState<T>(scopeId)
      },
      getScopeValue: <T = unknown>(scopeId: string, path: string) => {
        referencedScopes.add(scopeId)
        return surfaceEngine.getScopeValue<T>(scopeId, path)
      },
      renderSlot,
      close: () => this.closeSurface(surfaceId),
      updateProps: patch => this.updateSurface(surfaceId, patch as Record<string, unknown>).then(() => {}),
    }

    const session: ActiveRenderSession = {
      plugin: this,
      context: renderContext,
      contributorPackages,
      extraQss,
      referencedSlots,
      referencedScopes,
    }

    function renderSlot(slotId: string, fallback: QuiNode | null = null) {
      return session.plugin.renderSlotWithinSession(session, slotId, fallback)
    }

    let tree: QuiNode | null
    let projection: NativeUiSurfaceProjection
    activeRenderSessionStack.push(session)
    try {
      tree = definition.render(renderContext)
      const qssDocs = [...this.normalizeQssInput(definition.qss), ...extraQss]
      const requiredRuntimePackages = Array.from(contributorPackages)
      projection = compileQuiTsxProjection(tree, {
        qss: qssDocs.length > 0 ? qssDocs : undefined,
        viewport,
        actions: nextActions,
        contentPackageId: definition.packageId,
        requiredRuntimePackages: requiredRuntimePackages.length > 0 ? requiredRuntimePackages : undefined,
      })
    }
    catch (error) {
      activeRenderSessionStack.pop()
      await this.flushPendingFaults()
      if (definition.packageId) {
        await engine.quarantineRuntimePackage(definition.packageId, 'ui-render', error, { surfaceId })
        return undefined
      }
      throw error
    }
    activeRenderSessionStack.pop()
    await this.flushPendingFaults()
    // The surface was closed or suspended while faults were handled.
    if (this.activeSurfaces.get(surfaceId) !== runtime)
      return undefined

    // Atomic callback registry swap ONLY after compile succeeds
    runtime.actions = nextActions
    runtime.actionOwnerPackages = nextActionOwnerPackages
    runtime.lastProjection = projection
    runtime.pendingSlotIds = referencedSlots
    runtime.requiredRuntimePackages = Array.from(contributorPackages)
    this.syncScopeSubscriptions(runtime, referencedScopes)

    const isNonModalHud = definition.modal === false
      || definition.slot === 'hud'
      || definition.hostMode === 'none'
      || definition.overlayStack === 'hud'
      || definition.overlayStack === 'toast'

    const overlayConfig: Record<string, unknown> = {
      surface: {
        key: runtime.surfaceKey,
        root: projection.root,
      },
      hostMode: definition.hostMode ?? (isNonModalHud ? 'none' : 'overlay'),
      overlayStack: definition.overlayStack ?? (definition.slot === 'hud' ? 'hud' : isNonModalHud ? 'hud' : 'modal'),
      modal: definition.modal ?? !isNonModalHud,
      ...(definition.zIndex !== undefined ? { zIndex: definition.zIndex } : {}),
      ...(definition.packageId ? { contentPackageId: definition.packageId } : {}),
      ...(runtime.requiredRuntimePackages.length > 0 ? { requiredRuntimePackages: [...runtime.requiredRuntimePackages] } : {}),
      ...(definition.metadata ? { metadata: cloneRecord(definition.metadata) } : {}),
    }

    const existsInView = Boolean(engine.getViewState().ui.overlays?.[runtime.overlayId])
    if (existsInView) {
      await this.getHostEngine().updateUI(runtime.overlayId, overlayConfig)
    }
    else {
      await this.getHostEngine().showUI(runtime.overlayId, overlayConfig)
    }

    return projection
  }

  private async commitOpenSurfaces(openSurfaces: Record<string, OpenUiSurfaceStateRecord>): Promise<void> {
    await this.getHostEngine().setPluginProjection<UiSurfacePluginProjection>(UI_SURFACE_PLUGIN_ID, {
      revision: this.getProjection().revision + 1,
      openSurfaces,
    })
  }

  /**
   * Overlays name their own packages. The engine would otherwise tag host surfaces with the package
   * whose story is playing, and remove them when that package stops.
   */
  private getHostEngine(): QuaEngineInterface {
    return this.hostEngine ||= new Proxy(this.getEngine(), {
      get(target, property, receiver) {
        if (property === 'getCurrentRuntimePackageId')
          return () => undefined
        const value = Reflect.get(target, property, receiver)
        return typeof value === 'function' ? value.bind(receiver) : value
      },
    })
  }

  private async handleUiIntent(payload: RendererUiIntentPayload): Promise<void> {
    if (!payload || !payload.action) {
      return
    }
    const candidates: ActiveSurfaceRuntime[] = []
    if (payload.surfaceKey) {
      for (const runtime of this.activeSurfaces.values()) {
        if (runtime.surfaceKey === payload.surfaceKey) {
          candidates.push(runtime)
        }
      }
    }
    if (!payload.surfaceKey && candidates.length === 0) {
      for (const runtime of this.activeSurfaces.values()) {
        if (runtime.actions.has(payload.action)) {
          candidates.push(runtime)
        }
      }
    }
    if (!payload.surfaceKey && candidates.length === 0 && typeof payload.elementId === 'string') {
      for (const runtime of this.activeSurfaces.values()) {
        if (payload.elementId === runtime.overlayId || payload.elementId.startsWith(`${runtime.overlayId}:`)) {
          candidates.push(runtime)
        }
      }
    }

    const engine = this.getEngine()
    for (const runtime of candidates) {
      const definition = this.definitions.get(runtime.surfaceId)
      if (!definition || this.isSurfaceDisabled(definition)) {
        continue
      }
      const actionOwnerPackageId = runtime.actionOwnerPackages.get(payload.action!) ?? definition.packageId
      if (actionOwnerPackageId && engine.isRuntimeTargetDisabled('package', actionOwnerPackageId)) {
        continue
      }
      const normalizedMetadata = extractIntentMetadata(payload)
      const invoke = async (scopedEngine: QuaEngineInterface) => {
        let handled = false
        if (runtime.actions.has(payload.action!)) {
          handled = await runtime.actions.dispatch(payload.action!, {
            event: 'ui/intent',
            action: payload.action,
            surfaceKey: typeof payload.surfaceKey === 'string' ? payload.surfaceKey : runtime.surfaceKey,
            ...(normalizedMetadata ? { metadata: normalizedMetadata } : {}),
          })
        }
        if (definition.onIntent && (!handled || !payload.action!.startsWith('cb.'))) {
          const openRecord = this.getProjection().openSurfaces[runtime.surfaceId]
          const intentEngine = definition.packageId && engine.getRuntimePackageEngine
            ? engine.getRuntimePackageEngine(definition.packageId)
            : scopedEngine
          await definition.onIntent(payload, {
            surfaceId: runtime.surfaceId,
            surfaceKey: runtime.surfaceKey,
            packageId: definition.packageId,
            engine: intentEngine,
            props: openRecord?.props || {},
            close: () => this.closeSurface(runtime.surfaceId),
            updateProps: patch => this.updateSurface(runtime.surfaceId, patch as Record<string, unknown>).then(() => {}),
          })
        }
      }
      try {
        if (actionOwnerPackageId) {
          await engine.withRuntimePackageContext(actionOwnerPackageId, scoped => invoke(scoped))
        }
        else {
          await invoke(engine)
        }
      }
      catch (error) {
        if (actionOwnerPackageId) {
          await engine.quarantineRuntimePackage(actionOwnerPackageId, 'ui-intent', error, {
            surfaceId: runtime.surfaceId,
            action: payload.action,
          })
          continue
        }
        throw error
      }
    }
  }

  private syncScopeSubscriptions(runtime: ActiveSurfaceRuntime, desiredScopes: ReadonlySet<string>): void {
    let same = runtime.watchedScopes.size === desiredScopes.size
    if (same) {
      for (const id of desiredScopes) {
        if (!runtime.watchedScopes.has(id)) {
          same = false
          break
        }
      }
    }
    if (same) {
      return
    }
    while (runtime.scopeDisposers.length > 0) {
      runtime.scopeDisposers.pop()?.()
    }
    runtime.watchedScopes = new Set(desiredScopes)
    const engine = this.getEngine()
    for (const scopeId of desiredScopes) {
      const dispose = engine.onScopeChange(scopeId, () => {
        this.scheduleReproject(runtime.surfaceId)
      })
      runtime.scopeDisposers.push(dispose)
    }
  }

  private scheduleReproject(surfaceId: string): void {
    const runtime = this.activeSurfaces.get(surfaceId)
    if (!runtime || runtime.reprojectScheduled) {
      return
    }
    runtime.reprojectScheduled = true
    void Promise.resolve().then(() => {
      const latest = this.activeSurfaces.get(surfaceId)
      if (!latest) {
        return
      }
      latest.reprojectScheduled = false
      void this.projectSurface(surfaceId).catch(() => {})
    })
  }

  private scheduleReprojectForSlot(slotId: string): void {
    for (const runtime of this.activeSurfaces.values()) {
      if (runtime.pendingSlotIds.has(slotId) || runtime.pendingSlotIds.has(this.resolveSlotAlias(slotId))) {
        this.scheduleReproject(runtime.surfaceId)
      }
    }
  }

  private async reprojectSurfacesReferencingPackage(packageId: string): Promise<void> {
    for (const runtime of [...this.activeSurfaces.values()]) {
      if (runtime.requiredRuntimePackages.includes(packageId)) {
        await this.projectSurface(runtime.surfaceId)
      }
    }
  }

  private async reprojectAllOpenSurfaces(): Promise<void> {
    const projectionState = this.getProjection()
    for (const surfaceId of Object.keys(projectionState.openSurfaces)) {
      if (this.definitions.has(surfaceId)) {
        await this.projectSurface(surfaceId)
      }
    }
  }

  async syncWithProjectionState(): Promise<void> {
    const restored = Object.entries(this.getProjection().openSurfaces)
    const open = restored.filter(([surfaceId]) => this.hiding.get(surfaceId) !== 'close')
    if (open.length < restored.length) {
      await this.commitOpenSurfaces(Object.fromEntries(open))
    }
    const openIds = new Set(open.map(([surfaceId]) => surfaceId))
    for (const [surfaceId, runtime] of [...this.activeSurfaces.entries()]) {
      if (!openIds.has(surfaceId)) {
        this.cleanupSurfaceRuntime(runtime)
        this.activeSurfaces.delete(surfaceId)
      }
    }
    for (const surfaceId of openIds) {
      if (this.definitions.has(surfaceId) && !this.hiding.has(surfaceId)) {
        await this.projectSurface(surfaceId)
      }
    }
  }

  private cleanupSurfaceRuntime(runtime: ActiveSurfaceRuntime): void {
    runtime.actions.clear()
    while (runtime.scopeDisposers.length > 0) {
      runtime.scopeDisposers.pop()?.()
    }
    runtime.watchedScopes.clear()
    runtime.pendingSlotIds.clear()
  }

  private isSurfaceDisabled(definition: UiSurfaceDefinition): boolean {
    const engine = this.getEngine()
    if (engine.isRuntimeTargetDisabled('ui-surface', definition.id)) {
      return true
    }
    if (definition.packageId && engine.isRuntimeTargetDisabled('package', definition.packageId)) {
      return true
    }
    return false
  }

  private resolveSlotAlias(slotId: string): string {
    const shims = this.getEngine().getCompatibilityShims()
    return shims?.slotAliases?.[slotId] || slotId
  }

  private normalizeQssInput(
    input: UiSurfaceDefinition['qss'],
  ): NativeQssDocument[] {
    if (!input) {
      return []
    }
    const items = Array.isArray(input) ? input : [input]
    return items.map(item => typeof item === 'string' ? this.parseQss(item) : item)
  }

  private parseQss(source: string): NativeQssDocument {
    const cached = this.parsedQssCache.get(source)
    if (cached) {
      return cached
    }
    const document = analyzeQssSource(source)
    this.parsedQssCache.set(source, document)
    return document
  }

  private async flushPendingFaults(): Promise<void> {
    if (this.pendingFaults.length === 0) {
      return
    }
    const batch = this.pendingFaults.splice(0)
    await Promise.allSettled(batch)
  }

  registerAPIs() {
    return {
      pluginName: this.name,
      apis: [
        { name: 'openSurface', fn: this.openSurface.bind(this), module: this.name },
        { name: 'updateSurface', fn: this.updateSurface.bind(this), module: this.name },
        { name: 'closeSurface', fn: this.closeSurface.bind(this), module: this.name },
        { name: 'registerSurface', fn: this.registerSurface.bind(this), module: this.name },
        { name: 'registerSlotContribution', fn: this.registerSlotContribution.bind(this), module: this.name },
      ],
      decorators: {
        OpenUiSurface: {
          function: 'openUiSurfaceWithEngine',
          module: '@quajs/plugin-ui-surface',
        },
        CloseUiSurface: {
          function: 'closeUiSurfaceWithEngine',
          module: '@quajs/plugin-ui-surface',
        },
        UpdateUiSurface: {
          function: 'updateUiSurfaceWithEngine',
          module: '@quajs/plugin-ui-surface',
        },
      },
    }
  }
}

export async function openUiSurfaceWithEngine(
  engine: QuaEngineInterface,
  surfaceId: string,
  props: Record<string, unknown> = {},
): Promise<NativeUiSurfaceProjection | undefined> {
  const plugin = requireUiSurfacePlugin(engine)
  return await plugin.openSurface(surfaceId, props)
}

export async function closeUiSurfaceWithEngine(
  engine: QuaEngineInterface,
  surfaceId: string,
): Promise<void> {
  const plugin = requireUiSurfacePlugin(engine)
  await plugin.closeSurface(surfaceId)
}

export async function updateUiSurfaceWithEngine(
  engine: QuaEngineInterface,
  surfaceId: string,
  props: Record<string, unknown>,
): Promise<NativeUiSurfaceProjection | undefined> {
  const plugin = requireUiSurfacePlugin(engine)
  return await plugin.updateSurface(surfaceId, props)
}

function requireUiSurfacePlugin(engine: QuaEngineInterface): UiSurfacePlugin {
  const plugin = engine.getPluginById<UiSurfacePlugin>(UI_SURFACE_PLUGIN_ID)
  if (!plugin) {
    throw new Error('@quajs/plugin-ui-surface must be installed on QuaEngine before calling UI surface helpers.')
  }
  return plugin
}

function resolveSurfaceKey(definition: Pick<UiSurfaceDefinition, 'id' | 'packageId' | 'surfaceKey'>): string {
  if (definition.surfaceKey) {
    if (definition.packageId && !isValidRuntimeSurfaceKey(definition.surfaceKey)) {
      throw new Error(`Invalid runtime UI surface key "${definition.surfaceKey}". Expected slash format "runtime/<packageId>/<surfaceId>" without colons.`)
    }
    return definition.surfaceKey
  }
  if (definition.packageId) {
    return createRuntimeSurfaceKey(definition.packageId, definition.id)
  }
  return `surface/${definition.id}`
}

function slotContributionKey(contribution: Pick<UiSlotContribution, 'id' | 'ownerPackageId'>): string {
  return `${contribution.ownerPackageId || ''}\u0000${contribution.id}`
}

function ownsOpenRecord(
  definition: Pick<UiSurfaceDefinition, 'packageId'>,
  record: OpenUiSurfaceStateRecord | undefined,
): record is OpenUiSurfaceStateRecord {
  return record !== undefined && record.packageId === definition.packageId
}

function createOverlayId(surfaceId: string): string {
  // Overlay element IDs cross the native dispatch boundary, which excludes path separators.
  const encoded = surfaceId.replace(/[^A-Za-z0-9-]/gu, char => `_${char.codePointAt(0)!.toString(16)}_`)
  return `ui-surface-${encoded}`
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value || {})) as Record<string, unknown>
}

const RESERVED_INTENT_PAYLOAD_KEYS = new Set(['action', 'choiceId', 'elementId', 'surfaceKey', 'windowId', 'metadata', 'payload'])

function extractIntentMetadata(
  payload: RendererUiIntentPayload,
): Readonly<Record<string, boolean | null | number | string>> | undefined {
  if (payload.metadata && typeof payload.metadata === 'object' && !Array.isArray(payload.metadata)) {
    return payload.metadata as Readonly<Record<string, boolean | null | number | string>>
  }
  const collected: Record<string, boolean | null | number | string> = {}
  let found = false
  for (const [key, value] of Object.entries(payload as unknown as Record<string, unknown>)) {
    if (RESERVED_INTENT_PAYLOAD_KEYS.has(key)) {
      continue
    }
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      collected[key] = value
      found = true
    }
  }
  return found ? collected : undefined
}

function extractSurfaceDefinitionFromModule(
  loaded: RuntimeLoadedUiSurfaceModule,
  manifest: RuntimePackageUiSurfaceManifest,
  packageId: string,
  qssDocs: NativeQssDocument[],
): UiSurfaceDefinition {
  const candidate = (manifest.exportName && manifest.exportName in loaded
    ? loaded[manifest.exportName]
    : loaded.surface ?? loaded.default ?? loaded.render)

  if (typeof candidate === 'function') {
    return {
      id: manifest.id,
      surfaceKey: manifest.surfaceKey || createRuntimeSurfaceKey(packageId, manifest.id),
      packageId,
      slot: manifest.slot,
      modal: manifest.modal,
      hostMode: manifest.hostMode,
      overlayStack: manifest.overlayStack,
      zIndex: manifest.zIndex,
      watchScopes: manifest.watchScopes,
      qss: qssDocs.length > 0 ? qssDocs : undefined,
      render: candidate as UiSurfaceDefinition['render'],
      metadata: manifest.metadata,
    }
  }
  if (candidate && typeof candidate === 'object' && typeof (candidate as UiSurfaceDefinition).render === 'function') {
    const def = candidate as UiSurfaceDefinition
    const extraQss = def.qss ? (Array.isArray(def.qss) ? def.qss : [def.qss]) : []
    return {
      ...def,
      id: def.id || manifest.id,
      surfaceKey: def.surfaceKey || manifest.surfaceKey || createRuntimeSurfaceKey(packageId, def.id || manifest.id),
      packageId,
      slot: def.slot ?? manifest.slot,
      modal: def.modal ?? manifest.modal,
      hostMode: def.hostMode ?? manifest.hostMode,
      overlayStack: def.overlayStack ?? manifest.overlayStack,
      zIndex: def.zIndex ?? manifest.zIndex,
      watchScopes: def.watchScopes ?? manifest.watchScopes,
      qss: [...qssDocs, ...extraQss],
      metadata: { ...(manifest.metadata || {}), ...(def.metadata || {}) },
    }
  }
  throw new TypeError(`Runtime UI surface "${manifest.id}" did not export a render function or UiSurfaceDefinition.`)
}
