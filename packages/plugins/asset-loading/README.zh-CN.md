# @quajs/plugin-asset-loading

[English](./README.md) · **简体中文**

提供引擎托管的资源加载场景、失败重试流程、GPU 贴图预热与独立 Native 桌面窗口冷启动显示控制。完整的启动编排、片头视频与场景栈导航用法见[资源加载场景指南](../../../docs/content/docs/plugins/asset-loading.md)。

## 子路径导出与渲染器入口

| 子路径                                  | 用途                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@quajs/plugin-asset-loading`           | `AssetLoadingPlugin`（别名 `Plugin`）、`defineBootstrap` 及契约重导出                       |
| `@quajs/plugin-asset-loading/contracts` | `AssetLoadingProjection`、`NativeStartupOptions` 与管线事件常量                             |
| `@quajs/plugin-asset-loading/surface`   | 供 Web QUI、Native 与场景宿主共用的 `createAssetLoadingUiSurfaceFeature(options?)` 界面工厂 |

渲染器接线：Web DOM 与框架适配层使用 `@quajs/renderer-{web,vue,react,svelte}/plugins/asset-loading`；Web QUI、Native wgpu 与场景宿主（`@quajs/renderer-{cocos,godot,unity}/qui`）共用 `@quajs/plugin-asset-loading/surface` 导出的 `createAssetLoadingUiSurfaceFeature()`。

## 核心 API

```ts
import { QuaEngine } from '@quajs/engine'
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const engine = new QuaEngine()
const loading = new AssetLoadingPlugin({
  nativeStartup: {
    revealAfterMs: 400,
    minVisibleMs: 450,
    handoffGraceMs: 450,
  },
})

engine.use(loading)
await engine.init()

await loading.run('正在准备第二章', async (report) => {
  report({ phase: 'downloading', progress: 0.4 })
  await mountChapterBundle(report)
})

await loading.prepareRenderer('正在预热章节贴图', [
  { assetType: 'images', assetName: 'bg/station-dawn.webp' },
  { assetType: 'characters', assetName: 'alice/base.png' },
], async ({ presented }) => {
  if (presented) {
    // 仅当加载页实际显示到屏幕上时执行可选的衔接过渡。
  }
})
```

- `loading.run<T>(title, task, beforeReveal?)`：在 `task(report)` 运行期间发布 `view.plugins['asset-loading']`（`AssetLoadingProjection`）。`visible` 为 `true` 时，管线中间件会拦截 `user/*`、`choice/select` 与 `ui/intent`（仅放行 `action === 'asset-loading-retry'`）。任务抛错后进入 `state: 'error'` 并等待 `asset-loading/retry` 重新执行幂等任务。可选的 `beforeReveal(result)` 位于重试边界之外，可返回一个在加载层隐藏后立即执行的 `() => void` 释放回调。
- `loading.prepareRenderer(title, images, onPrepared?)`：通过 `asset-loading/renderer-progress` 单次最多将 12 张不重复的本地 QPK 图片（`assetType: 'images' | 'characters'`）预热进 GPU 显存，完成后向 `onPrepared` 传入 `{ presented: boolean }`。请在渲染桥连接后调用，不要在 Native 宿主的同步启动入口内直接 `await`。
- `defineBootstrap({ entry, title?, loadingSurface?, prepare? })`：返回 `{ surface, start(engine) }`，在进入解析出的首个业务场景前通过 `asset-loading` 系统覆盖层执行启动准备。

## Native 冷启动与取消边界

- `nativeStartup`：控制独立 Native 桌面窗口的首次冷启动显示时机。可传 `'skip'` 静默等待内容或错误画面就绪，或传入 `NativeStartupOptions`（`revealAfterMs`、`minVisibleMs`、`handoffGraceMs`，以及同步返回 `'show' | 'skip' | { waitMs }` 的 `strategy(context)`）。
- `onBeforeJump()`、`onBeforeRollback()`、`onBeforeLoad()` 与 `destroy()` 都会自动取消进行中的加载等待与渲染器预热监听，防止迟到的异步结果把陈旧状态写回新场景或恢复后的存档状态。
