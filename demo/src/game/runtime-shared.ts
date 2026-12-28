import type { EditorPreviewRuntimeOptions } from '@quajs/editor-core/runtime'
import type { EngineConfig, EnginePlugin } from '@quajs/engine'
import type { BacklogEntry, BacklogFilterContext } from '@quajs/plugin-backlog'
import type { SettingsStorageAdapter } from '@quajs/plugin-settings'
import { QuaEngine, ScreenshotModePlugin, UiOverlayPlugin } from '@quajs/engine'
import { AchievementPlugin } from '@quajs/plugin-achievement'
import { AnimationPlugin } from '@quajs/plugin-animation'
import { AUDIO_SPATIAL_PRESETS, AudioPlugin } from '@quajs/plugin-audio'
import { BackgroundPlugin } from '@quajs/plugin-background'
import { BacklogPlugin, getBacklogProjection } from '@quajs/plugin-backlog'
import { FontsPlugin } from '@quajs/plugin-fonts'
import { GalleryPlugin } from '@quajs/plugin-gallery'
import { SettingsPlugin } from '@quajs/plugin-settings'
import { StoryGraphPlugin } from '@quajs/plugin-story-graph'
import { DEMO_SUPPORTED_LOCALES } from './config'
import { registerDemoCharacters } from './content/characters'
import { registerDemoGallery } from './content/gallery'
import { registerDemoStoryGraph } from './content/story-tree'
import { shouldRecordDemoBacklog } from './story/backlog-policy'
import { DemoStoryPlugin } from './story/prologue-state'

// The Native startup QPK carries the title face. The body face arrives with the main pack.
export const DEMO_TEXT_FACE = {
  id: 'demo-noto-sans-regular',
  family: 'Noto Sans',
  assetName: 'NotoSansCJKsc-Regular.otf',
  weight: 400,
  style: 'normal',
  display: 'swap',
}
export const DEMO_TITLE_FACE = {
  id: 'demo-noto-serif-regular',
  family: 'Noto Serif',
  assetName: 'NotoSerifSC-Regular.otf',
  weight: 400,
  style: 'normal',
  display: 'swap',
}

export interface DemoEngineRuntimeOptions {
  editorResources?: EditorPreviewRuntimeOptions['getResources']
  engine: EngineConfig
  deferFonts?: boolean
  plugins?: EnginePlugin[]
  onEngineReady?: (engine: QuaEngine) => Promise<void>
  systemLocale?: string
  settingsStorage?: SettingsStorageAdapter
}

export async function createDemoEngineRuntime(options: DemoEngineRuntimeOptions) {
  registerDemoCharacters()
  const engine = new QuaEngine({
    ...options.engine,
    saves: {
      ...options.engine.saves,
      preview: {
        ...options.engine.saves?.preview,
        defaults: {
          // All demo save cards are text-only, including chapter/continue slots.
          // A capture request before the opening step or title navigation would
          // stall native until timeout because this host has no preview provider.
          mode: 'disabled',
          ...options.engine.saves?.preview?.defaults,
        },
      },
    },
  })
  const animation = new AnimationPlugin()
  const achievement = new AchievementPlugin({
    profileId: 'call-me-tomorrow',
    notifications: { mode: 'toast', durationMs: 3200 },
  })
  const audio = new AudioPlugin({
    // Voices come from their speaker on the stage. A reference just short of the 1.5 m
    // they stand away takes 1.2 dB off, so that the near ear and the room do not clip.
    defaultSpatial: { voice: { ...AUDIO_SPATIAL_PRESETS['follow-speaker'], refDistance: 1.3, stageSpreadDeg: 140 } },
    rooms: {
      'civic-room': { sizeMeters: 12, decayMs: 650, damping: 0.5, level: 0.2 },
      'exhibition-room': { sizeMeters: 14, decayMs: 1300, damping: 0.3, level: 0.27 },
      'boat-cabin': { sizeMeters: 6, decayMs: 250, damping: 0.6, level: 0.15 },
      'emptied-archive': { sizeMeters: 8, decayMs: 900, damping: 0.25, level: 0.26 },
    },
  })
  const backlog = new BacklogPlugin({
    filter: (entry: BacklogEntry, { engine }: BacklogFilterContext) => shouldRecordDemoBacklog(entry, getBacklogProjection(engine).entries.at(-1)),
  })
  const background = new BackgroundPlugin()
  const storyGraph = new StoryGraphPlugin()
  const gallery = new GalleryPlugin({ profileId: 'call-me-tomorrow' })
  const fonts = new FontsPlugin()

  engine
    .use(new DemoStoryPlugin(engine))
    .use(background)
    .use(animation)
    .use(audio)
    .use(backlog)
    .use(storyGraph)
    .use(gallery)
    .use(new SettingsPlugin({
      profileId: 'call-me-tomorrow',
      storage: options.settingsStorage,
      builtin: {
        developer: {
          defaultLocale: 'zh-cn',
          supportedLocales: DEMO_SUPPORTED_LOCALES,
          systemLocale: options.systemLocale,
        },
        player: {
          textSpeedCps: 36,
          autoAdvanceDelayMs: 2000,
          skipMode: 'read',
        },
      },
    }))
    .use(achievement)
    .use(fonts)
    .use(new UiOverlayPlugin())
    .use(new ScreenshotModePlugin())

  for (const plugin of options.plugins || []) engine.use(plugin)
  await engine.init()
  await options.onEngineReady?.(engine)
  const registerFonts = () => fonts.registerFonts([DEMO_TEXT_FACE, DEMO_TITLE_FACE])
  if (!options.deferFonts)
    await registerFonts()
  await registerDemoGallery(gallery)
  await registerDemoStoryGraph(storyGraph)
  await engine.getPluginById<DemoStoryPlugin>('demo-story')?.refreshLibrary()

  const editorPreview = (import.meta.env.DEV || import.meta.env.SSR) && import.meta.env.VITE_QUA_EDITOR_PREVIEW === '1'
    ? await (await import('./story/editor-preview')).installDemoEditorPreview(engine, options.editorResources)
    : undefined

  return {
    registerFonts,
    editorPreview,
    achievement,
    animation,
    audio,
    backlog,
    background,
    engine,
    fonts,
    gallery,
    storyGraph,
  }
}
