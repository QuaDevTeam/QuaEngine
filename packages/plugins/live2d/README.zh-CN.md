# @quajs/plugin-live2d

[English](./README.md) · **简体中文**

QuaEngine 的引擎侧 Live2D Cubism 投影插件，负责独立舞台实例、`@quajs/character` 角色模型绑定、动作组播放、表情切换、参数覆写、口型同步、QuaScript 装饰器及 Editor 检查器面板。引擎只维护可序列化的投影数据，Cubism 运行时句柄完全留在各目标渲染器内。

## 子路径导出与渲染器入口

| 子路径                                 | 用途                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `@quajs/plugin-live2d`                 | `Live2DPlugin`、`*Live2D*WithEngine` 辅助函数、单例包装函数与 `LIVE2D_SETTINGS_SCOPE` |
| `@quajs/plugin-live2d/contracts`       | 投影类型定义、`.model3.json` 清单解析工具与 `Live2DRenderToLogicEvents`               |
| `@quajs/plugin-live2d/animation`       | 面向 `@quajs/plugin-animation` 的 `live2dInstance` 目标适配器                         |
| `@quajs/plugin-live2d/script-compiler` | QuaScript 装饰器元数据与编译降级规则                                                  |
| `@quajs/plugin-live2d/editor`          | QuaEngine Editor 的 `live2dEditorPlugin` 检查器面板                                   |
| `@quajs/plugin-live2d/indexer`         | 后台扫描 `.model3.json` 与脚本引用位置的 `live2dEditorIndexer`                        |
| `@quajs/plugin-live2d/editor.css`      | Editor Live2D 面板样式表                                                              |

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/live2d`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/live2d`（场景宿主）。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { Live2DPlugin } from '@quajs/plugin-live2d'

const engine = new QuaEngine()
const live2d = new Live2DPlugin({
  defaultAutoBlink: true,
  defaultAutoBreath: true,
  defaultPhysics: true,
  defaultLipSync: true,
})

engine.use(live2d)
await engine.init()
```

插件 ID 为 `'live2d'`（`LIVE2D_PLUGIN_ID`）。状态写入 `view.plugins.live2d`（`Live2DViewProjection`），包含独立实例表 `instances` 与角色绑定表 `characters`。在支持 `<Embed>` 槽位的渲染目标上，也可结合 `Live2DEmbed`（`view.embedLayers` 与 `character.metadata`）合成上屏。

## 插件方法与 `*WithEngine` 辅助函数

业务初始化代码可直接调用 `Live2DPlugin` 实例方法；编译产物与多引擎工具函数则调用导出的 `*WithEngine` 辅助函数：

| `Live2DPlugin` 方法                                    | `*WithEngine` 辅助函数                                                         | 作用                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `getProjection()`                                      | `getLive2DProjection(engine)`                                                  | 读取克隆后的 `Live2DViewProjection` 快照                                                                      |
| `showInstance(id, modelOrOptions, options?)`           | `showLive2DWithEngine(engine, id, modelOrOptions, options?)`                   | 创建或更新可见的独立舞台模型实例                                                                              |
| `updateInstance(id, patch)`                            | `updateLive2DWithEngine(engine, id, patch)`                                    | 增量更新已有实例的变换、模型、表情、参数或开关                                                                |
| `hideInstance(id)`                                     | `hideLive2DWithEngine(engine, id)`                                             | 将实例设为 `visible: false` 并保留其状态                                                                      |
| `removeInstance(id)`                                   | `removeLive2DWithEngine(engine, id)`                                           | 删除独立实例并结束挂起的动作等待                                                                              |
| `clear()`                                              | `clearLive2DWithEngine(engine)`                                                | 清空全部 Live2D 实例、角色绑定与挂起的动作等待                                                                |
| `bindCharacter(characterId, modelOrOptions, options?)` | `bindCharacterLive2DWithEngine(engine, characterId, modelOrOptions, options?)` | 为 `@quajs/character` 角色绑定 `.model3.json` 模型资源                                                        |
| `unbindCharacter(characterId)`                         | `unbindCharacterLive2DWithEngine(engine, characterId)`                         | 解除角色的 Live2D 模型绑定                                                                                    |
| `playMotion(target, group, options?)`                  | `playLive2DMotionWithEngine(engine, target, group, options?)`                  | 播放动作组（支持 `index`、`name`、`priority`、`loop`、`fadeInMs`、`fadeOutMs`、`speed`、`wait`、`timeoutMs`） |
| `setExpression(target, expression?, options?)`         | `setLive2DExpressionWithEngine(engine, target, expression?, options?)`         | 切换表情（角色在场时同步调用 `engine.setCharacterExpression`）                                                |
| `setParams(target, params, options?)`                  | `setLive2DParamsWithEngine(engine, target, params, options?)`                  | 合并参数覆写（`{ id, value, weight?, blend? }`），传 `{ replace: true }` 时整表替换                           |
| `setLipSync(target, config, options?)`                 | `setLive2DLipSyncWithEngine(engine, target, config, options?)`                 | 配置 `'audio'`、`'dialogue'`、`'manual'` 或 `'off'` 口型同步                                                  |
| `removeRuntimePackage(packageId)`                      | `removeRuntimePackageLive2DWithEngine(engine, packageId)`                      | 移除归属或依赖指定运行时包的实例与角色绑定                                                                    |

```ts
await live2d.bindCharacter('haru', 'live2d/haru/haru.model3.json', {
  lipSync: { mode: 'audio', audioChannel: 'voice', gain: 1.2 },
})

await live2d.playMotion('haru', 'TapBody', { index: 0, wait: true })
await live2d.setExpression('haru', 'smile')
await live2d.setParams('haru', [{ id: 'ParamAngleX', value: 12, blend: 'add' }])
```

对非循环动作传入 `{ wait: true }` 时，插件会等待匹配 `playbackId` 的 `Live2DRenderToLogicEvents.MOTION_ENDED`（`live2d/motion-ended`）事件。当动作被新动作顶替、目标被移除、发生场景切换（不含 `@quajs/engine/ui-overlay-host`）、跳转、回滚、读档或插件销毁时，挂起的等待会安全结束。渲染器通过 `Live2DRenderToLogicEvents.ERROR`（`live2d/error`）上报模型加载或运行时错误。

## QuaScript 装饰器

`@quajs/plugin-live2d/script-compiler` 提供 11 个装饰器。在对白行上调用角色绑定或模型控制装饰器时，省略 `character` / `target` 默认作用于当前说话人。

| 装饰器                   | 参数签名                                  | 降级辅助函数                      |
| ------------------------ | ----------------------------------------- | --------------------------------- |
| `@ShowLive2D`            | `(id, modelOrOptions, options?)`          | `showLive2DWithEngine`            |
| `@UpdateLive2D`          | `(id, patch)`                             | `updateLive2DWithEngine`          |
| `@HideLive2D`            | `(id)`                                    | `hideLive2DWithEngine`            |
| `@RemoveLive2D`          | `(id)`                                    | `removeLive2DWithEngine`          |
| `@ClearLive2D`           | `()`                                      | `clearLive2DWithEngine`           |
| `@BindCharacterLive2D`   | `([character,] modelOrOptions, options?)` | `bindCharacterLive2DWithEngine`   |
| `@UnbindCharacterLive2D` | `([character])`                           | `unbindCharacterLive2DWithEngine` |
| `@PlayLive2DMotion`      | `([target,] group, options?)`             | `playLive2DMotionWithEngine`      |
| `@SetLive2DExpression`   | `([target,] expression?)`                 | `setLive2DExpressionWithEngine`   |
| `@SetLive2DParams`       | `([target,] params, options?)`            | `setLive2DParamsWithEngine`       |
| `@SetLive2DLipSync`      | `([target,] config)`                      | `setLive2DLipSyncWithEngine`      |

```qs
@BindCharacterLive2D('haru', 'live2d/haru/haru.model3.json')
@ShowCharacter('haru', { position: { x: 960, y: 980 } })

@PlayLive2DMotion('TapBody', { index: 0 })
@SetLive2DExpression('smile')
Haru: 检查准备就绪。
```

## 时间轴动画与设置作用域

- **动画目标适配器（`@quajs/plugin-live2d/animation`）**：导出 `LIVE2D_ANIMATION_TARGET_KIND`（`'live2dInstance'`）、`live2dInstanceTarget(instanceId)`、`registerLive2DAnimationAdapter(registerAdapter)` 与 `projectLive2DInstance(instance, animations, now)`。安装 `@quajs/plugin-animation` 后，`Live2DPlugin` 会在 `setup()` 阶段自动注册 `live2dInstance:<id>` 适配器。
- **设置作用域**：安装 `@quajs/plugin-settings` 后，`LIVE2D_SETTINGS_SCOPE`（`'@quajs/plugin-live2d'`）会注册开发者默认项（`defaultAutoBlink`、`defaultAutoBreath`、`defaultPhysics`、`defaultLipSync`），不注册面向玩家的 UI 字段。

## Editor 与索引器集成

`package.json` 声明了 `quajs.extension`（`id: 'qua.live2d.runtime'`）及编辑器扩展入口：

- `@quajs/plugin-live2d/indexer`（`live2dEditorIndexer`）：在后台扫描工程中的 `.model3.json`（上限 128 个模型 / 8 MiB 读取预算），索引 MOC3 状态、贴图、`.exp3.json` 表情、`.motion3.json` 动作组、物理/姿势/CDI3 文件、参数分组，以及最多 200 处脚本装饰器或函数调用位置。
- `@quajs/plugin-live2d/editor`（`live2dEditorPlugin`）与 `@quajs/plugin-live2d/editor.css`：在 QuaEngine Editor 中挂载 `live2d` 面板，提供贴图缩略图预览、一键复制 `@ShowLive2D` / `@BindCharacterLive2D` / `@SetLive2DExpression` / `@PlayLive2DMotion` 代码片段以及源码定位跳转。

## Runtime QPK 生命周期

独立实例与角色绑定会自动记录当前运行时包的 `contentPackageId` 与 `requiredRuntimePackages`。在 `onRuntimePackageDeactivate`（禁用、隔离、休眠或升级停用）和 `onRuntimePackageUnload`（卸载）阶段，插件都会调用 `removeRuntimePackageLive2DWithEngine` 清理依赖该包的实例与绑定、释放挂起的动作等待，并在无剩余条目时将 `view.plugins.live2d` 重置为 `undefined`。
