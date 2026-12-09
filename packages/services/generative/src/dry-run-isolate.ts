import type { DryRunGuestInput, DryRunGuestResult } from './dry-run-contract'
import { getQuickJS } from 'quickjs-emscripten'
import guestSource from 'virtual:qua-dry-run'

/** Each draft gets a fresh VM. Only the prebuilt engine and in-memory ESM source enter the guest. */
export async function runIsolatedDryRun(input: DryRunGuestInput): Promise<DryRunGuestResult> {
  const module = await getQuickJS()
  const runtime = module.newRuntime()
  runtime.setMemoryLimit(96 * 1024 * 1024)
  runtime.setMaxStackSize(1024 * 1024)
  const deadline = Date.now() + 5000
  runtime.setInterruptHandler(() => Date.now() >= deadline)
  runtime.setModuleLoader((name) => {
    const prefix = 'data:text/javascript;base64,'
    if (!name.startsWith(prefix))
      throw new Error(`Unavailable dry-run module: ${name.slice(0, 120)}`)
    return Buffer.from(name.slice(prefix.length), 'base64').toString('utf8')
  })
  const vm = runtime.newContext()
  try {
    vm.unwrapResult(vm.evalCode(guestSource, 'qua-dry-run.js', { type: 'global' })).dispose()
    const args = vm.newString(JSON.stringify(input))
    vm.setProp(vm.global, 'quaDryRunInput', args)
    args.dispose()
    const promise = vm.unwrapResult(vm.evalCode(
      'QuaDryRun.run(JSON.parse(quaDryRunInput)).then(JSON.stringify)',
      'verify.js',
      { type: 'global' },
    ))
    try {
      while (Date.now() < deadline) {
        const state = vm.getPromiseState(promise)
        if (state.type === 'fulfilled') {
          try {
            return JSON.parse(vm.getString(state.value)) as DryRunGuestResult
          }
          finally { state.value.dispose() }
        }
        if (state.type === 'rejected') {
          try {
            throw new Error(vm.dump(state.error)?.message || 'Dry-run rejected.')
          }
          finally { state.error.dispose() }
        }
        const count = vm.unwrapResult(runtime.executePendingJobs(128))
        if (!count) {
          const timer = vm.unwrapResult(vm.evalCode('QuaDryRun.advanceTimer()', 'timer.js', { type: 'global' }))
          const progressed = vm.getNumber(timer)
          timer.dispose()
          if (!progressed)
            throw new Error('Dry-run stalled with an unresolved promise.')
        }
      }
      throw new Error('Dry-run exceeded its execution time limit.')
    }
    finally {
      promise.dispose()
    }
  }
  finally {
    vm.dispose()
    runtime.dispose()
  }
}
