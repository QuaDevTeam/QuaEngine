import type { ChoiceIntent, GameStep, QuaEngine } from '@quajs/engine'
import type { DryRunGuestInput } from './dry-run-contract'
import type { DraftDiagnostic } from './types'
import { RenderToLogicEvents } from '@quajs/engine'

/** Virtual milliseconds a step may wait on something the dry run does not provide. */
const STEP_WAIT_LIMIT = 60_000

/** Thrown where a script waits for player input the dry run cannot make up. */
class UnverifiedWaitError extends Error {}

export interface StoryProbeOptions {
  engine: QuaEngine
  input: DryRunGuestInput
  diagnostics: DraftDiagnostic[]
  /** Restarts the execution limit and names the running unit in timeout errors. */
  progress: (label: string) => void
  takeHostValueUsage: () => boolean
}

export interface StoryProbeResult {
  scriptsTested: string[]
  scenesTested: string[]
}

type EngineMethods = Record<string, (...args: any[]) => any>

/**
 * Run every step of every declared script, then enter every declared scene.
 *
 * Steps run one by one so that a step which navigates away does not hide the ones after it.
 * Navigation is checked against the known targets instead of followed: each script and scene
 * gets its own run, and targets in the base game do not exist here.
 */
export async function probeStory(options: StoryProbeOptions): Promise<StoryProbeResult> {
  const { engine, input, progress } = options
  const manifest = input.manifest
  const methods = engine as unknown as EngineMethods
  const original = {
    dialogue: engine.dialogue.bind(engine) as (steps: GameStep[]) => Promise<void>,
    gotoScene: engine.gotoScene.bind(engine),
    jumpToChoice: engine.jumpToChoice.bind(engine),
    showChoices: engine.showChoices.bind(engine),
  }
  const scriptIds = new Set((manifest.scripts || []).map(script => script.id))
  const reported = new Set<string>()
  let unit = ''
  let file: string | undefined
  let choiceIndex = 0
  let choiceCount = 0

  const report = (severity: DraftDiagnostic['severity'], code: string, message: string) => {
    const key = `${code}\0${message}`
    if (reported.has(key))
      return
    reported.add(key)
    options.diagnostics.push({ stage: 'dry-run', severity, code, file, message })
  }

  const reportFailure = (code: string, error: unknown) => {
    const message = describeError(error)
    if (error instanceof UnverifiedWaitError)
      report('warning', 'story-wait-unverified', `${unit} ${message}`)
    else if (options.takeHostValueUsage())
      report('warning', 'story-host-value-unverified', `${unit} depends on values from a host module, which the dry run cannot supply: ${message}`)
    else
      report('error', code, `${unit} failed: ${message}`)
  }

  /** Returns the error, or `undefined` when the operation finished or only waited too long. */
  const attempt = async (code: string, operation: () => Promise<unknown>) => {
    options.takeHostValueUsage()
    let timer: ReturnType<typeof setTimeout> | undefined
    const stalled = new Promise<'stalled'>((resolve) => {
      timer = setTimeout(resolve, STEP_WAIT_LIMIT, 'stalled')
    })
    try {
      if (await Promise.race([operation(), stalled]) === 'stalled')
        report('warning', 'story-wait-unverified', `${unit} waits for something the dry run does not provide, so the rest of it did not run.`)
    }
    catch (error) {
      reportFailure(code, error)
    }
    finally {
      clearTimeout(timer)
    }
  }

  const checkTarget = async (target: unknown) => {
    const resolved = await engine.resolveStoryTarget(target as Parameters<QuaEngine['resolveStoryTarget']>[0]).catch(() => undefined)
    if (!resolved || (resolved.script && !scriptIds.has(resolved.script.moduleId)))
      report('warning', 'story-target-unverified', `${unit} navigates to ${JSON.stringify(target)}, which this package does not define. The game must provide it.`)
  }

  const checkScene = async (target: { kind?: string } | undefined) => {
    // The engine rejects malformed targets before it does anything else.
    if (target?.kind !== 'scene')
      await original.gotoScene(target as Parameters<QuaEngine['gotoScene']>[0])
    await checkTarget(target)
  }

  const runSteps = async (source: unknown, scope?: unknown) => {
    const steps = typeof source === 'function' ? await source(scope) : source
    if (!Array.isArray(steps))
      throw new TypeError('QuaScript factory must return a GameStep array.')
    const owner = unit
    for (const [index, step] of (steps as GameStep[]).entries()) {
      unit = `${owner} step ${index + 1} ("${step?.uuid}")`
      // A step that offers choices runs once per choice.
      for (let choice = 0, count = 1; choice < count; choice++) {
        progress(unit)
        choiceIndex = choice
        choiceCount = 0
        await attempt('script-failed', () => original.dialogue([step]))
        count = Math.max(count, choiceCount)
      }
    }
    unit = owner
  }

  const overrides: EngineMethods = {
    dialogue: runSteps,
    async waitFor(event: string, matcher?: (payload: unknown) => boolean) {
      if (event === RenderToLogicEvents.USER_CHOICE_SELECT) {
        const choices = engine.getViewState().choices.filter(choice => choice.enabled !== false)
        const payloads = choices.map(choice => ({ choiceId: choice.id })).filter(payload => !matcher || matcher(payload))
        if (payloads.length > 0) {
          choiceCount = Math.max(choiceCount, payloads.length)
          return payloads[Math.min(choiceIndex, payloads.length - 1)]
        }
      }
      else if (event === RenderToLogicEvents.USER_ADVANCE || event === RenderToLogicEvents.USER_CLICK) {
        if (!matcher || matcher({}))
          return {}
      }
      throw new UnverifiedWaitError(`waits for "${event}", which the dry run cannot supply, so the rest of it did not run.`)
    },
    async showChoices(choices: ChoiceIntent[]) {
      // The story graph records a node for every target it is shown, so look them up first.
      for (const choice of choices) {
        const target = getChoiceTarget(choice)
        if (target)
          await checkTarget(target)
      }
      await original.showChoices(choices)
    },
    async jumpToChoice(choiceId: string, jump?: { clearChoices?: boolean }) {
      const choice = engine.getViewState().choices.find(item => item.id === choiceId)
      // The engine rejects unknown, disabled and target-less choices.
      if (!choice || choice.enabled === false || !getChoiceTarget(choice))
        return await original.jumpToChoice(choiceId)
      if (jump?.clearChoices !== false)
        await engine.clearChoices()
    },
    gotoScene: checkScene,
    pushScene: checkScene,
    resetTo: checkScene,
    popScene: async () => {},
    jumpTo: async () => {},
    rewind: async () => {},
    rollback: async () => {},
    rollForward: async () => {},
    loadFromSlot: async () => {},
    quickLoad: async () => {},
  }

  const scriptsTested: string[] = []
  const scenesTested: string[] = []
  const rollback = engine.getRollbackConfig()
  engine.setRollbackConfig({ enabled: false })
  Object.assign(methods, overrides)
  try {
    for (const script of manifest.scripts || []) {
      // Variants from a locale pack belong to that package's own verification, and bytecode is
      // the same script compiled for Native.
      const variants = Object.entries(script.variants || {})
        .filter(([, variant]) => !variant.assetName.endsWith('.hbc') && (!variant.runtimePackageId || variant.runtimePackageId === manifest.id))
      const runs: { assetName: string, locale?: string }[] = [
        { assetName: script.assetName },
        ...variants.map(([locale, variant]) => ({ assetName: variant.assetName, locale })),
      ]
      for (const { assetName, locale } of runs) {
        unit = `Script "${script.id}"${locale ? ` (${locale})` : ''}`
        file = assetName
        progress(unit)
        await attempt('script-load-failed', () => engine.runScriptModule(script.id, input.storyInputs?.scripts?.[script.id], { locale }))
      }
      scriptsTested.push(script.id)
    }
    for (const scene of manifest.scenes || []) {
      unit = `Scene "${scene.id}"`
      file = scene.assetName
      progress(unit)
      const state = input.storyInputs?.scenes?.[scene.id]
      await attempt('scene-failed', () => original.gotoScene({
        kind: 'scene',
        sceneId: scene.id,
        ...(state ? { state: state as never } : {}),
      }))
      scenesTested.push(scene.id)
    }
  }
  finally {
    for (const name of Object.keys(overrides))
      delete methods[name]
    engine.setRollbackConfig({ enabled: rollback.enabled })
  }
  return { scriptsTested, scenesTested }
}

function getChoiceTarget(choice: object): unknown {
  const { target, metadata } = choice as { target?: unknown, metadata?: { jumpTarget?: unknown } }
  return target || metadata?.jumpTarget
}

export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  // The VM reports its execution limit this way.
  if (message === 'interrupted')
    return 'it ran longer than the execution limit.'
  // Module URLs embed whole sources, which would bury the message.
  return message.replace(/'?data:text\/javascript;base64,[\w+/=]*'?/g, 'the imported module')
}
