import type { QuaEngineInterface } from '@quajs/engine'
import type { SettingsUiControlHint } from '@quajs/plugin-settings'
import { getSettingsBridge, getSettingsPlayerValues, registerSettingsScope } from '@quajs/plugin-settings'

export const SELECT_OUTPUT = 'audio/select-output'
export const OUTPUTS_CHANGED = 'audio/outputs'
const SCOPE = 'native-audio'
const SYSTEM = 'system'

interface Outputs {
  preferred: string
  defaultId?: string
  activeId?: string
  devices: { id: string, label: string }[]
}

function preference(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : SYSTEM
}

// Keep the saved preference when unplugged. The host reports the actual
// fallback independently, so a returning device can be selected automatically.
export function outputOptions({ devices, defaultId, activeId, preferred }: Outputs) {
  const label = devices.find(d => d.id === defaultId)?.label
  const system = !activeId ? '暂无可用设备' : label ? `系统默认 · ${label}` : '系统默认'
  const options = [{ value: SYSTEM, label: system }]
  for (const device of devices) {
    if (preference(device.id) === SYSTEM)
      continue
    const fallback = device.id === preferred && preferred !== activeId
    options.push({ value: device.id, label: fallback ? `不可用 · ${system}` : device.label })
  }
  if (preferred !== SYSTEM && !options.some(o => o.value === preferred))
    options.push({ value: preferred, label: `已断开 · ${system}` })
  return options
}

export function installAudioOutputs(engine: QuaEngineInterface) {
  const pipeline = engine.getPipeline()
  const control: SettingsUiControlHint = { control: 'select', label: '输出设备', hidden: true }
  let requested: string | undefined
  const select = async (value: unknown) => {
    const key = preference(value)
    if (requested === key)
      return
    requested = key
    await pipeline.emit(SELECT_OUTPUT, key)
  }
  const unregister = registerSettingsScope(engine, {
    scope: SCOPE,
    player: {
      defaults: { outputDevice: SYSTEM },
      schema: { type: 'object', properties: { outputDevice: { type: 'string', maxLength: 64 } }, additionalProperties: false },
      expose: true,
      ui: { controls: { outputDevice: control } },
    },
    apply: ({ player }) => select(player.outputDevice),
  })
  const update = async ({ event }: { event: { payload: unknown } }) => {
    const outputs = event.payload as Outputs
    if (!outputs || outputs.preferred !== requested || !Array.isArray(outputs.devices))
      return
    control.hidden = false
    control.options = outputOptions(outputs)
    await getSettingsBridge(engine)?.rebuildProjection({ apply: false, persist: false })
  }
  pipeline.on(OUTPUTS_CHANGED, update)
  return {
    connect() {
      requested = undefined
      void select(getSettingsPlayerValues(engine, SCOPE)?.outputDevice)
    },
    dispose() {
      pipeline.off(OUTPUTS_CHANGED, update)
      unregister()
    },
  }
}
