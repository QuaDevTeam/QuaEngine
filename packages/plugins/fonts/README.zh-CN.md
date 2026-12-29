# @quajs/plugin-fonts

QuaEngine 的字体投影插件。它在引擎投影中注册 QPK 字体资源，供 Web、Native 与各场景宿主渲染器按需加载并应用字体，渲染器本身不维护游戏状态。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { FontsPlugin } from '@quajs/plugin-fonts'

const engine = new QuaEngine()
const fonts = new FontsPlugin()

engine.use(fonts)
await engine.init()
```

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/fonts`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/fonts`（场景宿主）。

## 注册字体

```ts
await fonts.registerFont('Inter', 'inter.woff2', {
  id: 'inter-regular',
  weight: 400,
  style: 'normal',
  display: 'swap',
})

await fonts.registerFonts([
  {
    family: 'Noto Serif JP',
    assetName: 'noto-serif-jp.woff2',
    weight: 500,
    locale: 'ja-jp',
  },
])

const projection = fonts.getProjection()
await fonts.unregisterFont('inter-regular')
```

## 投影模型

`FontsProjection` 包含以下字段：

- `revision`
- `requiredRuntimePackages`
- `faces`
- `shadowedFaces`（可选，按字体标识键保存被覆盖的旧字体定义栈）

每个字体定义（font face）包含排版描述字段，如 `family`、`assetName`、`weight`、`style`、`stretch`、`display`、`unicodeRange`、`featureSettings`、`variationSettings`、度量覆盖项与 `locale`。

## 运行时资源包

字体条目会携带 `contentPackageId`。当运行时资源包注册的字体定义（font face）与宿主或更早的包具有相同字体标识键（`id`，或归一化后的 `family:style:weight:stretch:unicodeRange`）时，原有定义会压入 `shadowedFaces` 栈而不会丢失。当该资源包被卸载、禁用、休眠或升级时，插件会移除其字体定义并从 `shadowedFaces` 自动恢复原先的定义。

## 渲染器边界

该插件只负责投影字体定义，各渲染目标从 QPK 字节流加载瞬态字体资源：

- **Web / Vue / React / Svelte**：解析资源 URL、注册浏览器 `FontFace` 实例，并在移除时释放；
- **Native wgpu**：直接读取 QPK 字体字节送入 Rust OpenType 字形排版与字形图集（glyph atlas）管线；
- **Godot**：从 QPK 字节构建瞬态 `FontFile` 资源；
- **Cocos / Unity 场景宿主**：通过 `@quajs/renderer-scene` 与 `SceneHost` 租约注册并回收宿主字体。
