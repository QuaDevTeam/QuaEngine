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

加载任务失败后，插件会保留错误状态并等待用户触发重试。由于重试会再次执行同一个任务函数，下载和挂载逻辑最好做成幂等的，能安全处理同一个包的重复请求。一个插件实例同一时间只能运行一个加载场景；如果实例被销毁，当前等待会被取消，旧任务即便晚一步完成也不会把过时结果写回新场景。

## Web 版本化资源

入口 HTML、资源索引和 QPK 文件的版本应当保持一致。部署更新时先上传新的资源包，再切换入口指向新的索引，避免旧页面读取到不匹配的资源。详细流程与接口见[Web 资源加载流程](/docs/design/web-asset-loading)。

## 平台接线

请为当前使用的渲染目标挂载对应的加载画面。渲染器不能因为进度条走到了 100% 就擅自切进下一幕；任务何时真正完成、何时切换场景，必须由引擎宿主来决定。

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
