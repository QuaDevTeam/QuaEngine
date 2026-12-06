# @quajs/plugin-backlog

QuaEngine 的回看（Backlog）插件。负责记录对话与选项条目、输出精简的回看 UI 投影模型、支持语音重播引用，并可选支持回溯到引擎检查点。

默认设计为仅查看模式：除非开发者通过默认策略或局部回看策略显式开启，否则回看条目默认不可回溯。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { BacklogPlugin } from '@quajs/plugin-backlog'

const engine = new QuaEngine()
const backlog = new BacklogPlugin({
  retention: { scope: 'global', maxEntries: 120 },
  defaultPolicy: {
    include: true,
    rewindable: false,
    voiceReplay: true,
  },
})

engine.use(backlog)
await engine.init()
```

渲染器入口：

- `@quajs/renderer-web/plugins/backlog`
- `@quajs/renderer-vue/plugins/backlog`

## 状态模型

- 插件从引擎管线事件中记录对话和选项事件。
- 所有条目都保存在引擎持有的插件投影中。
- 可回溯条目会记录检查点 ID，仅查看条目则不会。
- 支持语音重播的条目会保存音频引用以及所需的运行时资源包。
- 卸载运行时资源包时，会自动移除依赖该资源包的回看条目。

## 策略

```ts
await backlog.setPolicy({
  include: true,
  rewindable: true,
  voiceReplay: true,
  tags: ['route-a'],
})
```

策略会作用于下一条可进入回看的记录。对于剧透桥段、不稳定检查点或不允许回退的演示流程，请保持 `rewindable: false`。

## 可见性

```ts
await backlog.setVisible(true, {
  source: 'menu',
  scene: {
    id: 'backlog',
    presentation: 'overlay',
    overlay: { skinId: 'demo-menu', hideHud: true },
  },
})

const projection = backlog.getProjection()
```

渲染器 UI 通过 `BacklogRenderToLogicEvents` 发送打开、关闭、跳转以及语音重播请求。

## QuaScript 装饰器

该包通过 `@quajs/plugin-backlog/script-compiler` 导出装饰器元数据和编译器 lowering 实现。

```qs
@Backlog({ rewindable: true, voiceReplay: true })
Heroine: Remember this line.

@NoBacklog()
Narrator: This system message will not appear in the backlog.
```

## 设置

安装 `@quajs/plugin-settings` 后，回看插件会注册开发者设置项，用于配置保留策略以及默认的收录/回溯/语音重播策略。

## 渲染器边界

渲染器不决定某条记录是否允许回溯。它仅从投影中读取 `entry.rewindable`，并且只对可选条目发出跳转请求。
