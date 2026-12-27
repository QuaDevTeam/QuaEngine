import type { QuaEngine } from '../core/engine'
import type { ChoiceIntent, DialogueIntent, Scene, SceneEnterContext } from '../core/types'
import type { SceneTransitionIntent, SceneTransitionType } from '../events/events'
import { getPackageLogger } from '@quajs/logger'
import { emitLogicToRender, LogicToRenderEvents, RenderToLogicEvents, waitForPipelineEvent } from '../events/events'

const logger = getPackageLogger('engine:scene-manager')

const DEFAULT_SCENE_READY_TIMEOUT = 5000

export type SceneTransition = SceneTransitionType
export interface SceneTransitionOptions extends SceneTransitionIntent {}

export class SceneManager {
  private currentScene?: Scene

  private revision = 0
  private releasing: Promise<void> = Promise.resolve()
  private transitionAbortController?: AbortController

  private releaseCurrent(): Promise<void> {
    this.transitionAbortController?.abort()
    this.transitionAbortController = undefined
    const scene = this.currentScene
    this.currentScene = undefined
    if (!scene)
      return this.releasing
    const task = Promise.resolve().then(() => scene.destroy?.())
    this.releasing = task.catch(() => {})
    return task
  }

  constructor(private engine: QuaEngine) {}

  async loadScene(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext, onEnter?: () => void, onReady?: () => Promise<void>): Promise<void> {
    const previousScene = this.currentScene
    logger.info(`Loading scene: ${scene.name}`)

    const revision = ++this.revision
    await this.releaseCurrent()
    if (revision !== this.revision) {
      await scene.destroy?.()
      return
    }

    const abortController = new AbortController()
    this.transitionAbortController = abortController
    this.currentScene = scene
    this.engine.getStore().commit('setCurrentScene', scene.name)
    onEnter?.()
    await scene.init(enterContext)
    if (revision !== this.revision || this.currentScene !== scene)
      return
    const sceneReady = transition?.waitForRenderer
      ? waitForPipelineEvent(
          this.engine.getPipeline(),
          RenderToLogicEvents.SCENE_READY,
          payload => payload.sceneId === undefined || payload.sceneId === scene.name,
          {
            timeout: transition.rendererReadyTimeout ?? DEFAULT_SCENE_READY_TIMEOUT,
            signal: abortController.signal,
          },
        )
      : undefined
    // Prevent unhandled rejection if emitLogicToRender awaits while releaseCurrent aborts sceneReady.
    sceneReady?.catch(() => {})
    await emitLogicToRender(this.engine.getPipeline(), LogicToRenderEvents.SCENE_CHANGE, {
      fromScene: previousScene?.name,
      toScene: scene.name,
      transition,
    })
    try {
      await sceneReady
    }
    catch (error) {
      if (abortController.signal.aborted || revision !== this.revision || this.currentScene !== scene) {
        return
      }
      throw error
    }
    finally {
      if (this.transitionAbortController === abortController) {
        this.transitionAbortController = undefined
      }
    }
    if (revision === this.revision && this.currentScene === scene)
      await onReady?.()
    if (revision === this.revision && this.currentScene === scene)
      await scene.run(enterContext)
  }

  /** Reconnect a saved route to its host listeners without blocking slot load on player input. */
  async restoreScene(scene: Scene, context: SceneEnterContext, onError: (error: unknown) => void): Promise<void> {
    const revision = ++this.revision
    await this.releaseCurrent()
    if (revision !== this.revision) {
      await scene.destroy?.()
      return
    }
    this.currentScene = scene
    await scene.init(context)
    if (revision === this.revision && this.currentScene === scene)
      void Promise.resolve().then(() => scene.run(context)).catch(onError)
  }

  async initializeScene(sceneId: string, config: Record<string, unknown> = {}): Promise<void> {
    await emitLogicToRender(this.engine.getPipeline(), LogicToRenderEvents.SCENE_INIT, {
      sceneId,
      config,
    })
  }

  async destroyCurrentScene(): Promise<void> {
    const revision = ++this.revision
    const sceneName = this.currentScene?.name
    await this.releaseCurrent()
    if (revision !== this.revision || !sceneName)
      return
    this.engine.getStore().commit('setCurrentScene', null)
    await emitLogicToRender(this.engine.getPipeline(), LogicToRenderEvents.SCENE_DESTROY, {
      sceneId: sceneName,
    })
  }

  async showDialogue(
    characterName: string | undefined,
    text: DialogueIntent['text'],
    choices?: ChoiceIntent[],
  ): Promise<void> {
    const payload: DialogueIntent = {
      characterName,
      text,
    }
    await this.engine.showDialogue(payload)
    if (choices) {
      await this.engine.showChoices(choices)
    }
  }

  async hideDialogue(): Promise<void> {
    await this.engine.hideDialogue()
  }

  async updateDialogue(
    text: DialogueIntent['text'],
    characterName?: string,
    choices?: ChoiceIntent[],
  ): Promise<void> {
    await this.showDialogue(characterName, text, choices)
  }

  async showUI(elementId: string, config: Record<string, unknown> = {}): Promise<void> {
    await this.engine.showUI(elementId, config)
  }

  async hideUI(elementId: string): Promise<void> {
    await this.engine.hideUI(elementId)
  }

  async updateUI(elementId: string, config: Record<string, unknown>): Promise<void> {
    await this.engine.updateUI(elementId, config)
  }

  async applyEffect(
    effectType: 'fade_in' | 'fade_out' | 'shake' | 'flash',
    options: {
      duration?: number
      intensity?: number
      target?: string
    } = {},
  ): Promise<void> {
    await this.engine.applyEffect({
      id: `${effectType}:${Date.now()}`,
      type: effectType,
      ...options,
    })
  }

  getCurrentScene(): Scene | undefined {
    return this.currentScene
  }

  getSceneHistory(): string[] {
    return [...(this.engine.getStore().state.engine.runtime.sceneHistory || [])]
  }

  clearHistory(): void {
    this.engine.getStore().commit('clearSceneHistory')
  }

  async destroy(): Promise<void> {
    this.revision++
    await this.releaseCurrent()
  }
}
