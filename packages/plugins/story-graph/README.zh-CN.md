# @quajs/plugin-story-graph

QuaEngine 的剧情图元数据、路线/轨道/时间线辅助工具、剧情事件、跳转解析、解锁状态与章节选择投影插件。

这个可选的引擎插件在逻辑层持有剧情图状态，并对外暴露投影数据供工具或渲染器读取。使用时需通过 `engine.use(new StoryGraphPlugin())` 显式安装。引擎核心不依赖此包；包含剧情图增量的 Runtime QPK 需要先安装该插件。本插件不负责渲染章节选择界面。

## 引擎配置

```ts
import { QuaEngine } from '@quajs/engine'
import { StoryGraphPlugin } from '@quajs/plugin-story-graph'

const engine = new QuaEngine()
const storyGraph = new StoryGraphPlugin()

engine.use(storyGraph)
await engine.init()
```

## 注册剧情图

```ts
await storyGraph.registerGraph({
  id: 'main',
  title: 'Main Route',
  nodes: [{
    id: 'opening',
    point: { sceneId: 'opening', nodeId: 'opening' },
    title: 'Opening',
    chapterSelect: { order: 0, unlockOnVisit: true },
  }],
  edges: [],
})
```

运行时剧情图增量可通过 `storyGraph.registerDelta()` 注册。针对已有节点、边或轨道的增量只会修改其中设置的字段；未提供 `point` 时，节点保持原有的剧情位置。运行时包激活时会直接调用已安装的 `StoryGraphPlugin` 实例，而不会查找全局辅助 API。卸载运行时包会移除归属该包的节点、边、轨道、路线、时间线与章节选择元数据，不会误删同一场景下无关的剧情图内容。读档、回退、跳转和移除运行时包都会保留解锁记录与玩家访问过的章节；只有 `storyGraph.lockNode()` 等显式调用才会移除解锁。

## 章节选择

章节选择以派生投影的形式建模：

- 仅当剧情节点包含 `chapterSelect` 配置时才会出现在列表中；
- 解锁状态来自 `storyGraph.unlockedNodes`；
- 除非配置了 `unlockOnVisit: false`，否则首次访问节点时会自动解锁；
- 未解锁节点默认投影为防剧透占位信息，在解锁前不会暴露标题、简介、缩略图和元数据；
- `lockedVisibility: 'hidden'` 会从投影中隐藏未解锁节点，而 `lockedVisibility: 'revealed'` 会在解锁前展示其真实的章节选择信息；
- 未解锁节点默认同时带有 `entryLocked: true`，除非传入 `force: true`，否则 `storyGraph.jumpToChapterSelectNode()` 会拒绝跳转；
- 排序遵循稳定顺序：先按 `order` 排序，再按图和节点的注册顺序排列；
- 不会额外创建第二套档案存储或渲染器状态。

```ts
const projection = storyGraph.getChapterSelectProjection()

await storyGraph.unlockNode('opening')
await storyGraph.jumpToChapterSelectNode('opening')
await storyGraph.lockNode('opening')
```

`storyGraph.jumpToChapterSelectNode()` 只会跳转到 `entryLocked` 为 `false` 的可进入章节条目。`force: true` 可以跳过锁定校验，但不会跳过运行时包的依赖校验。

若希望某个仍显示为未解锁占位的章节允许玩家直接进入（例如无剧透试玩路线），可设置 `lockEntryUntilUnlocked: false`。可通过 `lockedTitle`、`lockedSummary` 和 `lockedThumbnail` 自定义解锁前显示的占位内容。

## QuaScript 装饰器

本包通过 `@quajs/plugin-story-graph/script-compiler` 导出包内装饰器元数据与编译降级规则。

```qs
@Chapter('chapter-1', { title: 'Chapter 1' })
@Node('opening')
@ChapterSelect({
  title: 'Opening',
  summary: 'The first morning.',
  order: 0,
  unlockOnVisit: true,
  lockedTitle: '???',
  lockedSummary: 'Continue the story to reveal this entry.'
})
Narrator: Morning arrives.
```

常用装饰器：

| 装饰器            | 作用                             |
| ----------------- | -------------------------------- |
| `@Chapter`        | 为当前剧情点设置章节元数据       |
| `@Scene`          | 设置场景元数据                   |
| `@Entry`          | 标记入口元数据                   |
| `@Node`           | 设置剧情节点元数据               |
| `@Interaction`    | 为当前剧情点标记交互元数据       |
| `@Label`          | 设置标签元数据                   |
| `@Lane`           | 设置轨道元数据                   |
| `@Route`          | 设置路线元数据                   |
| `@StoryTimeline`  | 设置时间线元数据                 |
| `@Protagonist`    | 设置主角元数据                   |
| `@EmitStoryEvent` | 追加一条剧情事件记录             |
| `@ChapterSelect`  | 将当前节点标记为可投影到章节选择 |

## 工具链支持

脚本编译器会在剧情声明中记录 `chapterSelect` 元数据。项目检查器和 VS Code 剧情树会展示以下字段：

- `chapterSelectable`
- `chapterSelectOrder`

这些字段仅供只读检查和编辑器工具使用，运行时的章节选择行为仍由 `@quajs/plugin-story-graph` 驱动。

## 运行时包规则

- 剧情图增量必须携带包来源信息（provenance）。
- 如果章节选择的缩略图或元数据引用了运行时包资源，必须保留对应的运行时包依赖。
- 跳转与加载辅助方法会在进入动态目标前校验并确保包依赖已就绪。
- 默认卸载流程会清理归属该包的剧情图数据，并通过引擎的运行时包生命周期拦截仍处于活跃依赖状态的包卸载请求。
