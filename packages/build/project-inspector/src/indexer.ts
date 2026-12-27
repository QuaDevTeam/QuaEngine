import type { QuaScriptChoice, QuaScriptDialogue } from '@quajs/script-compiler'
import type {
  QuaInspectorRisk,
  QuaProjectInspectorOptions,
  QuaRuntimePackageAssetRef,
  QuaRuntimePackageRef,
  StoryDeclarationWithEntries,
  StoryIndex,
} from './types'
import { existsSync, readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { readQpkSummary } from '@quajs/quack/qpk-reader'
import {
  extractQuaScriptStoryDeclaration,
  parseQuaScriptDocument,
  QuaScriptParser,
} from '@quajs/script-compiler'
import { collectAssetRefs } from './assets'
import { normalizeChoiceTarget } from './targets'
import {
  arrayOfRecords,
  arrayOfStrings,
  asRecord,
  listProjectFiles,
  moduleIdFromFilePath,
  numberValue,
  runtimePackageFromJson,
  safeParseJson,
  storyAssetExists,
  stringValue,
} from './utils'

export async function buildProjectIndex(options: QuaProjectInspectorOptions = {}): Promise<StoryIndex> {
  const index = createEmptyIndex()
  const currentSource = options.source
  if (currentSource !== undefined) {
    addQuaScriptSource(index, currentSource, options.filePath, options.projectRoot)
  }

  for (const [filePath, content] of Object.entries(options.extraFiles || {})) {
    await addFileContent(index, filePath, content, options)
  }

  if (options.projectRoot) {
    const projectRoot = resolve(options.projectRoot)
    for (const filePath of (options.files || listProjectFiles(projectRoot))) {
      if (options.filePath && resolve(filePath) === resolve(options.filePath) && currentSource !== undefined) {
        continue
      }
      const extension = extname(filePath)
      if (extension !== '.qs' && extension !== '.json' && extension !== '.qpk') {
        continue
      }
      if (!existsSync(filePath)) {
        continue
      }
      if (extension === '.qpk') {
        await addQpkFile(index, filePath, options)
      }
      else {
        await addFileContent(index, filePath, readFileSync(filePath, 'utf8'), options)
      }
    }
  }

  finalizeAssetStatuses(index, options)
  finalizePackageDependencyRisks(index)
  return index
}

export function buildProjectIndexSync(options: QuaProjectInspectorOptions = {}): StoryIndex {
  const index = createEmptyIndex()
  if (options.source !== undefined) {
    addQuaScriptSource(index, options.source, options.filePath, options.projectRoot)
  }
  for (const [filePath, content] of Object.entries(options.extraFiles || {})) {
    if (filePath.endsWith('.qs')) {
      addQuaScriptSource(index, content, filePath, options.projectRoot)
    }
    else if (filePath.endsWith('.json')) {
      addManifestJson(index, safeParseJson(content), filePath)
    }
  }
  if (options.projectRoot) {
    const projectRoot = resolve(options.projectRoot)
    for (const filePath of (options.files || listProjectFiles(projectRoot))) {
      if (options.filePath && resolve(filePath) === resolve(options.filePath) && options.source !== undefined) {
        continue
      }
      const extension = extname(filePath)
      if (extension !== '.qs' && extension !== '.json') {
        continue
      }
      const content = readFileSync(filePath, 'utf8')
      if (extension === '.qs') {
        addQuaScriptSource(index, content, filePath, projectRoot)
      }
      else {
        addManifestJson(index, safeParseJson(content), filePath)
      }
    }
  }
  finalizeAssetStatuses(index, options)
  finalizePackageDependencyRisks(index)
  return index
}

export function createEmptyIndex(): StoryIndex {
  return {
    outline: [],
    assetLineage: [],
    choices: [],
    edges: [],
    entries: [],
    hasProjectDeclarations: false,
    labels: [],
    nodes: [],
    packageDependencies: new Map(),
    packages: new Map(),
    packageIds: new Set(),
    risks: [],
    scenes: [],
    scriptModuleIds: new Set(),
  }
}

function addQuaScriptSource(index: StoryIndex, source: string, filePath?: string, projectRoot?: string): void {
  const moduleId = moduleIdFromFilePath(filePath, projectRoot)
  let declaration: StoryDeclarationWithEntries
  try {
    declaration = extractQuaScriptStoryDeclaration(source, { moduleId, includeOutline: true })
  }
  catch (error) {
    index.risks.push({ code: 'story.source_parse_failed', filePath, severity: 'error', message: `无法解析故事大纲：${error instanceof Error ? error.message : String(error)}` })
    return
  }
  index.outline.push({ filePath, symbols: declaration.outline || [] })
  addStoryDeclaration(index, declaration, { filePath })
  attachQuaScriptDeclarationRanges(index, declaration, filePath)
  collectQuaScriptAssetLineage(index, source, filePath)
}

async function addFileContent(index: StoryIndex, filePath: string, content: string, options: QuaProjectInspectorOptions): Promise<void> {
  if (filePath.endsWith('.qs')) {
    addQuaScriptSource(index, content, filePath, options.projectRoot)
  }
  else if (filePath.endsWith('.json')) {
    addManifestJson(index, safeParseJson(content), filePath)
  }
}

function addManifestJson(index: StoryIndex, value: unknown, filePath?: string): void {
  const runtimePackage = runtimePackageFromJson(value)
  if (!runtimePackage) {
    return
  }
  addRuntimePackageManifest(index, runtimePackage, filePath, asRecord(value))
}

async function addQpkFile(index: StoryIndex, filePath: string, options: QuaProjectInspectorOptions): Promise<void> {
  try {
    const summary = await readQpkSummary(filePath, options.qpkReader)
    const packageId = summary.manifest?.runtimePackage?.id || `locked:${filePath}`
    const risks: QuaInspectorRisk[] = summary.errors.map((message: string) => ({
      code: summary.locked ? 'qpk.locked' : 'qpk.manifest',
      filePath,
      message,
      packageId,
      severity: summary.locked ? 'warning' : 'error',
    }))
    if (summary.manifest?.runtimePackage) {
      addRuntimePackageManifest(index, summary.manifest.runtimePackage as unknown as Record<string, unknown>, filePath, summary.manifest as unknown as Record<string, unknown>, summary.assets)
    }
    else if (summary.locked) {
      const packageRecord: QuaRuntimePackageRef = {
        assetCount: summary.assets.length,
        assets: summary.assets.map((asset: { path: string, size: number }) => ({
          name: asset.path,
          path: asset.path,
          size: asset.size,
          sourcePath: filePath,
          type: asset.path.split('/')[1] || 'unknown',
        })),
        dependencies: [],
        disables: [],
        enables: [],
        id: packageId,
        locked: true,
        migrations: [],
        plugins: [],
        risks,
        scenes: [],
        scripts: [],
        sourcePath: filePath,
        storyGraphDeltas: [],
        uiSurfaces: [],
      }
      index.packages.set(packageId, packageRecord)
      index.risks.push(...risks)
    }
  }
  catch (error) {
    index.risks.push({
      code: 'qpk.read_failed',
      filePath,
      message: error instanceof Error ? error.message : String(error),
      severity: 'error',
    })
  }
}

function addRuntimePackageManifest(
  index: StoryIndex,
  runtimePackage: Record<string, unknown>,
  sourcePath?: string,
  manifest?: Record<string, unknown>,
  qpkAssets: Array<{ path: string, size: number }> = [],
): void {
  const packageId = stringValue(runtimePackage.id)
  if (!packageId) {
    return
  }

  const dependencies = arrayOfStrings(runtimePackage.dependencies)
  index.packageIds.add(packageId)
  index.packageDependencies.set(packageId, new Set(dependencies))

  const scripts = arrayOfRecords(runtimePackage.scripts)
  const storyGraphDeltas = arrayOfRecords(runtimePackage.storyGraphDeltas)
  const packageAssets = collectRuntimePackageAssets(packageId, sourcePath, manifest, qpkAssets)
  const packageRecord: QuaRuntimePackageRef = {
    activationMode: stringValue(runtimePackage.activationMode),
    assetCount: packageAssets.length,
    assets: packageAssets,
    contentMode: stringValue(runtimePackage.contentMode),
    contract: asRecord(runtimePackage.contract),
    dependencies,
    disables: arrayOfRecords(runtimePackage.disables),
    enables: arrayOfRecords(runtimePackage.enables),
    id: packageId,
    integrity: asRecord(runtimePackage.integrity),
    manifest: manifest as QuaRuntimePackageRef['manifest'],
    migrationLineage: asRecord(runtimePackage.migrationLineage),
    migrations: arrayOfRecords(runtimePackage.storeMigrations),
    plugins: arrayOfRecords(runtimePackage.plugins),
    risks: [],
    scenes: arrayOfRecords(runtimePackage.scenes),
    scripts,
    signature: asRecord(runtimePackage.signature),
    sourcePath,
    sourceSnapshotAssetName: stringValue(runtimePackage.sourceSnapshotAssetName),
    storyGraphDeltas,
    uiSurfaces: arrayOfRecords(runtimePackage.uiSurfaces),
    version: stringValue(runtimePackage.version),
  }
  index.packages.set(packageId, packageRecord)

  for (const script of scripts) {
    const scriptId = stringValue(script.id)
    if (scriptId) {
      index.scriptModuleIds.add(scriptId)
    }
    const scriptMetadata = asRecord(script.metadata)
    addStoryDeclaration(index, storyDeclarationFromUnknown(scriptMetadata?.story, packageId, scriptId), { filePath: sourcePath })
  }

  for (const delta of storyGraphDeltas) {
    addStoryGraphDelta(index, delta, packageId, sourcePath)
  }
}

function addStoryDeclaration(index: StoryIndex, declaration: StoryDeclarationWithEntries | undefined, meta: { filePath?: string } = {}): void {
  if (!declaration) {
    return
  }
  index.hasProjectDeclarations = index.hasProjectDeclarations
    || declaration.nodes.length > 0
    || declaration.labels.length > 0
    || declaration.scenes.length > 0
    || (declaration.entries?.length || 0) > 0

  if (declaration.moduleId) {
    index.scriptModuleIds.add(declaration.moduleId)
  }
  if (declaration.runtimePackageId) {
    index.packageIds.add(declaration.runtimePackageId)
  }

  for (const scene of declaration.scenes) {
    index.scenes.push({ id: scene.id, sourceLocation: { filePath: meta.filePath } })
  }
  for (const entry of declaration.entries || []) {
    const entryPoint = asRecord(entry.point) || {}
    index.entries.push({
      id: entry.id,
      metadata: asRecord(entry.metadata),
      packageId: stringValue(entryPoint.contentPackageId) || declaration.runtimePackageId,
      point: entryPoint,
      sceneId: stringValue(entryPoint.sceneId),
      sourceLocation: { filePath: meta.filePath },
    })
  }
  for (const node of declaration.nodes) {
    const chapterSelect = asRecord((node as typeof node & { chapterSelect?: unknown }).chapterSelect)
    index.nodes.push({
      chapterSelectable: Boolean(chapterSelect),
      chapterSelectOrder: numberValue(chapterSelect?.order),
      graphId: stringValue(node.point.storyId),
      id: node.id,
      labelId: stringValue(node.point.labelId),
      moduleId: stringValue(node.point.scriptModuleId) || declaration.moduleId,
      packageId: stringValue(node.point.contentPackageId) || declaration.runtimePackageId,
      point: asRecord(node.point) || {},
      sceneId: stringValue(node.point.sceneId),
      sourceLocation: { filePath: meta.filePath },
      summary: node.summary,
      title: node.title,
    })
  }
  for (const label of declaration.labels) {
    index.labels.push({
      graphId: stringValue(label.point.storyId),
      id: label.id,
      nodeId: stringValue(label.point.nodeId),
      packageId: stringValue(label.point.contentPackageId) || declaration.runtimePackageId,
      sceneId: stringValue(label.point.sceneId),
      sourceLocation: { filePath: meta.filePath },
    })
  }
  for (const choice of declaration.choices || []) {
    const normalizedTarget = choice.target ? normalizeChoiceTarget(choice.target) : undefined
    index.choices.push({
      condition: choice.condition,
      id: choice.id,
      point: asRecord(choice.point),
      source: choice.source,
      sourceLocation: { filePath: meta.filePath },
      target: normalizedTarget,
      text: choice.text,
    })
    index.assetLineage.push(...collectAssetRefs([choice], {
      sourceId: choice.id,
      sourceKind: 'choice',
      sourceLocation: { filePath: meta.filePath },
    }))
  }
  for (const edge of declaration.edges || []) {
    index.edges.push({
      condition: edge.condition,
      from: edge.from,
      id: edge.id,
      kind: edge.kind,
      packageId: declaration.runtimePackageId,
      sourceLocation: { filePath: meta.filePath },
      to: edge.to,
    })
  }
}

function addStoryGraphDelta(index: StoryIndex, delta: Record<string, unknown>, packageId: string, sourcePath?: string): void {
  const graphId = stringValue(delta.graphId)
  for (const node of arrayOfRecords(delta.nodes)) {
    const point = asRecord(node.point) || {}
    const nodeId = stringValue(node.id) || stringValue(point.nodeId)
    if (!nodeId) {
      continue
    }
    const chapterSelect = asRecord(node.chapterSelect)
    index.nodes.push({
      chapterSelectable: Boolean(chapterSelect),
      chapterSelectOrder: numberValue(chapterSelect?.order),
      graphId,
      id: nodeId,
      labelId: stringValue(point.labelId),
      moduleId: stringValue(point.scriptModuleId),
      packageId: stringValue(point.contentPackageId) || packageId,
      point,
      sceneId: stringValue(point.sceneId),
      sourceLocation: { filePath: sourcePath },
      summary: stringValue(node.summary),
      title: stringValue(node.title),
    })
  }
  for (const edge of arrayOfRecords(delta.edges)) {
    const id = stringValue(edge.id)
    const from = stringValue(edge.from)
    const to = stringValue(edge.to)
    if (!id || !from || !to) {
      continue
    }
    index.edges.push({
      condition: stringValue(edge.condition),
      from,
      id,
      kind: stringValue(edge.kind) || 'choice',
      packageId,
      sourceLocation: { filePath: sourcePath },
      to,
    })
  }
}

function attachQuaScriptDeclarationRanges(index: StoryIndex, declaration: StoryDeclarationWithEntries, filePath?: string): void {
  const collections = { scene: index.scenes, entry: index.entries, node: index.nodes, label: index.labels, choice: index.choices }
  for (const symbol of declaration.outline || []) {
    if (symbol.kind === 'chapter')
      continue
    const item = collections[symbol.kind].find(item => item.sourceLocation?.filePath === filePath && !item.sourceLocation?.range && item.id === symbol.id)
    if (item)
      item.sourceLocation = { filePath, range: symbol.range }
  }
}

function collectQuaScriptAssetLineage(index: StoryIndex, source: string, filePath?: string): void {
  const document = parseQuaScriptDocument(source)
  if (document.diagnostics.some(diagnostic => diagnostic.severity === 'error')) {
    return
  }
  const parser = new QuaScriptParser()
  const parsed = parser.parse(document.dslBody)
  let currentNodeId: string | undefined
  for (const step of parsed.steps) {
    const decorators = step.type === 'dialogue'
      ? (step.content as QuaScriptDialogue).decorators
      : step.type === 'action'
        ? ((step.content as { decorators?: QuaScriptDialogue['decorators'] }).decorators || [])
        : []
    for (const decorator of decorators) {
      if (decorator.name === 'Node' && typeof decorator.args[0] === 'string') {
        currentNodeId = decorator.args[0]
      }
      index.assetLineage.push(...collectAssetRefs(decorator.args, {
        sourceId: currentNodeId,
        sourceKind: `decorator:${decorator.name}`,
        sourceLocation: {
          filePath,
          range: decorator.range,
        },
      }))
    }

    if (step.type === 'choice') {
      const choice = step.content as QuaScriptChoice
      for (const option of choice.options) {
        index.assetLineage.push(...collectAssetRefs([option.options], {
          sourceId: option.id,
          sourceKind: 'choice',
          sourceLocation: {
            filePath,
            range: option.range,
          },
        }))
      }
    }
  }
}

function collectRuntimePackageAssets(
  packageId: string,
  sourcePath: string | undefined,
  manifest: Record<string, unknown> | undefined,
  qpkAssets: Array<{ path: string, size: number }>,
): QuaRuntimePackageAssetRef[] {
  const refs: QuaRuntimePackageAssetRef[] = []
  for (const asset of qpkAssets) {
    refs.push({
      name: asset.path.split('/').pop() || asset.path,
      packageId,
      path: asset.path,
      size: asset.size,
      sourcePath,
      type: asset.path.split('/')[1] || 'unknown',
    })
  }
  const manifestAssets = asRecord(manifest?.assets)
  for (const [type, group] of Object.entries(manifestAssets || {})) {
    for (const [name, asset] of Object.entries(asRecord(group) || {})) {
      const record = asRecord(asset) || {}
      refs.push({
        hash: stringValue(record.hash),
        name,
        packageId,
        path: stringValue(record.path) || stringValue(record.relativePath),
        size: typeof record.size === 'number' ? record.size : undefined,
        sourcePath,
        type,
      })
    }
  }
  return uniqueAssets(refs)
}

function finalizeAssetStatuses(index: StoryIndex, options: QuaProjectInspectorOptions): void {
  const packageAssetKeys = new Set<string>()
  for (const packageRecord of index.packages.values()) {
    for (const asset of packageRecord.assets) {
      packageAssetKeys.add(assetKey(asset.type, asset.name, asset.packageId || packageRecord.id))
      if (asset.path) {
        packageAssetKeys.add(assetKey(asset.type, asset.path, asset.packageId || packageRecord.id))
      }
    }
  }

  index.assetLineage = index.assetLineage.map((asset) => {
    const packageKey = asset.packageId ? assetKey(asset.type, asset.name, asset.packageId) : undefined
    const present = packageKey && packageAssetKeys.has(packageKey)
      ? true
      : storyAssetExists({ filePath: asset.sourceLocation?.filePath || options.filePath, projectRoot: options.projectRoot }, asset.type, asset.name)
    return {
      ...asset,
      status: present ? 'present' : 'missing',
    }
  })

  for (const asset of index.assetLineage) {
    if (asset.status === 'missing') {
      index.risks.push({
        assetName: asset.name,
        assetType: asset.type,
        code: 'asset.missing',
        filePath: asset.sourceLocation?.filePath,
        message: `Story asset "${asset.name}" was not found under project assets.`,
        packageId: asset.packageId,
        range: asset.sourceLocation?.range,
        severity: 'error',
        targetId: asset.sourceId,
      })
    }
  }
}

function finalizePackageDependencyRisks(index: StoryIndex): void {
  const assetOwners = new Map<string, string[]>()
  for (const packageRecord of index.packages.values()) {
    for (const asset of packageRecord.assets) {
      const normalizedKey = `${asset.type}/${asset.name}`
      const owners = assetOwners.get(normalizedKey) || []
      if (!owners.includes(packageRecord.id)) {
        owners.push(packageRecord.id)
      }
      assetOwners.set(normalizedKey, owners)
    }
  }

  for (const packageRecord of index.packages.values()) {
    const pushRisk = (risk: QuaInspectorRisk) => {
      packageRecord.risks.push(risk)
      index.risks.push(risk)
    }

    for (const dependency of packageRecord.dependencies) {
      if (index.packageIds.has(dependency)) {
        continue
      }
      pushRisk({
        code: 'package.dependency_missing',
        filePath: packageRecord.sourcePath,
        message: `Runtime package "${packageRecord.id}" depends on missing package "${dependency}".`,
        packageId: packageRecord.id,
        severity: 'error',
      })
    }

    // Enforce global ECDSA P-384 + SHA-384 standard on signed packages
    const sigAlgorithm = stringValue(packageRecord.signature?.algorithm)
    if (sigAlgorithm && sigAlgorithm !== 'ecdsa-p384-sha384') {
      pushRisk({
        code: 'package.signature_algorithm_legacy',
        filePath: packageRecord.sourcePath,
        message: `Runtime package "${packageRecord.id}" uses unsupported signature algorithm "${sigAlgorithm}"; QuaEngine requires "ecdsa-p384-sha384".`,
        packageId: packageRecord.id,
        severity: 'error',
      })
    }

    // Validate UI surface IDs (slash format, no colons)
    for (const surface of packageRecord.uiSurfaces) {
      const surfaceId = stringValue(surface.id)
      if (!surfaceId || surfaceId.includes(':') || !/^[\w./-]+$/.test(surfaceId)) {
        pushRisk({
          code: 'package.ui_surface_key_invalid',
          filePath: packageRecord.sourcePath,
          message: `Runtime package "${packageRecord.id}" declares invalid UI surface id "${surfaceId || '<missing>'}" (colons are forbidden).`,
          packageId: packageRecord.id,
          severity: 'error',
          targetId: surfaceId,
        })
      }
    }

    // Validate disable directives
    for (const directive of packageRecord.disables) {
      const targetKind = stringValue(directive.targetKind)
      const targetId = stringValue(directive.targetId)
      if (!targetKind || !targetId) {
        pushRisk({
          code: 'package.disable_target_invalid',
          filePath: packageRecord.sourcePath,
          message: `Runtime package "${packageRecord.id}" has a disable directive missing targetKind or targetId.`,
          packageId: packageRecord.id,
          severity: 'error',
        })
      }
    }

    // Validate additive-mode guarantees
    if (packageRecord.contentMode === 'additive') {
      for (const asset of packageRecord.assets) {
        const key = `${asset.type}/${asset.name}`
        const owners = assetOwners.get(key) || []
        const otherOwners = owners.filter(owner => owner !== packageRecord.id)
        if (otherOwners.length > 0) {
          pushRisk({
            assetName: asset.name,
            assetType: asset.type,
            code: 'package.additive_asset_collision',
            filePath: packageRecord.sourcePath,
            message: `Additive runtime package "${packageRecord.id}" collides with asset "${key}" also declared by ${otherOwners.join(', ')}.`,
            packageId: packageRecord.id,
            severity: 'error',
          })
        }
      }
      for (const delta of packageRecord.storyGraphDeltas) {
        if (stringValue(delta.operation) === 'remove') {
          pushRisk({
            code: 'package.additive_story_remove',
            filePath: packageRecord.sourcePath,
            message: `Additive runtime package "${packageRecord.id}" uses forbidden storyGraphDelta operation "remove"; use disables[] instead.`,
            packageId: packageRecord.id,
            severity: 'error',
            targetId: stringValue(delta.id),
          })
        }
      }
    }

    // Validate cross-package contract consumers against target package exports
    const consumes = arrayOfRecords(packageRecord.contract?.consumes)
    for (const consumer of consumes) {
      const targetPkgId = stringValue(consumer.packageId)
      if (!targetPkgId)
        continue
      const targetPkg = index.packages.get(targetPkgId)
      if (!targetPkg) {
        pushRisk({
          code: 'package.contract_target_missing',
          filePath: packageRecord.sourcePath,
          message: `Runtime package "${packageRecord.id}" consumes contract from missing package "${targetPkgId}".`,
          packageId: packageRecord.id,
          severity: 'error',
          targetId: targetPkgId,
        })
        continue
      }
      const targetExports = asRecord(targetPkg.contract?.exports)
      const exportedScopes = new Set([
        ...arrayOfRecords(targetExports?.scopes).map(s => stringValue(s.scopeId)).filter(Boolean),
        ...Object.keys(asRecord(targetPkg.contract?.scopes) || {}),
      ])
      const exportedApis = new Set([
        ...arrayOfRecords(targetExports?.apis).map(a => stringValue(a.apiName)).filter(Boolean),
        ...Object.keys(asRecord(targetPkg.contract?.apis) || {}),
      ])
      const exportedSlots = new Set([
        ...arrayOfRecords(targetExports?.uiSlots).map(s => stringValue(s.slotName)).filter(Boolean),
        ...Object.keys(asRecord(targetPkg.contract?.uiSlots) || {}),
      ])
      for (const scopeId of arrayOfStrings(consumer.scopes)) {
        if (exportedScopes.size > 0 && !exportedScopes.has(scopeId)) {
          pushRisk({
            code: 'package.contract_scope_missing',
            filePath: packageRecord.sourcePath,
            message: `Runtime package "${packageRecord.id}" consumes scope "${scopeId}" not exported by "${targetPkgId}".`,
            packageId: packageRecord.id,
            severity: 'warning',
            targetId: scopeId,
          })
        }
      }
      for (const apiName of arrayOfStrings(consumer.apis)) {
        if (exportedApis.size > 0 && !exportedApis.has(apiName)) {
          pushRisk({
            code: 'package.contract_api_missing',
            filePath: packageRecord.sourcePath,
            message: `Runtime package "${packageRecord.id}" consumes API "${apiName}" not exported by "${targetPkgId}".`,
            packageId: packageRecord.id,
            severity: 'warning',
            targetId: apiName,
          })
        }
      }
      for (const slotName of arrayOfStrings(consumer.uiSlots)) {
        if (exportedSlots.size > 0 && !exportedSlots.has(slotName)) {
          pushRisk({
            code: 'package.contract_slot_missing',
            filePath: packageRecord.sourcePath,
            message: `Runtime package "${packageRecord.id}" consumes UI slot "${slotName}" not exported by "${targetPkgId}".`,
            packageId: packageRecord.id,
            severity: 'warning',
            targetId: slotName,
          })
        }
      }
    }
  }
}

function storyDeclarationFromUnknown(value: unknown, runtimePackageId?: string, moduleId?: string): StoryDeclarationWithEntries | undefined {
  const record = asRecord(value)
  if (!record || (
    !Array.isArray(record.nodes)
    && !Array.isArray(record.labels)
    && !Array.isArray(record.scenes)
    && !Array.isArray(record.entries)
  )) {
    return undefined
  }
  return {
    moduleId: stringValue(record.moduleId) || moduleId,
    runtimePackageId: stringValue(record.runtimePackageId) || runtimePackageId,
    scenes: arrayOfRecords(record.scenes).map(scene => ({ id: String(scene.id || '') })).filter(scene => scene.id.length > 0),
    entries: arrayOfRecords(record.entries).map(entry => ({
      id: String(entry.id || ''),
      metadata: asRecord(entry.metadata),
      point: asRecord(entry.point) || {},
    })).filter(entry => entry.id.length > 0),
    nodes: arrayOfRecords(record.nodes).map(node => ({
      id: String(node.id || ''),
      point: asRecord(node.point) || {},
      chapterSelect: asRecord(node.chapterSelect),
    })).filter(node => node.id.length > 0),
    labels: arrayOfRecords(record.labels).map(label => ({
      id: String(label.id || ''),
      point: asRecord(label.point) || {},
    })).filter(label => label.id.length > 0),
    choices: [],
    edges: [],
  }
}

function uniqueAssets(assets: QuaRuntimePackageAssetRef[]): QuaRuntimePackageAssetRef[] {
  const seen = new Set<string>()
  return assets.filter((asset) => {
    const key = `${asset.packageId || ''}:${asset.type}:${asset.path || asset.name}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

function assetKey(type: string, name: string, packageId?: string): string {
  return `${packageId || ''}:${type}:${name}`
}
