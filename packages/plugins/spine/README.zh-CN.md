# @quajs/plugin-spine

[English](./README.md) · **简体中文**

QuaEngine 的引擎侧 Spine 2D 骨骼动画投影插件，支持独立舞台骨骼实例、`@quajs/character` 角色骨骼绑定、多轨道动画混合与队列、单皮肤与组合换肤、口型同步、QuaScript 装饰器及 Editor 骨骼/图集检查器面板。引擎只维护可序列化投影，Spine 运行时实例完全留在各目标渲染器内。

## 子路径导出与渲染器入口

| 子路径                                | 用途                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| `@quajs/plugin-spine`                 | `SpinePlugin`、`*Spine*WithEngine` 辅助函数、单例包装函数与 `SPINE_SETTINGS_SCOPE` |
| `@quajs/plugin-spine/contracts`       | 投影类型定义、`.atlas` 解析与路径推断工具及 `SpineRenderToLogicEvents`             |
| `@quajs/plugin-spine/animation`       | 面向 `@quajs/plugin-animation` 的 `spineInstance` 目标适配器                       |
| `@quajs/plugin-spine/script-compiler` | QuaScript 装饰器元数据与编译降级规则                                               |
| `@quajs/plugin-spine/editor`          | QuaEngine Editor 的 `spineEditorPlugin` 骨骼与图集检查器面板                       |
| `@quajs/plugin-spine/indexer`         | 后台扫描 `.atlas`/`.json`/`.skel` 与脚本引用位置的 `spineEditorIndexer`            |
| `@quajs/plugin-spine/editor.css`      | Editor Spine 面板样式表                                                            |

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/spine`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/spine`（场景宿主）。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { SpinePlugin } from '@quajs/plugin-spine'

const engine = new QuaEngine()
const spine = new SpinePlugin({
  defaultMix: 0.2,
  defaultTimeScale: 1,
  defaultPremultipliedAlpha: true,
  defaultLipSync: true,
})

engine.use(spine)
await engine.init()
```

插件 ID 为 `'spine'`（`SPINE_PLUGIN_ID`）。状态写入 `view.plugins.spine`（`SpineViewProjection`），包含独立实例表 `instances` 与角色绑定表 `characters`。在支持 `<Embed>` 槽位的渲染目标上，也可结合 `SpineEmbed`（`view.embedLayers` 与 `character.metadata`）合成上屏。

## 插件方法与 `*WithEngine` 辅助函数

业务初始化代码可直接调用 `SpinePlugin` 实例方法；编译产物与多引擎工具函数则调用导出的 `*WithEngine` 辅助函数：

| `SpinePlugin` 方法                                        | `*WithEngine` 辅助函数                                                           | 作用                                                                                                                                         |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `getProjection()`                                         | `getSpineProjection(engine)`                                                     | 读取克隆后的 `SpineViewProjection` 快照                                                                                                      |
| `showInstance(id, skeletonOrOptions, options?)`           | `showSpineWithEngine(engine, id, skeletonOrOptions, options?)`                   | 创建或更新独立骨骼实例（省略 `atlas` 时通过 `inferSpineAtlasPath` 自动推断 `.atlas` 路径）                                                   |
| `updateInstance(id, patch)`                               | `updateSpineWithEngine(engine, id, patch)`                                       | 增量更新已有实例的变换、骨骼/图集、皮肤、轨道或播放参数                                                                                      |
| `hideInstance(id)`                                        | `hideSpineWithEngine(engine, id)`                                                | 将实例设为 `visible: false` 并保留轨道与皮肤状态                                                                                             |
| `removeInstance(id)`                                      | `removeSpineWithEngine(engine, id)`                                              | 删除独立实例并结束挂起的轨道等待                                                                                                             |
| `clear()`                                                 | `clearSpineWithEngine(engine)`                                                   | 清空全部 Spine 实例、角色绑定与挂起的动画等待                                                                                                |
| `bindCharacter(characterId, skeletonOrOptions, options?)` | `bindCharacterSpineWithEngine(engine, characterId, skeletonOrOptions, options?)` | 为 `@quajs/character` 角色绑定 `.skel` 或 `.json` 骨骼资源                                                                                   |
| `unbindCharacter(characterId)`                            | `unbindCharacterSpineWithEngine(engine, characterId)`                            | 解除角色的 Spine 骨骼绑定                                                                                                                    |
| `playAnimation(target, animation, options?)`              | `playSpineAnimationWithEngine(engine, target, animation, options?)`              | 在 `trackIndex`（默认 `0`）上播放或排队（`queue: true`）动画，支持 `loop`、`delay`、`mixDuration`、`timeScale`、`alpha`、`wait`、`timeoutMs` |
| `clearTrack(target, trackIndex?, options?)`               | `clearSpineTrackWithEngine(engine, target, trackIndex?, options?)`               | 清除指定动画轨道（默认 `trackIndex = 0`）并结束对应等待                                                                                      |
| `setSkin(target, skinOrSkins?, options?)`                 | `setSpineSkinWithEngine(engine, target, skinOrSkins?, options?)`                 | 设置单个皮肤名或 `readonly string[]` 组合皮肤列表                                                                                            |
| `setLipSync(target, config, options?)`                    | `setSpineLipSyncWithEngine(engine, target, config, options?)`                    | 配置 `'audio'`、`'dialogue'`、`'manual'` 或 `'off'` 口型同步                                                                                 |
| `removeRuntimePackage(packageId)`                         | `removeRuntimePackageSpineWithEngine(engine, packageId)`                         | 移除归属或依赖指定运行时包的实例与角色绑定                                                                                                   |

```ts
await spine.bindCharacter('sentinel', 'spine/sentinel/sentinel.skel', {
  animation: 'idle',
  loop: true,
})

await spine.setSkin('sentinel', ['base', 'coat-winter'])
await spine.playAnimation('sentinel', 'salute', {
  trackIndex: 1,
  mixDuration: 0.15,
  wait: true,
})
await spine.clearTrack('sentinel', 1)
```

对非循环轨道传入 `{ wait: true }` 时（`wait: true` 时 `loop` 默认为 `false`，否则默认 `trackIndex === 0` 循环），插件会等待匹配 `playbackId` 的 `SpineRenderToLogicEvents.ANIMATION_ENDED`（`spine/animation-ended`）事件。当同轨道被非队列动画替换、轨道被清除、目标被移除、发生场景切换（不含 `@quajs/engine/ui-overlay-host`）、跳转、回滚、读档或插件销毁时，挂起的等待会安全结束。渲染器通过 `SpineRenderToLogicEvents.ERROR`（`spine/error`）上报资源或运行时错误。

## QuaScript 装饰器

`@quajs/plugin-spine/script-compiler` 提供 11 个装饰器。在对白行上调用角色绑定或轨道/皮肤控制装饰器时，省略 `character` / `target` 默认作用于当前说话人。

| 装饰器                  | 参数签名                                     | 降级辅助函数                     |
| ----------------------- | -------------------------------------------- | -------------------------------- |
| `@ShowSpine`            | `(id, skeletonOrOptions, options?)`          | `showSpineWithEngine`            |
| `@UpdateSpine`          | `(id, patch)`                                | `updateSpineWithEngine`          |
| `@HideSpine`            | `(id)`                                       | `hideSpineWithEngine`            |
| `@RemoveSpine`          | `(id)`                                       | `removeSpineWithEngine`          |
| `@ClearSpine`           | `()`                                         | `clearSpineWithEngine`           |
| `@BindCharacterSpine`   | `([character,] skeletonOrOptions, options?)` | `bindCharacterSpineWithEngine`   |
| `@UnbindCharacterSpine` | `([character])`                              | `unbindCharacterSpineWithEngine` |
| `@PlaySpineAnimation`   | `([target,] animation, options?)`            | `playSpineAnimationWithEngine`   |
| `@ClearSpineTrack`      | `([target,] trackIndex?)`                    | `clearSpineTrackWithEngine`      |
| `@SetSpineSkin`         | `([target,] skinOrSkins?)`                   | `setSpineSkinWithEngine`         |
| `@SetSpineLipSync`      | `([target,] config)`                         | `setSpineLipSyncWithEngine`      |

```qs
@BindCharacterSpine('sentinel', 'spine/sentinel/sentinel.skel', { animation: 'idle' })
@ShowCharacter('sentinel', { position: { x: 960, y: 980 } })

@SetSpineSkin(['base', 'visor-open'])
@PlaySpineAnimation('wave', { trackIndex: 1, loop: false })
Sentinel: 通行许可已确认。
```

## 时间轴动画与设置作用域

- **动画目标适配器（`@quajs/plugin-spine/animation`）**：导出 `SPINE_ANIMATION_TARGET_KIND`（`'spineInstance'`）、`spineInstanceTarget(instanceId)`、`registerSpineAnimationAdapter(registerAdapter)` 与 `projectSpineInstance(instance, animations, now)`。安装 `@quajs/plugin-animation` 后，`SpinePlugin` 会在 `setup()` 阶段自动注册 `spineInstance:<id>` 适配器。
- **设置作用域**：安装 `@quajs/plugin-settings` 后，`SPINE_SETTINGS_SCOPE`（`'@quajs/plugin-spine'`）会注册开发者默认项（`defaultMix` `0..5`、`defaultTimeScale` `0.1..5`、`defaultPremultipliedAlpha`、`defaultLipSync`），不注册面向玩家的 UI 字段。

## Editor 与索引器集成

`package.json` 声明了 `quajs.extension`（`id: 'qua.spine.runtime'`）及编辑器扩展入口：

- `@quajs/plugin-spine/indexer`（`spineEditorIndexer` 与 `parseSpineAtlasText`）：在后台扫描 `.atlas` 文件（上限 128 个骨骼 / 8 MiB 读取预算），配对同目录 `.json` 或二进制 `.skel` 文件，提取图集页、PMA 标记、区域边界、Spine 版本、骨骼与插槽数量、皮肤列表、JSON 动画预估时长，以及最多 200 处脚本装饰器或函数调用位置。
- `@quajs/plugin-spine/editor`（`spineEditorPlugin`）与 `@quajs/plugin-spine/editor.css`：在 QuaEngine Editor 中挂载 `spine` 面板，提供图集区域 Canvas 交互高亮、一键复制 `@ShowSpine` / `@BindCharacterSpine` / `@SetSpineSkin` / `@PlaySpineAnimation` 代码片段以及源码定位跳转。

## Runtime QPK 生命周期

独立实例与角色绑定会自动记录当前运行时包的 `contentPackageId` 与 `requiredRuntimePackages`。在 `onRuntimePackageDeactivate`（禁用、隔离、休眠或升级停用）和 `onRuntimePackageUnload`（卸载）阶段，插件都会调用 `removeRuntimePackageSpineWithEngine` 清理依赖该包的实例与绑定、释放挂起的轨道等待，并在无剩余条目时将 `view.plugins.spine` 重置为 `undefined`。
