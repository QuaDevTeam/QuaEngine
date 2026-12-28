import { getWebAudioPlaybackEntries } from '@quajs/renderer-web/audio'
import { mountAssetLoadingScene } from '@quajs/renderer-web/plugins/asset-loading'
import { createApp } from 'vue'

import { createQuaGameApp } from '../../game/bootstrap'
import { createDemoMediaReview } from '../../game/media-review'
import { createDemoRuntime } from '../../game/runtime'
import { createDemoLoadingSurface } from '../../game/ui/features'
import { LOADING_LABELS } from '../../game/ui/loading'
import { revealTitle } from './title-reveal'
import '@quajs/renderer-vue/styles/base.scss'
import '../../game/styles.scss'

let disposeLoading: (() => void) | undefined

async function bootstrapWeb() {
  const runtime = await createDemoRuntime()
  disposeLoading = mountAssetLoadingScene({
    container: document.body,
    pipeline: runtime.engine.getPipeline(),
    getViewState: () => runtime.engine.getViewState(),
    assets: runtime.assets,
    surface: createDemoLoadingSurface(runtime.hasLoadingArtwork),
    labels: LOADING_LABELS,
  })
  await runtime.start(async () => {
    const app = await createQuaGameApp(runtime)
    const root = createApp(app).mount('#app').$el as HTMLElement
    if (!runtime.editorPreview && root.dataset.mainMenu)
      return revealTitle(root)
  })
  if (import.meta.env.VITE_QUA_PARITY === '1') {
    // Review builds expose observations only; progression always uses real input.
    const media = createDemoMediaReview(runtime)
    Object.assign(globalThis, { __QUA_DEMO_REVIEW__: { view: () => runtime.engine.getViewState(), point: () => runtime.engine.getStoryPoint(), media, audioPlayback: () => getWebAudioPlaybackEntries(runtime.engine.getPipeline()) } })
  }
  if (import.meta.env.DEV && import.meta.env.VITE_QUA_EDITOR_PREVIEW === '1') {
    const [{ mountWebPreviewDevtools }, { getWebAudioPlaybackEntries }] = await Promise.all([
      import('@quajs/renderer-web/devtools'),
      import('@quajs/renderer-web/audio'),
    ])
    const dispose = mountWebPreviewDevtools({ container: document.getElementById('app')!, pipeline: runtime.engine.getPipeline(), getViewState: () => runtime.engine.getViewState(), getAudioPlayback: () => getWebAudioPlaybackEntries(runtime.engine.getPipeline()) })
    import.meta.hot?.dispose(dispose)
  }
  import.meta.hot?.dispose(() => disposeLoading?.())
}

void bootstrapWeb().catch((error) => {
  disposeLoading?.()
  console.error('Game startup failed', error)
  const message = document.createElement('p')
  const startup = document.createElement('div')
  startup.className = 'qua-startup'
  message.setAttribute('role', 'alert')
  message.textContent = '暂时无法启动游戏，请重试。'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重新加载'
  retry.addEventListener('click', () => location.reload())
  startup.append(message, retry)
  document.getElementById('app')?.replaceChildren(startup)
  retry.focus()
})
