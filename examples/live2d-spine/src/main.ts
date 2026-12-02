import type { CubismCoreRuntimeLike } from '@quajs/renderer-web/plugins/live2d'
import type { SpineWebGLRuntimeAdapter } from '@quajs/renderer-web/plugins/spine'
import { MemoryAssetStorage } from '@quajs/assets'
import { createViteDevAssetRuntime, createWebAssetsAdapter } from '@quajs/assets-web'
import { QuaEngine } from '@quajs/engine'
import { AnimationPlugin } from '@quajs/plugin-animation'
import {
  clearLive2DWithEngine,
  getLive2DProjection,
  Live2DPlugin,
  playLive2DMotionWithEngine,
  showLive2DWithEngine,
} from '@quajs/plugin-live2d'
import { SettingsPlugin } from '@quajs/plugin-settings'
import {
  clearSpineWithEngine,
  getSpineProjection,
  playSpineAnimationWithEngine,
  showSpineWithEngine,
  SpinePlugin,
} from '@quajs/plugin-spine'
import { createQuaWebDomRenderer } from '@quajs/renderer-web'
import { createCharacterWebRendererPlugin } from '@quajs/renderer-web/plugins/character'
import { createDialogueWebRendererPlugin } from '@quajs/renderer-web/plugins/dialogue'
import {
  createCubismWebDriver,
  createLive2DWebRendererPlugin,

} from '@quajs/renderer-web/plugins/live2d'
import {
  createSpineWebGLDriver,
  createSpineWebRendererPlugin,

} from '@quajs/renderer-web/plugins/spine'
import { MemoryBackend } from '@quajs/store'
import './styles.css'

interface CanvasStats {
  key: string
  status: string | null
  domVisible: boolean
  width: number
  height: number
  nonTransparentPixels: number
  opaquePixels: number
  boundingBox: { minX: number, minY: number, maxX: number, maxY: number } | null
}

interface QuaDemoApi {
  engine: QuaEngine
  haruExpression: (expression: 'neutral' | 'happy' | 'surprised') => Promise<void>
  haruTapMotion: () => Promise<{ playbackId: string, durationMs: number }>
  minaOutfit: (outfit: 'casual' | 'dress' | 'cape') => Promise<void>
  spineboyJump: () => Promise<{ playbackId: string, durationMs: number }>
  speakHaru: (text?: string) => Promise<void>
  speakMina: (text?: string) => Promise<void>
  saveAndReloadTest: () => Promise<{ beforeCount: number, clearedCount: number, afterCount: number }>
  inspectCanvasStats: () => CanvasStats[]
  inspectState: () => {
    characters: ReturnType<QuaEngine['getViewState']>['characters']
    dialogue: ReturnType<QuaEngine['getViewState']>['dialogue']
    live2d: ReturnType<typeof getLive2DProjection>
    spine: ReturnType<typeof getSpineProjection>
    canvases: CanvasStats[]
  }
}

declare global {
  interface Window {
    Live2DCubismCore?: CubismCoreRuntimeLike
    spine?: SpineWebGLRuntimeAdapter
    __quaDemo?: QuaDemoApi
  }
}

const HARU_DIALOGUE = 'Live2D Cubism 5 & Spine 4.2 dynamic 2D plugins are live on the same QuaEngine stage!'
const MINA_DIALOGUE = 'Switching Spine Mix-and-Match composite skins, layered tracks, and lip-sync live via @quajs/pipeline.'

function setStatus(text: string): void {
  const statusEl = document.getElementById('status')
  if (statusEl) {
    statusEl.textContent = text
  }
}

function isElementVisible(element: HTMLElement): boolean {
  let cur: HTMLElement | null = element
  while (cur) {
    const style = getComputedStyle(cur)
    if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') <= 0.01) {
      return false
    }
    cur = cur.parentElement
  }
  return true
}

function measureCanvasStats(canvas: HTMLCanvasElement): CanvasStats {
  const key = canvas.getAttribute('data-qua-live2d-key')
    || canvas.getAttribute('data-qua-spine-key')
    || 'unknown'
  const status = canvas.getAttribute('data-live2d-status')
    ?? canvas.getAttribute('data-spine-status')
  const domVisible = isElementVisible(canvas)
  const width = canvas.width
  const height = canvas.height
  if (width === 0 || height === 0) {
    return {
      key,
      status,
      domVisible,
      width,
      height,
      nonTransparentPixels: 0,
      opaquePixels: 0,
      boundingBox: null,
    }
  }

  const probeCanvas = document.createElement('canvas')
  probeCanvas.width = width
  probeCanvas.height = height
  const ctx = probeCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    return {
      key,
      status,
      domVisible,
      width,
      height,
      nonTransparentPixels: 0,
      opaquePixels: 0,
      boundingBox: null,
    }
  }

  ctx.drawImage(canvas, 0, 0)
  const pixels = ctx.getImageData(0, 0, width, height).data
  let nonTransparentPixels = 0
  let opaquePixels = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[rowOffset + x * 4 + 3]
      if (alpha > 8) {
        nonTransparentPixels += 1
        if (alpha > 200) {
          opaquePixels += 1
        }
        if (x < minX)
          minX = x
        if (y < minY)
          minY = y
        if (x > maxX)
          maxX = x
        if (y > maxY)
          maxY = y
      }
    }
  }

  return {
    key,
    status,
    domVisible,
    width,
    height,
    nonTransparentPixels,
    opaquePixels,
    boundingBox: maxX >= minX && maxY >= minY
      ? { minX, minY, maxX, maxY }
      : null,
  }
}

function inspectAllCanvases(): CanvasStats[] {
  const canvases = document.querySelectorAll<HTMLCanvasElement>('[data-qua-live2d-key], [data-qua-spine-key]')
  return [...canvases].map(measureCanvasStats)
}

async function seedScene(engine: QuaEngine): Promise<void> {
  // 1. Standalone Live2D instance on `scene` plane (Rice)
  await showLive2DWithEngine(engine, 'rice-familiar', 'live2d/Rice/Rice.model3.json', {
    plane: 'scene',
    x: 240,
    y: 455,
    width: 440,
    height: 540,
    zIndex: 2,
    autoBlink: true,
    autoBreath: true,
    physics: true,
  })
  await playLive2DMotionWithEngine(engine, 'rice-familiar', 'Idle', {
    index: 0,
    loop: true,
  })

  // 2. Character-bound Live2D (Haru) via character.metadata.live2d
  await engine.showCharacter({
    id: 'haru',
    name: 'Haru',
    visible: true,
    expression: 'happy',
    position: {
      x: 690,
      y: 435,
      anchor: 'center',
    },
    layer: 5,
    metadata: {
      live2d: {
        model: 'live2d/Haru/Haru.model3.json',
        width: 620,
        height: 780,
        autoBlink: true,
        autoBreath: true,
        physics: true,
        lipSync: {
          enabled: true,
          mode: 'dialogue',
          parameterIds: ['ParamMouthOpenY'],
          min: 0,
          max: 1,
          smoothing: 0.2,
        },
        expressionMap: {
          neutral: 'F01',
          happy: {
            expression: 'F02',
          },
          surprised: {
            expression: 'F06',
            params: [{ id: 'ParamAngleZ', value: 8 }],
          },
        },
      },
    },
  })

  // 3. Character-bound Spine (Mina — mix-and-match-pro.json) via character.metadata.spine
  await engine.showCharacter({
    id: 'mina',
    name: 'Mina',
    visible: true,
    expression: 'casual',
    position: {
      x: 1230,
      y: 440,
      anchor: 'center',
    },
    layer: 5,
    metadata: {
      spine: {
        skeleton: 'spine/mix-and-match/mix-and-match-pro.json',
        atlas: 'spine/mix-and-match/mix-and-match-pma.atlas',
        premultipliedAlpha: true,
        width: 560,
        height: 750,
        tracks: [
          {
            trackIndex: 1,
            playbackId: 'mina-blink',
            animation: 'blink',
            loop: true,
            alpha: 1,
          },
        ],
        lipSync: {
          enabled: true,
          mode: 'dialogue',
          trackIndex: 4,
          animation: 'aware',
          min: 0,
          max: 0.85,
        },
        expressionMap: {
          casual: {
            skins: [
              'skin-base',
              'nose/short',
              'eyes/violet',
              'hair/long-blue-with-scarf',
              'clothes/hoodie-blue-and-scarf',
              'legs/pants-jeans',
              'legs/boots-pink',
              'accessories/bag',
            ],
            animation: 'idle',
            trackIndex: 0,
            loop: true,
          },
          dress: {
            skins: ['full-skins/girl-spring-dress'],
            animation: 'dance',
            trackIndex: 0,
            loop: true,
          },
          cape: {
            skins: ['full-skins/girl-blue-cape'],
            animation: 'dress-up',
            trackIndex: 0,
            loop: true,
          },
        },
      },
    },
  })

  // 4. Standalone binary Spine (.skel) instance on `stage` plane (Spineboy)
  await showSpineWithEngine(engine, 'spineboy-guard', 'spine/spineboy/spineboy-pro.skel', {
    atlas: 'spine/spineboy/spineboy-pma.atlas',
    premultipliedAlpha: true,
    plane: 'stage',
    x: 1680,
    y: 465,
    width: 440,
    height: 540,
    zIndex: 6,
    animation: 'walk',
    loop: true,
  })

  await engine.showDialogue({
    characterId: 'haru',
    characterName: 'Haru',
    speaker: 'Haru (Live2D Character)',
    text: HARU_DIALOGUE,
    typewriter: { enabled: false },
  })
}

async function waitAnimationFrames(count = 2): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  }
}

async function bootstrap(): Promise<void> {
  const stageRoot = document.getElementById('stage-root')
  if (!stageRoot) {
    throw new Error('Missing #stage-root element')
  }
  if (!window.Live2DCubismCore || !window.spine) {
    setStatus('Missing public SDKs in .cache/sdk — run fetch-assets first')
    throw new Error('Missing window.Live2DCubismCore or window.spine. Run pnpm --filter @quajs/example-live2d-spine fetch-assets')
  }

  setStatus('Initializing assets & QuaEngine...')
  const storage = new MemoryAssetStorage()
  const assets = await createViteDevAssetRuntime({
    manifestUrl: '/@public-assets/assets/manifest.json',
    assetBaseUrl: '/@public-assets/assets',
    web: {
      databaseName: 'live2d-spine-example-assets',
      storage,
    },
  })

  const engine = new QuaEngine({
    layout: 'landscape',
    assets: {
      adapter: createWebAssetsAdapter({
        databaseName: 'live2d-spine-engine-assets',
        storage,
      }),
      provider: assets.getProvider(),
      locale: 'default',
      enableCache: false,
    },
    store: {
      storage: {
        backend: MemoryBackend,
      },
    },
    saves: {
      preview: {
        defaults: {
          mode: 'disabled',
        },
      },
    },
    trustPolicy: {
      allowUnsignedInDevelopment: true,
    },
  })

  engine
    .use(new SettingsPlugin())
    .use(new AnimationPlugin())
    .use(new Live2DPlugin())
    .use(new SpinePlugin())

  await engine.init()

  const live2dDriver = createCubismWebDriver({
    core: window.Live2DCubismCore,
    preserveDrawingBuffer: true,
  })
  const spineDriver = createSpineWebGLDriver({
    runtime: window.spine,
    preserveDrawingBuffer: true,
  })

  const renderer = createQuaWebDomRenderer({
    container: stageRoot,
    pipeline: engine.getPipeline(),
    assets: engine.getAssets(),
    initialView: engine.getViewState(),
    unstyled: true,
    plugins: [
      createCharacterWebRendererPlugin({ transitions: false }),
      createDialogueWebRendererPlugin(),
      createLive2DWebRendererPlugin({ driver: live2dDriver }),
      createSpineWebRendererPlugin({ driver: spineDriver }),
    ],
  })

  await renderer.mount()
  await seedScene(engine)

  const api: QuaDemoApi = {
    engine,
    async haruExpression(expression) {
      setStatus(`Haru expression -> ${expression}`)
      await engine.setCharacterExpression('haru', expression)
    },
    async haruTapMotion() {
      setStatus('Haru playing TapBody (wait=true)...')
      const started = performance.now()
      const result = await playLive2DMotionWithEngine(engine, 'haru', 'TapBody', {
        index: 0,
        speed: 2,
        wait: true,
        timeoutMs: 10_000,
      })
      const durationMs = Math.round(performance.now() - started)
      setStatus(`Haru TapBody ended (${durationMs}ms)`)
      return { playbackId: result.playbackId, durationMs }
    },
    async minaOutfit(outfit) {
      setStatus(`Mina Spine outfit -> ${outfit}`)
      await engine.setCharacterExpression('mina', outfit)
    },
    async spineboyJump() {
      setStatus('Spineboy playing jump (wait=true)...')
      const started = performance.now()
      const result = await playSpineAnimationWithEngine(engine, 'spineboy-guard', 'jump', {
        trackIndex: 0,
        loop: false,
        wait: true,
        timeoutMs: 10_000,
      })
      const durationMs = Math.round(performance.now() - started)
      await playSpineAnimationWithEngine(engine, 'spineboy-guard', 'walk', {
        trackIndex: 0,
        loop: true,
      })
      setStatus(`Spineboy jump ended (${durationMs}ms) -> walk`)
      return { playbackId: result.playbackId, durationMs }
    },
    async speakHaru(text = HARU_DIALOGUE) {
      setStatus('Haru speaking (Live2D lip-sync)')
      await engine.showDialogue({
        characterId: 'haru',
        characterName: 'Haru',
        speaker: 'Haru (Live2D Character)',
        text,
        typewriter: { enabled: false },
      })
    },
    async speakMina(text = MINA_DIALOGUE) {
      setStatus('Mina speaking (Spine lip-sync)')
      await engine.showDialogue({
        characterId: 'mina',
        characterName: 'Mina',
        speaker: 'Mina (Spine Character)',
        text,
        typewriter: { enabled: false },
      })
    },
    async saveAndReloadTest() {
      setStatus('Saving slot...')
      const beforeCount = inspectAllCanvases().filter(c => c.domVisible && c.nonTransparentPixels > 0).length
      await engine.saveToSlot('demo-slot')

      await clearLive2DWithEngine(engine)
      await clearSpineWithEngine(engine)
      await engine.hideCharacter('haru')
      await engine.hideCharacter('mina')
      await waitAnimationFrames(3)
      const clearedCount = inspectAllCanvases().filter(c => c.domVisible).length

      setStatus('Reloading from demo-slot...')
      await engine.loadFromSlot('demo-slot', { force: true })
      await waitAnimationFrames(4)
      const afterCount = inspectAllCanvases().filter(c => c.domVisible).length
      setStatus('Restored from slot')
      return { beforeCount, clearedCount, afterCount }
    },
    inspectCanvasStats: inspectAllCanvases,
    inspectState() {
      const view = engine.getViewState()
      return {
        characters: view.characters,
        dialogue: view.dialogue,
        live2d: getLive2DProjection(engine),
        spine: getSpineProjection(engine),
        canvases: inspectAllCanvases(),
      }
    },
  }

  window.__quaDemo = api

  const actionHandlers: Record<string, () => Promise<unknown>> = {
    'haru-neutral': () => api.haruExpression('neutral'),
    'haru-happy': () => api.haruExpression('happy'),
    'haru-surprised': () => api.haruExpression('surprised'),
    'haru-tap': () => api.haruTapMotion(),
    'speak-haru': () => api.speakHaru(),
    'mina-casual': () => api.minaOutfit('casual'),
    'mina-dress': () => api.minaOutfit('dress'),
    'mina-cape': () => api.minaOutfit('cape'),
    'speak-mina': () => api.speakMina(),
    'spineboy-jump': () => api.spineboyJump(),
    'save-reload': () => api.saveAndReloadTest(),
  }

  document.getElementById('controls')?.addEventListener('click', (event) => {
    const target = event.target instanceof HTMLElement ? event.target.closest('button[data-action]') : null
    const action = target?.getAttribute('data-action')
    if (!action || !actionHandlers[action]) {
      return
    }
    void actionHandlers[action]().catch((error) => {
      console.error(`Action "${action}" failed`, error)
      setStatus(`Error: ${error instanceof Error ? error.message : String(error)}`)
    })
  })

  setStatus('Ready — Live2D Cubism 5 (Rice + Haru) & Spine 4.2 (Mina + Spineboy)')
}

void bootstrap().catch((error) => {
  console.error('Failed to bootstrap Live2D + Spine example', error)
  setStatus(`Boot error: ${error instanceof Error ? error.message : String(error)}`)
})
