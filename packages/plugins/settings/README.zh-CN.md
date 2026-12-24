# @quajs/plugin-settings

面向 QuaEngine 插件的分作用域设置桥接层。它负责汇总开发者与玩家设置作用域、校验玩家修改补丁、持久化档案级偏好设置、通过功能钩子应用设置，并投影可供渲染器安全消费的设置 UI 数据。

该插件是共享的配置桥接层。各功能插件应当注册设置作用域，而不是各自引入特定功能的渲染器状态。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { SettingsPlugin } from '@quajs/plugin-settings'

const engine = new QuaEngine()
const settings = new SettingsPlugin({
  profileId: 'default',
  builtin: true,
})

engine.use(settings)
await engine.init()
```

渲染器入口：

- `@quajs/renderer-web/plugins/settings`
- `@quajs/renderer-vue/plugins/settings`

## 开发者设置与玩家设置

- 开发者设置用于初始化功能行为和运行时策略。
- 玩家设置是档案级偏好配置，可投影到渲染器 UI。
- 玩家设置不会随剧情存档/读档恢复。
- 功能插件的设置应用钩子（apply hook）只能更新引擎持有的投影或插件自身状态。

## 注册作用域

```ts
const unregister = settings.registerScope({
  scope: '@example/plugin-camera',
  version: 1,
  title: 'Camera',
  developer: {
    defaults: {
      defaultShakeEnabled: true,
    },
  },
  player: {
    defaults: {
      shakeEnabled: true,
      motionScale: 1,
    },
    schema: {
      type: 'object',
      properties: {
        shakeEnabled: { type: 'boolean', title: 'Camera shake' },
        motionScale: { type: 'number', minimum: 0, maximum: 1 },
      },
      additionalProperties: false,
    },
    expose: true,
    ui: {
      label: 'Camera',
      controls: {
        shakeEnabled: { control: 'switch' },
        motionScale: { control: 'slider', step: 0.1 },
      },
    },
  },
  apply: async ({ values, engine }) => {
    await engine.setPluginProjection('camera', { shakeEnabled: values.shakeEnabled })
  },
})
```

## 读取与更新设置值

```ts
const developer = settings.getDeveloperValues('@example/plugin-camera')
const player = settings.getPlayerValues('@example/plugin-camera')
const projection = settings.getProjection()

await settings.updatePlayerSettings('@example/plugin-camera', {
  motionScale: 0.6,
})

await settings.resetPlayerSettings('@example/plugin-camera')
```

## Schema 与 UI 提示

设置 Schema 采用类 JSON Schema 的对象结构。在交由渲染器消费之前，投影会根据 `player.expose` 和 UI 提示对字段进行过滤。

UI 提示用于声明控件偏好和布局元数据。渲染器实现可以提供默认控件与插槽，便于游戏开发者按需替换单个字段、整个作用域或整张表单的渲染方式。

## 存储

`SettingsPlugin` 可接收存储适配器；未提供时默认使用内存存储。如果 Web 项目需要设置项在刷新页面后依然保留，应传入持久化存储适配器。

如果已保存的设置无法读取，插件会报告错误并重试，在设置成功加载或玩家重置全部设置之前不会覆盖它们。

## 运行时资源包

运行时资源包可以注册设置作用域。卸载资源包时，会注销归属该包的作用域并重建投影。资源包被禁用、休眠或升级期间，作用域也会注销，但玩家已保存的值会保留。

## 渲染器边界

渲染器的设置 UI 仅发出更新或重置意图。参数校验、持久化、应用钩子执行以及最终的投影重建均在设置桥接层中完成。
