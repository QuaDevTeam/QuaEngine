import type { QuaEngine } from '@quajs/engine'
import type {
  EditorAnimationSample,
  EditorAnimationSceneResult,
} from './animation.js'
import { validateAnimationSample } from './animation.js'

const id = 'editor:animation-preview'

/** Engine owns all preview writes; renderer remains an ordinary pipeline projection. */
export function createAnimationSceneRuntime(engine: QuaEngine) {
  let dialogue: ReturnType<QuaEngine['getViewState']>['dialogue'] | undefined
  let hidden = false
  let point: string | undefined
  const currentPoint = () => JSON.stringify(engine.getStoryPoint())
  const describe = (): EditorAnimationSceneResult => {
    const view = engine.getViewState()
    const characters = view.characters
      .filter(character => character.visible)
      .map(character => ({
        id: character.id,
        name: character.name || character.id,
      }))
    const speaker = (dialogue ?? view.dialogue).characterId
    const live2dProjection = view.plugins?.live2d as { instances?: Record<string, unknown> } | undefined
    const spineProjection = view.plugins?.spine as { instances?: Record<string, unknown> } | undefined
    const live2dInstances = Object.keys(live2dProjection?.instances ?? {})
    const spineInstances = Object.keys(spineProjection?.instances ?? {})
    return {
      characters,
      self: characters.some(character => character.id === speaker)
        ? speaker
        : characters[0]?.id,
      ...(live2dInstances.length ? { live2dInstances } : {}),
      ...(spineInstances.length ? { spineInstances } : {}),
    }
  }
  return {
    describe,
    async sample(
      sample: EditorAnimationSample,
    ): Promise<EditorAnimationSceneResult> {
      validateAnimationSample(sample)
      if (point !== undefined && point !== currentPoint())
        throw new Error('剧情位置已变化，请重新载入动画预览场景。')
      const state = describe()
      const self = sample.self ?? state.self
      const viewState = engine.getViewState()
      const targets = new Set(viewState.characters.map(character => character.id))
      const live2dIds = new Set(Object.keys((viewState.plugins?.live2d as { instances?: Record<string, unknown> } | undefined)?.instances ?? {}))
      const spineIds = new Set(Object.keys((viewState.plugins?.spine as { instances?: Record<string, unknown> } | undefined)?.instances ?? {}))
      const tracks = sample.tracks.map((track) => {
        const target
          = track.target === 'self' ? self && `character:${self}` : track.target
        if (!target) {
          throw new Error(
            `场景中没有动画目标 ${track.target}，请选择 self 绑定或其他场景。`,
          )
        }
        if (target.startsWith('live2dInstance:')) {
          if (!live2dIds.has(target.slice('live2dInstance:'.length))) {
            throw new Error(`场景中没有 Live2D 实例 ${target}。`)
          }
        }
        else if (target.startsWith('spineInstance:')) {
          if (!spineIds.has(target.slice('spineInstance:'.length))) {
            throw new Error(`场景中没有 Spine 实例 ${target}。`)
          }
        }
        else if (!targets.has(target.slice('character:'.length))) {
          throw new Error(
            `场景中没有动画目标 ${track.target}，请选择 self 绑定或其他场景。`,
          )
        }
        return { ...track, target }
      })
      dialogue ??= structuredClone(engine.getViewState().dialogue)
      point ??= currentPoint()
      await engine.stopAuto()
      await engine.stopSkip()
      if (sample.hideDialogue !== hidden) {
        if (sample.hideDialogue) {
          await engine.hideDialogue()
        }
        else if (dialogue.visible) {
          await engine.showDialogue({
            ...dialogue,
            typewriter: { ...dialogue.typewriter, enabled: false },
          })
        }
        hidden = sample.hideDialogue
      }
      await engine.setAnimationProjection({
        id,
        state: 'paused',
        startedAt: 0,
        pausedAt: sample.time,
        duration: sample.duration,
        playbackRate: sample.playbackRate,
        delay: sample.delay,
        loop: sample.loop,
        direction: sample.direction,
        fill: sample.fill,
        commit: 'none',
        resolvedTracks: tracks,
      })
      return state
    },
    async release(): Promise<void> {
      if (!dialogue)
        return
      await engine.removeAnimationProjection(id)
      if (hidden && dialogue.visible && point === currentPoint()) {
        await engine.showDialogue({
          ...dialogue,
          typewriter: { ...dialogue.typewriter, enabled: false },
        })
      }
      hidden = false
      dialogue = undefined
      point = undefined
    },
  }
}
