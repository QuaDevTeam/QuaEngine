# @quajs/plugin-achievement

QuaEngine 的持久化成就插件，提供成就与分组定义、档案进度、解锁条件、奖励发放、通知投影以及内置的成就面板场景。

本插件负责引擎侧的成就状态与档案持久化；渲染器仅通过对应的渲染器插件入口投影成就面板与通知状态。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { AchievementPlugin } from '@quajs/plugin-achievement'

const engine = new QuaEngine()
const achievement = new AchievementPlugin({
  profileId: 'default',
  notifications: { mode: 'toast', durationMs: 3200 },
})

engine.use(achievement)
await engine.init()
```

可选的渲染器与界面入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/achievement`（Web DOM 与框架适配层）、`@quajs/renderer-{cocos,godot,unity}/plugins/achievement`（场景宿主），以及 `@quajs/plugin-achievement/surface`（供 Native 与共享 QuaUI 界面使用的 `createAchievementUiSurfaceFeature`）。

## 状态模型

- 成就定义与分组保存在插件运行时状态中。
- 玩家进度保存在 `QuaStore` 的档案快照中，键前缀为 `@quajs/plugin-achievement:profile:<profileId>`。
- 档案进度独立于剧情存档/读档与回滚流程。
- 如果已保存的档案无法读取，插件会报告错误并重试，在档案成功加载或调用 `resetProfile()` 之前不会写入。
- 卸载运行时包会移除归属该包的成就定义，但保留玩家的档案解锁记录。资源包被禁用或休眠期间定义保持注册，升级时由新版本定义替换。
- 解锁与进度按成就 id 保存，因此每个成就或分组 id 只有一个所有者。资源包注册的 id 若已属于宿主或其他资源包，会抛出错误，且该次调用不会注册任何内容。要向宿主分组添加成就，请直接引用其 `groupId`，不要重复注册分组。宿主可以重新定义任意 id。
- 隐藏成就在渲染器投影中默认保持隐藏，除非面板或筛选条件显式请求包含隐藏项。

## 注册成就定义

```ts
import {
  achievementCondition,
  achievementReward,
  defineAchievement,
  defineAchievementGroup,
} from '@quajs/plugin-achievement'

await achievement.registerDefinitions({
  groups: [
    defineAchievementGroup({
      id: 'main',
      title: 'Main Route',
      order: 10,
    }),
  ],
  achievements: [
    defineAchievement({
      id: 'first-contact',
      groupId: 'main',
      title: 'First Contact',
      summary: 'Meet the machine witness.',
      maxProgress: 1,
      unlockWhen: achievementCondition.storyPoint({ chapterId: '03' }),
      rewards: [
        achievementReward.unlockGalleryEntries('cg/unit-7-arrival'),
      ],
    }),
  ],
})
```

## 运行时 API

```ts
await achievement.unlockAchievement('first-contact', { source: 'story' })
await achievement.incrementProgress('route-reader', 1)
await achievement.incrementCounter('choices-made', 1) // 同时进行的多次累加都会计入。

const unlocked = achievement.hasAchievement('first-contact')
const profile = achievement.getProfile()
const projection = achievement.getProjection()

await achievement.openBoard({ groupId: 'main' })
```

## 解锁条件与奖励

内置条件支持以下维度：

- `all` / `any` / `not` 逻辑组合
- 其他成就的解锁状态
- 图库条目的解锁状态
- 成就进度阈值
- 通用计数器
- 当前已激活的运行时包
- 剧情点匹配
- 剧情元数据匹配

内置奖励支持解锁图库条目、解锁其他成就或打开成就面板。如需自定义奖励行为，可通过 `achievement.registerRewardHandler()` 注册处理函数。

## QuaScript 装饰器

本包通过 `@quajs/plugin-achievement/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@UnlockAchievement('first-contact')
Narrator: The witness recognizes your signal.

@OpenAchievementBoard({ groupId: 'main' })
Narrator: The archive opens.
```

## 设置集成

安装 `@quajs/plugin-settings` 后，本插件会注册成就通知行为相关的设置项。玩家设置属于档案级偏好，不会随剧情读档而被还原。

## 渲染器边界

成就面板的选中切换、筛选更新、关闭请求与通知关闭都属于渲染层发往逻辑层的用户意图。插件负责更新引擎持有的投影状态，渲染器组件不参与解锁判定。
