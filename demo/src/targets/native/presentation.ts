import type { NativeRendererEngineViewProjection } from '@quajs/engine-native'
import type { NativeUiSurfaceNodeProjection } from '@quajs/quaui/runtime'
import type { ViewUiProjection } from '@quajs/render-core'
import { createNativeRendererViewProjection } from '@quajs/engine-native'
import { createUiFeatureSurfaceOverlays } from '@quajs/render-core'
import { DEMO_LOADING_SURFACE, DEMO_UI_FEATURE_SURFACES } from '../../game/ui/features'
import { DEMO_APP_ELEMENT_ID, DEMO_ART_ELEMENT_ID } from '../../game/ui/surface'

// Only after GPU readiness, keep the same QUI nodes over the prepared menu.
// Their opacity transitions run on the renderer clock, without JS frame updates.
function withTitleReveal(view: NativeRendererEngineViewProjection) {
  const ui = view.ui as ViewUiProjection
  const title = ui.overlays?.[DEMO_APP_ELEMENT_ID]
  const art = ui.overlays?.[DEMO_ART_ELEMENT_ID]
  const [cover] = createUiFeatureSurfaceOverlays(view, [DEMO_LOADING_SURFACE])
  if (title?.screen !== 'title' || !cover)
    return
  const root = cover.surface.root as NativeUiSurfaceNodeProjection
  root.opacity = 0
  const transfer = root.children?.find(child => child.id === 'loading-transfer')
  if (transfer)
    transfer.opacity = 0
  return { ...view, ui: { ...ui, overlays: { ...(art && { [DEMO_ART_ELEMENT_ID]: art }), [DEMO_APP_ELEMENT_ID]: title, [cover.elementId]: cover } } }
}

/** Pure product styling of the native DTO, analogous to the Web stylesheet. */
export function projectDemoNativeView(view: NativeRendererEngineViewProjection, revealTitle = false) {
  const reveal = revealTitle && withTitleReveal(view)
  const projected = createNativeRendererViewProjection(reveal || view, { featureSurfaces: reveal ? [] : DEMO_UI_FEATURE_SURFACES, projectAnimations: false })
  const dialogue = projected.dialogue as Record<string, unknown> | undefined
  if (dialogue) {
    dialogue.chrome = {
      minHeight: 250,
      paddingX: 52,
      paddingTop: 30,
      paddingBottom: 76,
      speakerGap: 14,
      fillColor: '#f5f3ebf5',
      backgroundImage: { assetType: 'images', assetName: 'ui/paper-grain.png' },
      borderColor: '#c7d2c5',
      accentColor: '#42796e',
      textStyle: { fontFamily: ['Noto Sans'], fontSize: 30, lineHeight: 54, letterSpacing: 1.05, color: '#29453f' },
      speakerStyle: { fontFamily: ['Noto Sans'], fontSize: 25, lineHeight: 37.5, letterSpacing: 3, color: '#42796e', fontWeight: 600 },
    }
  }
  const choices = projected.choices as Record<string, unknown> | undefined
  if (choices) {
    choices.chrome = { width: 1040, fontSize: 26, lineHeight: 44.2, paddingX: 40, paddingY: 22, gap: 14, fillColor: '#f5f3eb', textColor: '#29453f', borderColor: '#42796e' }
  }
  for (const character of (projected.characters ?? []) as { position?: Record<string, unknown> }[]) {
    character.position = { width: 640, height: 1280, ...character.position }
  }
  return projected
}
