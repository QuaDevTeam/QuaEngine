# @quajs/plugin-sprite

QuaEngine 的立绘工具包。它提供立绘清单契约、表情差分解析辅助函数、UI 皮肤清单、Quack 资源生成集成，以及 Vite 开发期 HMR 辅助工具。

该包是一个功能/构建工具包，而非引擎状态插件。角色与 UI 皮肤选择状态归属于引擎和角色投影；Web、Native wgpu 以及共享场景渲染器（Cocos、Godot 与 Unity）将立绘差分清单与九宫格 UI 皮肤清单解析为瞬态投影资源。

## 导出入口

| 入口                             | 用途                                                     |
| -------------------------------- | -------------------------------------------------------- |
| `@quajs/plugin-sprite`           | 契约与辅助函数导出                                       |
| `@quajs/plugin-sprite/contracts` | 立绘清单、表情、图集（atlas）与 UI 皮肤契约              |
| `@quajs/plugin-sprite/build`     | 用于生成派生立绘资源的 Quack 插件                        |
| `@quajs/plugin-sprite/vite`      | 向开发期 VFS 注入动态派生立绘记录并推送 HMR 的 Vite 插件 |

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/sprite`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/sprite`（场景宿主；Native wgpu 直接从 QPK 字节解析 `sprite.manifest.json` 与九宫格 `ui-skin.manifest.json`）。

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

UI 皮肤位于 `assets/ui/<theme>/` 目录下（可通过 `ui-skin.json` 搭配状态图层生成，或直接放置 `ui-skin.manifest.json`），用于定义按钮、面板等控件的九宫格切片或平铺图像：

```json
{
  "version": 1,
  "family": "ui/demo",
  "skins": {
    "button": {
      "base": { "asset": "button/default.png" },
      "slice": { "top": 12, "right": 12, "bottom": 12, "left": 12 },
      "states": {
        "hover": { "asset": "button/hover.png" },
        "disabled": { "asset": "button/disabled.png", "opacity": 0.5 }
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

该 Vite 插件会在内存中为开发期 VFS 清单动态补充派生的立绘与皮肤记录，并在派生资源变更时发出 `qua-assets:update` 热更新事件。

## 运行时边界

立绘与 UI 皮肤清单只是资源元数据，不会创建权威的角色或 UI 状态。角色的可见性、位置、表情选择、过渡效果以及当前 UI 主题与控件皮肤覆盖均属于引擎持有的投影，由 Web（`border-image` + `contentInsets`）、共享场景渲染器（Cocos、Godot 与 Unity 共用的 `@quajs/renderer-scene`）以及 Native wgpu 的分层立绘与九宫格绘制管线共同消费。
