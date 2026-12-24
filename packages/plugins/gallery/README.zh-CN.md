# @quajs/plugin-gallery

QuaEngine 的画廊插件。它提供画廊目录与条目定义、按档案持久化的解锁状态、筛选能力，以及预留的画廊场景壳层。

插件持有解锁状态与场景投影。渲染器插件负责渲染画廊界面，并通过管线事件发送选择、筛选和关闭请求。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { GalleryPlugin } from '@quajs/plugin-gallery'

const engine = new QuaEngine()
const gallery = new GalleryPlugin({
  profileId: 'default',
})

engine.use(gallery)
await engine.init()
```

渲染器入口：

- `@quajs/renderer-web/plugins/gallery`
- `@quajs/renderer-vue/plugins/gallery`
- `@quajs/renderer-react/plugins/gallery`
- `@quajs/renderer-svelte/plugins/gallery`
- `@quajs/renderer-cocos/plugins/gallery`

## 注册目录与条目

```ts
await gallery.registerCatalog({
  id: 'main-cg',
  title: 'Main CG',
  summary: 'Story illustrations',
})

await gallery.registerEntry({
  id: 'cg/unit7-arrival',
  catalogId: 'main-cg',
  title: 'Unit-7 Arrival',
  thumbnail: { type: 'images', name: 'cg/unit7-arrival-thumb.jpg' },
  contents: [{
    id: 'image',
    kind: 'image',
    asset: { type: 'images', name: 'cg/unit7-arrival.jpg' },
  }],
})
```

内容块支持 `image`、`video`、`audio`、`text`，或携带可序列化数据的自定义类型。

为避免剧透，未解锁条目在投影中默认会隐藏标题、摘要、描述、缩略图、标签、元数据和内容。仅在需要明确展示无剧透占位信息或显式配置公开字段时使用 `lockedPresentation`。渲染器投影只会暴露解析后的条目字段，`lockedPresentation` 仅保留在定义中。如果 `lockedPresentation` 投影了安全的缩略图或内容，即使 `unlocked` 为 false，渲染器也可以基于这些已投影字段展示详情页或灯箱预览。

## 解锁与打开

```ts
await gallery.unlockEntry('cg/unit7-arrival', {
  source: 'story',
})

await gallery.openScene({
  catalogId: 'main-cg',
  entryId: 'cg/unit7-arrival',
})

const profile = gallery.getProfile()
const projection = gallery.getProjection()
```

## 状态模型

- 目录与条目定义保存在插件运行时状态中。
- 解锁状态通过 `@quajs/plugin-gallery:profile:<profileId>` 保存在 `QuaStore` 的档案快照中。
- 档案解锁记录独立于剧情存档/读档和回滚。
- 如果已保存的档案无法读取，插件会报告错误并重试，在档案成功加载或调用 `resetProfile()` 之前不会写入。
- 卸载运行时资源包时，会移除归属该资源包的定义并重建投影。资源包被禁用或休眠期间定义保持注册，升级时由新版本的定义替换。
- 解锁记录按条目 id 保存，因此每个目录或条目 id 只有一个所有者。资源包注册的 id 若已属于宿主或其他资源包，会抛出错误，且该次调用不会注册任何内容。要向宿主目录添加条目，请直接引用其 `catalogId`，不要重复注册目录。宿主可以重新定义任意 id。

## QuaScript 装饰器

该包通过 `@quajs/plugin-gallery/script-compiler` 导出装饰器元数据和编译器 lowering 实现。

```qs
@UnlockGallery('cg/unit7-arrival')
Narrator: The recovered image is added to the archive.

@OpenGalleryScene({ catalogId: 'main-cg' })
Narrator: The gallery opens.
```

## 设置

安装 `@quajs/plugin-settings` 后，画廊插件会注册供档案和场景投影使用的开发者设置与玩家设置。

## 渲染器边界

渲染器组件不决定解锁状态。它们接收 `GalleryProjection`，渲染已解锁/未解锁条目，并发出选择或筛选意图。在 Web/Vue/React/Svelte/Cocos 中，灯箱和详情浏览属于渲染器本地的临时状态，且只能使用投影后的条目字段。
