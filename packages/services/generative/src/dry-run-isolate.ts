import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten'
import type { DryRunGuestInput, DryRunGuestResult, DryRunPackageBytes } from './dry-run-contract'
import { createHash } from 'node:crypto'
import { readQpkBufferSummary } from '@quajs/quack'
import { newQuickJSWASMModule } from 'quickjs-emscripten'
import guestSource from 'virtual:qua-dry-run'

const MEBIBYTE = 1024 * 1024
const BASE_MEMORY_LIMIT = 96 * MEBIBYTE
/** The engine keeps the raw QPK, its entries and the stored copies. */
const MEMORY_PER_PACKAGE_BYTE = 5
/** One unit of draft code: activation, a surface, or a script step. */
const UNIT_TIME_LIMIT = 5_000
/** Brief budget after a VM interrupt so the guest engine can catch the error and advance to the next unit. */
const INTERRUPT_UNWIND_LIMIT = 100
const TOTAL_TIME_LIMIT = 60_000

/** Each draft gets a fresh VM. Only the prebuilt engine, package bytes and in-memory ESM source enter the guest. */
export async function runIsolatedDryRun(input: DryRunGuestInput, source: DryRunPackageBytes): Promise<DryRunGuestResult> {
  const bytes: DryRunPackageBytes = {
    draft: await inflateManifest(source.draft),
    upstream: await Promise.all(source.upstream.map(inflateManifest)),
    previous: source.previous && await inflateManifest(source.previous),
  }
  // A shared module would keep its grown memory, and stay unusable after an out-of-memory abort.
  const module = await newQuickJSWASMModule()
  const runtime = module.newRuntime()
  const packages = [bytes.draft, ...bytes.upstream, ...(bytes.previous ? [bytes.previous] : [])]
  const packageSize = packages.reduce((sum, item) => sum + item.byteLength, 0)
  const memoryLimit = BASE_MEMORY_LIMIT + packageSize * MEMORY_PER_PACKAGE_BYTE
  runtime.setMaxStackSize(MEBIBYTE)
  runtime.setModuleLoader((name) => {
    const prefix = 'data:text/javascript;base64,'
    if (!name.startsWith(prefix))
      throw new Error(`Unavailable dry-run module: ${name.slice(0, 120)}`)
    return Buffer.from(name.slice(prefix.length), 'base64').toString('utf8')
  })
  const vm = runtime.newContext()
  // quickjs-emscripten reads a detached view when WebAssembly memory grows while jobs run, which
  // corrupts the runtime. Allocating and freeing the whole budget up front grows it once.
  vm.newArrayBuffer(new ArrayBuffer(memoryLimit)).dispose()
  runtime.setMemoryLimit(memoryLimit)

  let unit = 'Dry-run setup'
  const finalDeadline = Date.now() + TOTAL_TIME_LIMIT
  let deadline = Math.min(finalDeadline, Date.now() + UNIT_TIME_LIMIT)
  let interrupted = false
  const isOverdue = () => Date.now() >= deadline
  const shouldInterrupt = () => {
    const now = Date.now()
    if (now < deadline)
      return false
    if (!interrupted && now < finalDeadline) {
      interrupted = true
      deadline = Math.min(finalDeadline, now + INTERRUPT_UNWIND_LIMIT)
    }
    return true
  }
  const createTimeoutError = () => new Error(Date.now() >= finalDeadline
    ? `Dry-run exceeded its total time limit of ${TOTAL_TIME_LIMIT / 1000} seconds. ${unit} was running.`
    : `Dry-run stopped because ${unit} ran longer than ${UNIT_TIME_LIMIT / 1000} seconds.`)
  /** An interrupt surfaces as an ordinary guest error, so the deadline decides what it was. */
  const evaluate = <T>(operation: () => T): T => {
    try {
      return operation()
    }
    catch (error) {
      throw (isOverdue() || interrupted) ? createTimeoutError() : error
    }
  }

  try {
    setGlobal(vm, 'quaHostSha256', vm.newFunction('quaHostSha256', (buffer, offset, length) => {
      const view = vm.getArrayBuffer(buffer)
      try {
        const start = vm.getNumber(offset)
        return vm.newString(createHash('sha256').update(view.value.subarray(start, start + vm.getNumber(length))).digest('hex'))
      }
      finally { view.dispose() }
    }))
    setGlobal(vm, 'quaHostProgress', vm.newFunction('quaHostProgress', (label) => {
      unit = vm.getString(label)
      interrupted = false
      deadline = Math.min(finalDeadline, Date.now() + UNIT_TIME_LIMIT)
    }))
    runtime.setInterruptHandler(shouldInterrupt)
    evaluate(() => vm.unwrapResult(vm.evalCode(guestSource, 'qua-dry-run.js', { type: 'global' })).dispose())
    setGlobal(vm, 'quaDryRunInput', vm.newString(JSON.stringify(input)))
    setGlobal(vm, 'quaDryRunBytes', createPackageBytes(vm, bytes))
    const promise = evaluate(() => vm.unwrapResult(vm.evalCode(
      'QuaDryRun.run(JSON.parse(quaDryRunInput), quaDryRunBytes).then(JSON.stringify)',
      'verify.js',
      { type: 'global' },
    )))
    try {
      while (!isOverdue()) {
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
        const count = evaluate(() => vm.unwrapResult(runtime.executePendingJobs(128)))
        if (!count) {
          const timer = evaluate(() => vm.unwrapResult(vm.evalCode('QuaDryRun.advanceTimer()', 'timer.js', { type: 'global' })))
          const progressed = vm.getNumber(timer)
          timer.dispose()
          if (!progressed)
            throw new Error(`Dry-run stalled with an unresolved promise. ${unit} was running.`)
        }
      }
      throw createTimeoutError()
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

/** Compression covers only the manifest of a QPK, and the VM has no LZMA codec. */
async function inflateManifest(qpk: Uint8Array): Promise<Uint8Array> {
  const { errors, header, manifest } = await readQpkBufferSummary(qpk)
  if (!header.compressed)
    return qpk
  if (!manifest)
    throw new Error(`Cannot read the QPK manifest: ${errors.join('; ')}`)
  const entries = Buffer.from(qpk.subarray(0, header.manifestOffset))
  const json = Buffer.from(JSON.stringify(manifest), 'utf8')
  entries.writeUInt32LE(header.flags & ~1, 8)
  entries.writeBigUInt64LE(BigInt(json.byteLength), 24)
  return Buffer.concat([entries, json])
}

function createPackageBytes(vm: QuickJSContext, bytes: DryRunPackageBytes): QuickJSHandle {
  const createBuffer = (data: Uint8Array) => vm.newArrayBuffer(new Uint8Array(data).buffer)
  const result = vm.newObject()
  const setProp = (target: QuickJSHandle, key: string | number, value: QuickJSHandle) => {
    vm.setProp(target, key, value)
    value.dispose()
  }
  setProp(result, 'draft', createBuffer(bytes.draft))
  const upstream = vm.newArray()
  bytes.upstream.forEach((data, index) => setProp(upstream, index, createBuffer(data)))
  setProp(result, 'upstream', upstream)
  if (bytes.previous)
    setProp(result, 'previous', createBuffer(bytes.previous))
  return result
}

function setGlobal(vm: QuickJSContext, name: string, value: QuickJSHandle): void {
  vm.setProp(vm.global, name, value)
  value.dispose()
}
