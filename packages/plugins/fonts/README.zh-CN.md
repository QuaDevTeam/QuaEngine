# @quajs/plugin-fonts

QuaEngine 的字体投影插件。它允许项目在引擎持有的投影状态中注册字体资源，从而让 Web 渲染器在不持有游戏状态的前提下加载并应用字体。

## 安装

```ts
import { QuaEngine } from '@quajs/engine'
import { FontsPlugin } from '@quajs/plugin-fonts'

const engine = new QuaEngine()
const fonts = new FontsPlugin()

engine.use(fonts)
await engine.init()
```

渲染器入口：

- `@quajs/renderer-web/plugins/fonts`
- `@quajs/renderer-vue/plugins/fonts`

## 注册字体

```ts
await fonts.registerFont('Inter', 'fonts/inter.woff2', {
  id: 'inter-regular',
  weight: 400,
  style: 'normal',
  display: 'swap',
})

await fonts.registerFonts([
  {
    family: 'Noto Serif JP',
    assetName: 'fonts/noto-serif-jp.woff2',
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

每个字体条目（face）都包含标准 CSS font-face 字段，包括 family、weight、style、stretch、display、unicode range、feature settings 和 variation settings。

## 运行时资源包

字体条目可以携带 `contentPackageId`。卸载运行时资源包时，会清除依赖该资源包的字体条目。禁用、升级或休眠该资源包时同样会清除。

## 渲染器边界

该插件只负责投影字体定义。资源 URL 解析、浏览器 font face 实例创建以及释放均由 Web 渲染器包作为临时 Web 资源处理。
