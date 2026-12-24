import { LogicToRenderEvents } from '@quajs/render-core'
import { sceneFontsChanged } from '../text'
import { resolveAssetWithTargetPackages, runtimePackageCandidatesFromMetadata } from '../utils'
import { defineSceneRendererPlugin } from './core'
import { createSceneProjectionTask } from './projection-task'

export function createFontsSceneRendererPlugin() {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/fonts',
    setup(context) {
      const records = new Map<string, SceneFontRecord>()
      let warnedUnsupported = false
      let disposed = false

      const unregisterRecord = async (key: string, record: SceneFontRecord) => {
        await context.scene.host.fonts?.unregisterFontFace(key)
        context.scene.setLayerResource('fonts', record.resourceKey, undefined)
        records.delete(key)
        sceneFontsChanged(context.scene.host)
      }

      const project = createSceneProjectionTask<{ retryFailed?: boolean }>(context, 'fonts', async (scene, options) => {
        const node = scene.getLayerNode('fonts', 'font-layer', 5)
        const projection = resolveFontsProjection(scene.getViewState().plugins.fonts)
        scene.host.nodes.setNodeMetadata?.(node, {
          plugin: 'fonts',
          faces: projection.faces.map(face => ({
            family: stringValue(face.family),
            assetName: stringValue(face.assetName),
            weight: face.weight,
            style: face.style,
            contentPackageId: stringValue(face.contentPackageId),
          })),
          requiredRuntimePackages: projection.requiredRuntimePackages,
        })

        const fonts = scene.host.fonts
        if (!fonts?.registerFontFace) {
          if (projection.faces.length > 0 && !warnedUnsupported) {
            warnedUnsupported = true
            scene.reportWarning('Scene host does not provide font materialization capability.', {
              plugin: 'fonts',
              count: projection.faces.length,
            })
          }
          for (const [key, record] of [...records]) {
            await unregisterRecord(key, record)
          }
          return
        }

        const desiredKeys = new Set<string>()
        for (const face of projection.faces) {
          const family = stringValue(face.family)
          const assetName = stringValue(face.assetName)
          if (!family || !assetName)
            continue

          const key = fontFaceIdentity(face)
          const signature = JSON.stringify([fontFaceSignature(face), projection.requiredRuntimePackages, scene.trackAsset('fonts', assetName)])
          desiredKeys.add(key)
          const current = records.get(key)
          if (current?.signature === signature && (!options.retryFailed || current.state !== 'error'))
            continue
          if (current) {
            await unregisterRecord(key, current)
          }

          const resource = await resolveAssetWithTargetPackages(scene, 'fonts', assetName, runtimePackageCandidatesFromMetadata({
            requiredRuntimePackages: projection.requiredRuntimePackages,
            ...(isRecord(face.metadata) ? face.metadata : {}),
            ...(stringValue(face.contentPackageId) ? { contentPackageId: stringValue(face.contentPackageId) } : {}),
          }))
          if (!resource)
            continue

          const resourceKey = `font:${key}`
          scene.setLayerResource('fonts', resourceKey, resource)
          const nextRecord: SceneFontRecord = {
            signature,
            resourceKey,
            state: 'loading',
          }
          records.set(key, nextRecord)
          try {
            await fonts.registerFontFace(resource, {
              id: key,
              family,
              assetName,
              bundleName: stringValue(face.bundleName),
              locale: stringValue(face.locale),
              style: stringValue(face.style),
              weight: stringOrNumberValue(face.weight),
              stretch: stringValue(face.stretch),
              display: stringValue(face.display),
              unicodeRange: stringValue(face.unicodeRange),
              featureSettings: stringValue(face.featureSettings),
              variationSettings: stringValue(face.variationSettings),
              ascentOverride: stringValue(face.ascentOverride),
              descentOverride: stringValue(face.descentOverride),
              lineGapOverride: stringValue(face.lineGapOverride),
              contentPackageId: stringValue(face.contentPackageId),
              metadata: isRecord(face.metadata) ? { ...face.metadata } : undefined,
            })
            if (disposed)
              await unregisterRecord(key, nextRecord)
            else
              nextRecord.state = 'loaded'
            sceneFontsChanged(scene.host)
          }
          catch (error) {
            nextRecord.state = 'error'
            await context.reportError(error, {
              message: 'Scene font registration failed.',
              phase: 'renderer-scene:fonts',
              pluginName: '@quajs/renderer-scene/fonts',
              metadata: { family, assetName },
            })
          }
        }

        for (const [key, record] of [...records]) {
          if (!desiredKeys.has(key)) {
            await unregisterRecord(key, record)
          }
        }
      })
      const sync = (options: { retryFailed?: boolean } = {}) => project(options)

      context.addDisposer(context.onLogicToRender(LogicToRenderEvents.ASSET_CHANGED, () => {
        void sync({ retryFailed: true })
      }))
      context.addDisposer(() => {
        disposed = true
        for (const [key, record] of [...records]) {
          void unregisterRecord(key, record)
        }
      })
      void sync()
    },
  })
}

export const fontsSceneRendererPlugin = createFontsSceneRendererPlugin()

interface SceneFontsProjection {
  faces: ReadonlyArray<Readonly<Record<string, unknown>>>
  requiredRuntimePackages?: readonly string[]
}

interface SceneFontRecord {
  signature: string
  resourceKey: string
  state: 'loading' | 'loaded' | 'error'
}

function resolveFontsProjection(value: unknown): SceneFontsProjection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { faces: [] }
  }
  const record = value as Record<string, unknown>
  const faces = Array.isArray(record.faces)
    ? record.faces.filter(face => face && typeof face === 'object' && !Array.isArray(face)) as ReadonlyArray<Readonly<Record<string, unknown>>>
    : []
  const requiredRuntimePackages = Array.isArray(record.requiredRuntimePackages)
    ? record.requiredRuntimePackages.filter((item): item is string => typeof item === 'string')
    : undefined
  return { faces, requiredRuntimePackages }
}

function fontFaceIdentity(face: Readonly<Record<string, unknown>>): string {
  const id = stringValue(face.id)
  if (id)
    return id
  return [
    normalizeFontKeySegment(face.family),
    normalizeFontKeySegment(face.style || 'normal'),
    normalizeFontKeySegment(face.weight ?? 'normal'),
    normalizeFontKeySegment(face.stretch || 'normal'),
    normalizeFontKeySegment(face.unicodeRange || 'all'),
  ].join(':')
}

function fontFaceSignature(face: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    id: stringValue(face.id),
    family: stringValue(face.family),
    assetName: stringValue(face.assetName),
    bundleName: stringValue(face.bundleName),
    locale: stringValue(face.locale),
    style: stringValue(face.style),
    weight: stringOrNumberValue(face.weight),
    stretch: stringValue(face.stretch),
    display: stringValue(face.display),
    unicodeRange: stringValue(face.unicodeRange),
    featureSettings: stringValue(face.featureSettings),
    variationSettings: stringValue(face.variationSettings),
    ascentOverride: stringValue(face.ascentOverride),
    descentOverride: stringValue(face.descentOverride),
    lineGapOverride: stringValue(face.lineGapOverride),
    contentPackageId: stringValue(face.contentPackageId),
    metadata: isRecord(face.metadata) ? face.metadata : undefined,
  })
}

function normalizeFontKeySegment(value: unknown): string {
  return String(value).trim().toLowerCase().replace(/\s+/g, '-')
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function stringOrNumberValue(value: unknown): string | number | undefined {
  return typeof value === 'string' || typeof value === 'number' ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
