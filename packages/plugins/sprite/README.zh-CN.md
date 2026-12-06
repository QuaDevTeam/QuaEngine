# @quajs/plugin-sprite

QuaEngine 的立绘工具包。它提供立绘清单契约、表情差分解析辅助函数、UI 皮肤清单、Quack 资源生成集成，以及 Vite 开发期 HMR 辅助工具。

该包是一个功能/构建工具包，而非引擎状态插件。角色投影状态归属于引擎和角色 API；Web 渲染器包将立绘清单解析为临时投影资源。

## 导出入口

| 入口                             | 用途                                           |
| -------------------------------- | ---------------------------------------------- |
| `@quajs/plugin-sprite`           | 契约与辅助函数导出                             |
| `@quajs/plugin-sprite/contracts` | 立绘清单、表情、图集（atlas）与 UI 皮肤契约    |
| `@quajs/plugin-sprite/build`     | 用于生成派生立绘资源的 Quack 插件              |
| `@quajs/plugin-sprite/vite`      | 用于开发期 VFS 合成立绘资源与 HMR 的 Vite 插件 |

渲染器入口：

- `@quajs/renderer-web/plugins/sprite`
- `@quajs/renderer-vue/plugins/sprite`

## 立绘目录结构

角色立绘资源通常存放在 `assets/characters` 目录下。

```text
assets/characters/unit7/
  base.png
  expressions/
    neutral.png
    alert.png
  sprite.manifest.json
```

最小清单示例：

```json
{
  "version": 1,
  "family": "unit7",
  "base": { "asset": "unit7/base.png" },
  "expressions": {
    "neutral": {
      "layers": []
    },
    "alert": {
      "layers": [
        { "asset": "unit7/expressions/alert.png", "zIndex": 10 }
      ]
    }
  }
}
```

表情图层可配置偏移量、z-index、透明度、遮罩、混合模式、锚点、缩放、旋转、可见性、回退资源以及图集帧。

## UI 皮肤

UI 皮肤存放在 `assets/ui` 目录下，可为按钮、面板和控件定义切片或平铺图像资源。

```json
{
  "version": 1,
  "family": "demo",
  "skins": {
    "button": {
      "base": { "asset": "ui/button.png" },
      "slice": { "top": 12, "right": 12, "bottom": 12, "left": 12 },
      "states": {
        "hover": { "asset": "ui/button-hover.png" },
        "disabled": { "asset": "ui/button-disabled.png", "opacity": 0.5 }
      }
    }
  }
}
```

## Quack 集成

```ts
import { createSpriteQuackPlugin } from '@quajs/plugin-sprite/build'

export default {
  plugins: [
    createSpriteQuackPlugin({
      generateMissingManifests: true,
    }),
  ],
}
```

该 Quack 插件可在资源收集阶段生成派生立绘资源，并补全缺失的清单文件。

## Vite 集成

```ts
import { createSpriteVitePlugin } from '@quajs/plugin-sprite/vite'

export default {
  plugins: [
    createSpriteVitePlugin({
      source: 'assets',
      devVfsBase: '/@qua-assets',
    }),
  ],
}
```

该 Vite 插件会向开发期 VFS 清单注入合成的立绘记录，并在派生立绘资源变更时发出 `qua-assets:update` HMR 事件。

## 运行时边界

立绘清单只是资源元数据，不会创建权威的角色状态。角色的可见性、位置、表情选择和过渡效果均属于引擎持有的投影，由渲染器的立绘组件负责消费。
