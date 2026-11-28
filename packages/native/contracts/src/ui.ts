import type { NativeQssDocument, NativeQuiDocument, NativeUiSurfaceProjection } from '@quajs/quaui/compiler'
import type { CreateNativeUiSurfaceCompatibilityOptions, RuntimePackageNativeRendererCompatibility } from './compatibility'
import { collectNativeUiDocumentRequirements, collectNativeUiSurfaceProjectionRequirements } from '@quajs/quaui/compiler'
import { createNativeUiSurfaceCompatibility } from './compatibility'

export interface CreateNativeUiSurfaceCompatibilityFromDocumentsOptions extends CreateNativeUiSurfaceCompatibilityOptions {
  qss?: NativeQssDocument | readonly NativeQssDocument[]
}

export type CreateNativeUiSurfaceCompatibilityFromProjectionOptions = CreateNativeUiSurfaceCompatibilityOptions

export function createNativeUiSurfaceCompatibilityFromDocuments(
  qui: NativeQuiDocument,
  options: CreateNativeUiSurfaceCompatibilityFromDocumentsOptions = {},
): RuntimePackageNativeRendererCompatibility {
  const { qss, ...compatibilityOptions } = options
  const documents = Array.isArray(qss) ? qss : qss ? [qss] : []
  return withSurfaceRequirements(collectNativeUiDocumentRequirements(qui, documents), compatibilityOptions)
}

export function createNativeUiSurfaceCompatibilityFromProjection(
  projection: NativeUiSurfaceProjection,
  options: CreateNativeUiSurfaceCompatibilityFromProjectionOptions = {},
): RuntimePackageNativeRendererCompatibility {
  return withSurfaceRequirements(collectNativeUiSurfaceProjectionRequirements(projection), options)
}

function withSurfaceRequirements(
  required: ReturnType<typeof collectNativeUiDocumentRequirements>,
  options: CreateNativeUiSurfaceCompatibilityOptions,
): RuntimePackageNativeRendererCompatibility {
  return createNativeUiSurfaceCompatibility({
    ...options,
    assetKinds: [...required.assetKinds, ...options.assetKinds ?? []],
    intentEvents: [...required.intentEvents, ...options.intentEvents ?? []],
    qssFeatures: [...required.qssFeatures, ...options.qssFeatures ?? []],
    quiComponents: [...required.quiComponents, ...options.quiComponents ?? []],
  })
}
