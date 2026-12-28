import type { UiFeatureSurfaceEntry } from '@quajs/render-core'
import {
  createAchievementUiSurfaceFeature,
} from '@quajs/plugin-achievement/surface'
import { createAssetLoadingUiSurfaceFeature } from '@quajs/plugin-asset-loading/surface'
import { createBacklogUiSurfaceFeature } from '@quajs/plugin-backlog/surface'
import { createGalleryUiSurfaceFeature } from '@quajs/plugin-gallery/surface'
import { createSettingsUiSurfaceFeature } from '@quajs/plugin-settings/surface'
import { demoPanelRect } from '../ui-presentation'
import { withDemoFeatureSkin } from './feature-skin'
import { renderDemoLoading } from './loading'

// Native GPU preparation starts with the startup QPK already mounted. Other
// hosts opt in only once their local copy of the illustration is available.
export function createDemoLoadingSurface(hasArtwork?: () => boolean) {
  return createAssetLoadingUiSurfaceFeature({
    render: (state, context) => renderDemoLoading(state, context, hasArtwork?.() ?? Boolean(state.preparation)),
  })
}

export const DEMO_LOADING_SURFACE = createDemoLoadingSurface()

export const DEMO_UI_FEATURE_SURFACES: readonly UiFeatureSurfaceEntry[] = Object.freeze([
  DEMO_LOADING_SURFACE,
  createAchievementUiSurfaceFeature(),
  withDemoFeatureSkin(createBacklogUiSurfaceFeature({ resolvePanelBounds: context => demoPanelRect(1460, 930, false, context.logicalWidth, context.logicalHeight) })),
  createGalleryUiSurfaceFeature({ layout: 'grid' }),
  withDemoFeatureSkin(createSettingsUiSurfaceFeature()),
])
