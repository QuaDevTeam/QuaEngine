import type { DialogueTypewriterProjection } from '@quajs/render-core'
import { projectDialogue, viewAllowsDialogueChrome } from '@quajs/render-core'
import { SceneDialogueTypewriterRuntime } from '../dialogue-typewriter'
import { renderSceneDialogue } from '../projection'
import { onSceneFontsChanged } from '../text'
import { resolveAssetWithTargetPackages, runtimePackageCandidatesFromMetadata } from '../utils'
import { defineSceneRendererPlugin } from './core'
import { createSceneProjectionTask, subscribeSceneProjection } from './projection-task'

const MAX_CONCURRENT_TYPEWRITER_SOUNDS = 4
const TYPEWRITER_SOUND_FALLBACK_TTL_MS = 1000

export function createDialogueSceneRendererPlugin(options: { render?: typeof renderSceneDialogue } = {}) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/dialogue',
    setup(context) {
      let frame: number | undefined
      let pinnedSoundSignature: string | undefined
      const soundHandles = new Map<string, {
        handle: { stop: () => void | Promise<void>, dispose: () => void | Promise<void> }
        fallbackTimer?: number
      }>()

      const releaseSoundHandle = (scene: typeof context.scene, key: string) => {
        const record = soundHandles.get(key)
        if (!record)
          return
        if (record.fallbackTimer !== undefined) {
          scene.host.scheduler.clearTimeout(record.fallbackTimer)
        }
        soundHandles.delete(key)
        void record.handle.stop()
        void record.handle.dispose()
        scene.setLayerResource('dialogue-typewriter', key, undefined)
      }

      const releasePinnedTypewriterSound = () => {
        if (!pinnedSoundSignature)
          return
        pinnedSoundSignature = undefined
        context.scene.setLayerResource('dialogue-typewriter', 'active-sound', undefined)
      }

      const playTypewriterSound = createSceneProjectionTask<{ sound: NonNullable<DialogueTypewriterProjection['sound']>, visibleCharacters: number }>(context, 'dialogue-typewriter-sound', async (scene, { sound, visibleCharacters }) => {
        const packages = runtimePackageCandidatesFromMetadata({
          ...(sound.metadata || {}),
          ...(sound.contentPackageId ? { contentPackageId: sound.contentPackageId } : {}),
        })
        const resource = await resolveAssetWithTargetPackages(scene, 'audio', sound.assetKey, packages)
        if (!resource)
          return
        const sig = JSON.stringify([sound.assetKey, packages || []])
        if (pinnedSoundSignature !== sig) {
          pinnedSoundSignature = sig
          scene.setLayerResource('dialogue-typewriter', 'active-sound', resource)
        }
        while (soundHandles.size >= MAX_CONCURRENT_TYPEWRITER_SOUNDS) {
          const oldestKey = soundHandles.keys().next().value
          if (!oldestKey)
            break
          releaseSoundHandle(scene, oldestKey)
        }
        const key = `typewriter:${visibleCharacters}:${scene.host.runtime.now()}`
        scene.setLayerResource('dialogue-typewriter', key, resource)
        let handle: { stop: () => void | Promise<void>, dispose: () => void | Promise<void> } | undefined
        try {
          const audioHandle = await scene.host.audio.createAudioHandle(resource, {
            id: key,
            loop: false,
            volume: sound.gainDb === undefined ? 1 : 10 ** (sound.gainDb / 20),
            playbackRate: sound.playbackRate,
            bus: 'sfx',
          })
          handle = audioHandle
          const record: {
            handle: typeof audioHandle
            fallbackTimer?: number
          } = { handle: audioHandle }
          if (typeof audioHandle.onEnded === 'function') {
            audioHandle.onEnded(() => {
              if (soundHandles.get(key)?.handle !== audioHandle)
                return
              if (record.fallbackTimer !== undefined) {
                scene.host.scheduler.clearTimeout(record.fallbackTimer)
              }
              void audioHandle.dispose()
              soundHandles.delete(key)
              scene.setLayerResource('dialogue-typewriter', key, undefined)
            })
          }
          else {
            record.fallbackTimer = scene.host.scheduler.setTimeout(() => {
              if (soundHandles.get(key)?.handle === audioHandle) {
                releaseSoundHandle(scene, key)
              }
            }, TYPEWRITER_SOUND_FALLBACK_TTL_MS)
          }
          soundHandles.set(key, record)
          await audioHandle.play()
        }
        catch (error) {
          if (handle) {
            const rec = soundHandles.get(key)
            if (rec?.fallbackTimer !== undefined) {
              scene.host.scheduler.clearTimeout(rec.fallbackTimer)
            }
            void handle.stop()
            void handle.dispose()
            soundHandles.delete(key)
          }
          scene.setLayerResource('dialogue-typewriter', key, undefined)
          throw error
        }
      }, { subscribe: false })
      const typewriterRuntime = new SceneDialogueTypewriterRuntime({
        now: () => context.scene.host.runtime.now(),
        onSound: (sound, visibleCharacters) => {
          void playTypewriterSound({ sound, visibleCharacters }).catch(error => context.reportError(error, {
            message: 'Scene typewriter sound playback failed.',
            phase: 'renderer-scene:dialogue-typewriter-sound',
            pluginName: '@quajs/renderer-scene/dialogue',
          }))
        },
      })
      const renderTask = createSceneProjectionTask<Parameters<typeof renderSceneDialogue>[1]>(context, 'dialogue', (scene, projection) => (options.render || renderSceneDialogue)(scene, projection), { subscribe: false })
      const renderDialogue = (options?: Parameters<typeof renderSceneDialogue>[1]) => {
        void renderTask(options)
      }
      let sync: () => void
      const schedule = () => {
        if (frame !== undefined)
          return
        frame = context.scene.host.scheduler.requestFrame(() => {
          frame = undefined
          sync()
        })
      }
      sync = () => {
        if (!viewAllowsDialogueChrome(context.getViewState())) {
          typewriterRuntime.destroy()
          releasePinnedTypewriterSound()
          renderDialogue()
          return
        }
        const projectedDialogue = projectDialogue(
          context.getViewState().dialogue,
          context.getViewState().animations,
          context.scene.host.runtime.now(),
          context.getViewState().plugins.dialogue as Record<string, unknown> | undefined,
        )
        const typewriter = typewriterRuntime.project(projectedDialogue)
        renderDialogue({ typewriter })
        if (typewriter.revealing) {
          schedule()
        }
        else {
          releasePinnedTypewriterSound()
        }
      }

      context.addDisposer(context.scene.registerAdvanceInterceptor(() => {
        if (!viewAllowsDialogueChrome(context.getViewState())) {
          return false
        }
        const revealed = typewriterRuntime.revealNow()
        if (revealed) {
          sync()
        }
        return revealed
      }))
      context.addDisposer(subscribeSceneProjection(context, sync))
      context.addDisposer(context.scene.registerAnimationSync(sync))
      context.addDisposer(onSceneFontsChanged(context.scene.host, sync))
      context.addDisposer(() => {
        if (frame !== undefined) {
          context.scene.host.scheduler.cancelFrame(frame)
          frame = undefined
        }
        typewriterRuntime.destroy()
        releasePinnedTypewriterSound()
        for (const key of [...soundHandles.keys()]) {
          releaseSoundHandle(context.scene, key)
        }
        soundHandles.clear()
      })
      sync()
    },
  })
}

export const dialogueSceneRendererPlugin = createDialogueSceneRendererPlugin()
