---
title: "资源加载场景"
description: "在进入章节之前显示加载进度，让失败和重试都有明确的状态。"
order: 20
---

## 安装与职责

`@quajs/plugin-asset-loading` 导出的 `AssetLoadingPlugin` 由引擎持有加载状态并向外发布投影。UI 只负责显示标题、阶段、进度和错误，再通过插件定义的重试事件回传玩家意图。

```ts
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const loading = new AssetLoadingPlugin()
engine.use(loading)
// 在 engine.init() 完成后执行；downloadChapter 是项目自己的资源任务。
await loading.run('正在准备下一章', async (report) => {
  report({ phase: 'preparing', progress: null })
  return await downloadChapter(report)
})
// 只有 run 完成后，宿主才进入目标章节。
```

`engine` 与 `downloadChapter` 是集成示意中的项目对象。具体的字节下载、签名校验、包挂载和资源预取仍由 QuaAssets 与 RuntimeContentManager 完成。

## 失败与重试

加载任务失败后，插件会保留错误状态并等待用户触发重试。由于重试会再次执行同一个任务函数，下载和挂载逻辑最好做成幂等的，能安全处理同一个包的重复请求。一个插件实例同一时间只能运行一个加载场景；触发 `onBeforeJump()`、`onBeforeRollback()`、`onBeforeLoad()` 或 `destroy()` 时，进行中的加载等待和渲染器预热都会被取消，旧任务即便晚一步完成也不会把过时结果写回新场景。

## Web 版本化资源

入口 HTML、资源索引和 QPK 文件的版本应当保持一致。部署更新时先上传新的资源包，再切换入口指向新的索引，避免旧页面读取到不匹配的资源。详细流程与接口见[Web 资源加载流程](/docs/design/web-asset-loading)。

## 平台接线

请为当前使用的渲染目标挂载对应的加载画面。渲染器不能因为进度条走到了 100% 就擅自切进下一幕；任务何时真正完成、何时切换场景，必须由引擎宿主来决定。

当目标场景需要先将本地已挂载的 QPK 贴图上传到 GPU 显存时，可调用 `loading.prepareRenderer(title, images, onPrepared?)`。单次调用最多接收 12 张不重复的本地图片（`{ assetType: 'images' | 'characters', assetName, provenance? }`），通过 pipeline 监听宿主的 `asset-loading/renderer-progress` 回执更新进度，并在 GPU 预热及最短停留窗口完成后向可选回调 `onPrepared` 传入 `{ presented: boolean }`：

```ts
await loading.prepareRenderer('正在预热场景贴图', [
  { assetType: 'images', assetName: 'bg/station-night.webp' },
  { assetType: 'characters', assetName: 'alice/base.png' },
], async ({ presented }) => {
  if (presented) {
    // 仅当加载画面实际呈现在屏幕上时播放收尾过渡。
  }
})
```

## 可选的启动编排

项目可以直接进入已有入口。需要编排启动场景时，在业务入口注册场景并调用一次 `defineBootstrap().start(engine)`。同一引擎重复调用同一个 bootstrap 会共用启动任务。加载界面始终使用 `asset-loading` 这个系统层，准备完成后由项目选择第一个场景。主菜单和工作室片头都按普通场景注册。

```ts
import { scene } from '@quajs/engine'
import { AssetLoadingPlugin, defineBootstrap } from '@quajs/plugin-asset-loading'

const startup = defineBootstrap({
  title: '正在加载',
  prepare: async (report) => {
    await assets.loadBundle('main.qpk', { expected: mainIdentity, onState: report })
  },
  entry: () => scene(showOpening ? 'studio-pv' : 'main-menu'),
})

engine.use(new AssetLoadingPlugin())
await engine.init()
// 在此处注册 studio-pv、main-menu，连接当前 target 的渲染器。
// 将 startup.surface 加入该渲染器的 feature surfaces。
await startup.start(engine)
```

省略 `prepare` 时会直接进入 `entry`。提供 `prepare` 时，插件先发布加载状态，准备成功后求值 `entry`。目标场景的 `init` 可以在加载界面覆盖下构建菜单，`run` 在加载界面关闭后再执行。可能等待玩家输入的场景应在渲染器已连接后启动。Native 同步宿主入口应先返回，把需要渲染帧才能完成的工作放到帧循环中。

默认界面显示阶段、进度、错误和重试。通过 `loadingSurface(state, context)` 返回 QUI 根节点即可替换外观。按 `state.visible`、`phase`、`progress`、`loaded` 和 `total` 投影，未知总量时可显示已加载字节或不定进度。自定义重试按钮发送 `ui/intent`，其 `action` 为 `asset-loading-retry`。首帧需要的字体和图片应位于启动时可用的资源中。

## Native 桌面冷启动

独立窗口会在后台准备资源。首个完整加载帧就绪后，宿主开始计时。内容先就绪就直接显示，出错时立即显示重试界面。要调整显示时机，在注册插件时传入 `nativeStartup`。

| 选项 | 默认值 | 计时起点 |
| --- | --- | --- |
| `revealAfterMs` | 400 ms | 首个可呈现的加载帧，到期后才考虑显示加载页 |
| `minVisibleMs` | 450 ms | 加载页首次实际呈现，达到最短停留时间后才允许交接 |
| `handoffGraceMs` | 450 ms | GPU 完成准备时，给游戏发布目标画面留出的时间 |

三个字段均接受非负整数毫秒，按需覆盖即可。`revealAfterMs` 与 `handoffGraceMs` 在加载页上屏前可同时生效：若 GPU 预热在 `revealAfterMs` 到期前结束，`handoffGraceMs` 会留出缓冲窗口供游戏直接发布目标画面，避免加载页一闪而过。将 `revealAfterMs` 和 `handoffGraceMs` 都设为 `0` 可尽早显示完整加载帧。使用 `nativeStartup: 'skip'` 则一直等到内容或错误画面就绪。

需要根据实际进度决策时，可提供同步的 `strategy` 函数。下例在 300 毫秒后检查进度，若接近完成就再等 120 毫秒，到 900 毫秒时允许显示。

```ts
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const loading = new AssetLoadingPlugin({
  nativeStartup: {
    revealAfterMs: 300,
    minVisibleMs: 500,
    handoffGraceMs: 200,
    strategy({ elapsedMs, progress, finishing }) {
      if (finishing)
        return 'skip'
      if (elapsedMs < 900 && progress !== null && progress >= 0.8)
        return { waitMs: Math.min(120, 900 - elapsedMs) }
      return 'show'
    },
  },
})
engine.use(loading)
```

宿主仅在加载页可以显示时发起判断。回调可读取 `title`、`attempt`、`phase`、`progress`（0 到 1 或 `null`）、`elapsedMs` 和 `finishing`。经过时间由宿主从首个完整加载帧开始计算。返回 `'show'` 显示，`'skip'` 跳过，或返回正整数 `waitMs` 指定下次检查间隔。无效返回值或异常会回退到常规显示时序。等待期间脚本、资源准备和 GPU 上传继续执行。

`prepareRenderer` 的回调只在实际显示过加载页时收到 `presented: true`。据此决定是否播放淡出。此策略只控制独立桌面窗口首次显示，后续章节、Web、编辑器预览和移动端保持各自的显示流程。

## 片头、菜单与剧情场景

片头场景设置一个独立的 `playbackId`，然后调用背景插件的 `setVideoBackground(assetName, { playbackId, loop: false, muted: true })`。通过 pipeline 订阅 `video/result`，匹配本次播放的 `id` 后，由业务代码处理 `ended` 或 `error`。将跳过按钮和自然结束接到同一个只执行一次的跳转，并在离开场景时移除监听器。菜单可设置 `loop: true` 的视频背景，在其上显示带透明区域的 QUI 菜单。示例项目用 `VITE_QUA_OPENING=1` 打开这条路径。

QuaScript 用独立步骤编排导航。下面两段分别属于剧情和手机场景。

```qs
@PushScene(scene('phone'), { presentation: 'overlay' })
电话挂断了。
@GotoScene(scene('main-menu'))
```

```qs
@PopScene()
```

`gotoScene` 替换栈顶，`pushScene` 保存返回位置，`popScene` 回到调用步骤之后。逻辑层还提供 `resetTo(scene(...))` 清空栈并切换根场景。可返回的场景需注册工厂，跨实例需要保留的业务数据可通过 `captureState()` 提供，并在 `init(context)` 中读取 `context.initialState`。场景栈随存档保存，资源包依赖也随返回位置保留。

Native 发布配置可使用 `targets.native.build.startupAssets` 指定首帧需要的 QPK 成员完整路径。打包器自动加入业务入口脚本，生成独立启动包。其余内容包在首次读取时校验签发清单所固定的 SHA-256，再供该进程复用。Cocos、Godot、Unity 业务入口可导出 `deferStartupAssets = true`，在渲染器启动后的 `onRendererReady` 中调用宿主传入的 `prepareStartupAssets(report)`，让实际包加载发生在可见界面之后。
