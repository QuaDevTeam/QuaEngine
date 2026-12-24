import type { NativeJsPipelineBridge, NativeJsRendererIntentBridge } from '@quajs/engine-native'
import type { DemoNativeSession } from './session'
import {
  resolveNativeJsPipelineBridge,
  resolveNativeJsRendererIntentBridge,
} from '@quajs/engine-native'
import { createDemoNativeSession } from './session'

let session: DemoNativeSession | undefined
let disposePipelineBridge: (() => void) | undefined
let disposeRendererBridge: (() => void) | undefined

export function getInteractionDiagnostics() {
  return session?.getInteractionDiagnostics() ?? {
    intentCount: 0,
    lastIntentType: null,
    lastAction: null,
    phases: [],
    error: null,
  }
}

export async function bootstrap() {
  await destroy()
  session = await createDemoNativeSession()
  const bridge = requireRendererBridge()
  disposeRendererBridge = bridge.subscribe(intent => session?.dispatchIntent(intent))
  disposePipelineBridge = session.connectPipelineBridge(requirePipelineBridge())
  return true
}

export async function destroy(): Promise<void> {
  disposePipelineBridge?.()
  disposePipelineBridge = undefined
  disposeRendererBridge?.()
  disposeRendererBridge = undefined
  const activeSession = session
  session = undefined
  await activeSession?.destroy()
}

function requirePipelineBridge(): NativeJsPipelineBridge {
  const bridge = resolveNativeJsPipelineBridge()
  if (!bridge) {
    throw new Error('Native pipeline bridge is unavailable.')
  }
  return bridge
}

function requireRendererBridge(): NativeJsRendererIntentBridge {
  const bridge = resolveNativeJsRendererIntentBridge()
  if (!bridge) {
    throw new Error('Native renderer intent bridge is unavailable.')
  }
  return bridge
}
