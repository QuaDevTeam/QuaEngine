# @quajs/plugin-gallery

QuaEngine 的图库（Gallery）插件，提供图库目录与条目定义、跨存档的档案解锁持久化、筛选能力以及内置的图库鉴赏场景。

插件持有解锁状态与场景投影；渲染器插件负责绘制图库界面，并通过管线事件回传选中、筛选与关闭请求。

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

渲染器与界面入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/gallery`（Web DOM 与框架适配层）、`@quajs/renderer-{cocos,godot,unity}/plugins/gallery`（场景宿主），以及 `@quajs/plugin-gallery/surface`（供 Native 与共享 QuaUI 界面使用的 `createGalleryUiSurfaceFeature`，支持 `'grid' | 'split'` 布局）。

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

本包通过 `@quajs/plugin-gallery/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@UnlockGallery('cg/unit7-arrival')
Narrator: The recovered image is added to the archive.

@OpenGalleryScene({ catalogId: 'main-cg' })
Narrator: The gallery opens.
```

## 设置

安装 `@quajs/plugin-settings` 后，`GALLERY_SETTINGS_SCOPE`（`'@quajs/plugin-gallery'`）会注册开发者设置项 `defaultProfileId`，不注册面向玩家的 UI 设置。

## 渲染器边界

渲染器组件不决定解锁状态。它们接收 `GalleryProjection`，渲染已解锁/未解锁条目，并发出选择或筛选意图。在各平台渲染器与 QuaUI 界面中，大图预览（Lightbox）和详情浏览均为渲染器本地的临时交互状态，且只能读取投影后的条目字段。
