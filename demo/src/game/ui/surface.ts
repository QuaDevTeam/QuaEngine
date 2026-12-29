import type { SaveSlotProjection, ViewLayoutProjection } from '@quajs/render-core'
import {
  analyzeQssSource,
  compileQuiTsxProjection,
} from '@quajs/quaui/runtime'
import { DemoApp } from './app'
import appQssSource from './app.scss?raw'
import { TitleSurface } from './screens/shell'

export type DemoAppScreen
  = | 'backlog'
    | 'credits'
    | 'opening'
    | 'gallery'
    | 'game'
    | 'game-over'
    | 'game-menu'
    | 'save-load'
    | 'save-confirm'
    | 'settings'
    | 'story-tree'
    | 'system'
    | 'title'
    | 'title-confirm'
    | 'quit-confirm'

export interface DemoAppListItem {
  id: string
  label: string
  disabled?: boolean
}

export interface DemoChapterItem extends DemoAppListItem {
  chapter: string
  description?: string
  current?: boolean
  unlocked?: boolean
}

export interface DemoAppSurfaceState {
  /** Translation function — called for every static UI string. */
  t: (key: string) => string
  pendingSaveSlotId?: string
  canContinue: boolean
  autoActive: boolean
  gameOverDescription: string
  gameOverSubtitle: string
  gameOverTitle: string
  gameMenuSubtitle: string
  saveLoadTitle: string
  saveLoadMode: 'load' | 'save'
  saveSlotItems: readonly SaveSlotProjection[]
  screen: DemoAppScreen
  skipActive: boolean
  storyTreeItems: readonly DemoChapterItem[]
  title: string
  videoTitle?: boolean
  titleSurface: boolean

}

export const DEMO_APP_ELEMENT_ID = 'demo-app-shell'
export const DEMO_APP_SURFACE_KEY = 'demo/app'
export const DEMO_ART_ELEMENT_ID = 'demo-title-art'
export const PAGE_DURATION_MS = 220

const appQss = analyzeQssSource(appQssSource)
assertValidNativeUiDocument('app.qss', appQss.diagnostics)

// Keep the painting and its image lease in place while only the foreground
// page changes. Fading two copies of an opaque picture would expose black.
export function createTitleArt(videoTitle = false) {
  const { root } = compileQuiTsxProjection(TitleSurface({ videoTitle }), { qss: appQss })
  return {
    visible: true,
    interactive: false,
    renderMode: 'render-only',
    overlayStack: 'hud',
    zIndex: 9,
    videoTitle,
    surface: { key: DEMO_APP_SURFACE_KEY, pageTransition: { key: 'art', durationMs: 0 }, root },
  }
}

export function createDemoAppSurface(state: DemoAppSurfaceState, layout: Readonly<ViewLayoutProjection>): Record<string, unknown> {
  // DemoApp is called with the current view state — all conditionals and
  // loops are evaluated here (TSX semantics), producing a resolved QuiNode tree.
  const root = DemoApp({ view: { ...state, layout } })

  const projection = compileQuiTsxProjection(root, {
    qss: appQss,
  })

  if (!projection.root) {
    throw new Error('Native demo TSX compilation produced no app surface root.')
  }

  return {
    visible: true,
    // The app shell is the base plate for every screen, not a modal shield:
    // its full-stage overlay shell must not swallow pointer hits aimed at
    // engine projections below it (choices, dialogue advance). Interactive
    // content lives on the surface nodes themselves; system screens draw
    // their own Backdrop nodes when they need to block what is underneath.
    interactive: false,
    // Feature panels mount above this foreground in the overlay stack.
    overlayStack: 'hud',
    zIndex: 10,
    surface: {
      key: DEMO_APP_SURFACE_KEY,
      pageTransition: {
        // The confirm dialog is drawn over the same slot grid. Retaining a
        // second copy would double-paint the grid and its backdrop.
        key: state.screen === 'save-confirm' ? 'save-load' : state.screen,
        durationMs: ['game', 'system', 'opening'].includes(state.screen) ? 0 : PAGE_DURATION_MS,
      },
      ...(state.screen === 'game' ? { safeAreaAnchor: [0.95, 1] } : {}),
      root: projection.root,
    },
  }
}

function assertValidNativeUiDocument(
  name: string,
  diagnostics: readonly { code?: string, message?: string }[],
): void {
  if (diagnostics.length === 0) {
    return
  }
  const summary = diagnostics
    .map(d => `${d.code || 'NATIVE_UI'}: ${d.message || 'invalid document'}`)
    .join('; ')
  throw new Error(`${name} is invalid: ${summary}`)
}
