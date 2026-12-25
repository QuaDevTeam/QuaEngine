import type { MainServices } from './services.js'

export function registerAudioIpc(context: Pick<MainServices, 'handle' | 'audioEffects' | 'currentProject' | 'ensureRuntime' | 'runtime' | 'documentDirty' | 'pluginOperation' | 'projectOpening' | 'closing' | 'closePending' | 'fileOperationBusy' | 'build'>): void {
  const current = (root: string) => {
    if (!context.currentProject || root !== context.currentProject.root || context.projectOpening || context.closing)
      throw new Error('项目已切换，请重试。')
  }
  const environment = async (root: string) => {
    current(root)
    await context.ensureRuntime()
    current(root)
    return context.runtime.environment()
  }
  context.handle('editor:audio-effects', async (root: string) =>
    context.audioEffects.list(root, await environment(root)))
  context.handle('editor:audio-effect-preview', async (root: string, path: string, effect: string) =>
    context.audioEffects.preview(root, path, effect, await environment(root)))
  context.handle('editor:audio-effects-process', async (root: string) => {
    const env = await environment(root)
    if (context.documentDirty || context.pluginOperation || context.closePending || context.fileOperationBusy || context.build.busy)
      throw new Error('请先保存所有文档，并等待当前项目操作结束。')
    context.pluginOperation = true
    try {
      return await context.audioEffects.process(root, env)
    }
    finally { context.pluginOperation = false }
  })
}
