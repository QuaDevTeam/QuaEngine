import type { NativeUiSurfaceProjection } from '@quajs/quaui/runtime'
import type { DraftDiagnostic } from './types'
import { isValidRuntimeSurfaceKey } from '@quajs/assets'

const unsafeScheme = /^(?:https?|file|data|blob|javascript|native|shell|ffi|node|wasm):/i
const executableSuffix = /\.(?:dylib|so|dll|framework|bundle|node|wasm|wasi|exe|msi|app|pkg|deb|rpm|appimage|jar|class)$/i
const maxLogicalExtent = 1_000_000

function isDispatchIdentifier(value: string): boolean {
  return /^[\w.:-]+$/.test(value) && /[A-Z0-9]/i.test(value)
    && !value.includes('..') && !unsafeScheme.test(value) && !executableSuffix.test(value)
}

/** Portable preflight for native surface keys, node bounds and dispatch identifiers. */
export function validateUiSurfaceForWgpu(
  projection: NativeUiSurfaceProjection,
  surfaceKey: string,
  expectedPackageId?: string,
  provenance?: { contentPackageId?: string, requiredRuntimePackages?: readonly string[] },
): DraftDiagnostic[] {
  const diagnostics: DraftDiagnostic[] = []
  const key = surfaceKey
  if (!key || typeof key !== 'string') {
    diagnostics.push({
      stage: 'wgpu-validate',
      severity: 'error',
      code: 'missing-surface-key',
      message: 'UI surface overlay is missing surfaceKey.',
    })
  }
  else if (key.includes(':') || !isValidRuntimeSurfaceKey(key)) {
    diagnostics.push({
      stage: 'wgpu-validate',
      severity: 'error',
      code: 'invalid-surface-key',
      message: `UI surface key "${key}" is invalid for wgpu native renderer (must use slash format without colons).`,
    })
  }

  type Node = NonNullable<NativeUiSurfaceProjection['root']>
  const nodeIds = new Set<string>()
  const error = (code: string, message: string) => diagnostics.push({ stage: 'wgpu-validate', severity: 'error', code, message })

  const checkNode = (node: Node, path: string) => {
    if (!node || typeof node !== 'object') {
      error('invalid-node', `UI node at "${path}" must be an object.`)
      return
    }
    const checkId = (id: unknown, path: string) => {
      if (typeof id !== 'string' || !isDispatchIdentifier(id))
        error('invalid-node-id', `UI node at "${path}" has an invalid native identifier.`)
      else if (nodeIds.has(id))
        error('duplicate-node-id', `UI node "${id}" is repeated at "${path}".`)
      else
        nodeIds.add(id)
    }
    checkId(node.id, path)

    const bounds = node.bounds
    if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(n => Number.isFinite(n) && Math.abs(n) <= maxLogicalExtent)
      || bounds.width < 0 || bounds.height < 0) {
      error('invalid-node-bounds', `UI node at "${path}" has invalid native bounds.`)
    }

    const checkIntent = (intent: Node['intent'], slot: string) => {
      if (intent?.action !== undefined && (typeof intent.action !== 'string' || !isDispatchIdentifier(intent.action)))
        error('unsafe-intent-action', `UI node "${node.id}" has an invalid native action in ${slot}.`)
      if (intent?.choiceId !== undefined && (typeof intent.choiceId !== 'string' || !isDispatchIdentifier(intent.choiceId)))
        error('unsafe-intent-choice', `UI node "${node.id}" has an invalid native choice in ${slot}.`)
    }
    checkIntent(node.intent, 'intent')
    for (const [event, intent] of Object.entries(node.events ?? {}))
      checkIntent(intent, `events.${event}`)
    node.runs?.forEach((run, index) => {
      if (run.id !== undefined || run.intent)
        checkId(run.id, `${path}.runs[${index}]`)
      checkIntent(run.intent, `runs[${index}].intent`)
    })
    const control = node.control
    if (control) {
      if (control.kind === 'file')
        error('unsupported-file-picker', `UI node "${node.id}" is a FilePicker, which only opens in browsers. Generated surfaces run on every renderer.`)
      if ('change' in control)
        checkIntent(control.change, 'control.change')
      if ('commit' in control)
        checkIntent(control.commit, 'control.commit')
      if ('submit' in control)
        checkIntent(control.submit, 'control.submit')
      if ('options' in control)
        control.options.forEach((option, index) => checkIntent(option.intent, `control.options[${index}]`))
    }
    node.children?.forEach((child, index) => checkNode(child, `${path}.children[${index}]`))
  }

  if (projection?.root)
    checkNode(projection.root, 'root')

  if (expectedPackageId && provenance?.contentPackageId && provenance.contentPackageId !== expectedPackageId) {
    diagnostics.push({
      stage: 'wgpu-validate',
      severity: 'warning',
      code: 'provenance-mismatch',
      message: `UI surface "${key}" contentPackageId "${provenance.contentPackageId}" differs from expected "${expectedPackageId}".`,
    })
  }

  return diagnostics
}
