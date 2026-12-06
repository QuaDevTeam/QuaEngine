# PSD 立绘与 UI 皮肤制作指南

QuaEngine 支持在构建期导入 PSD/PSB 文件，用于生成角色立绘以及 Unity 风格的九宫格（9-slice）UI 皮肤。导入器产出标准的 QuaAssets 资源条目，因此同一批文件既可用于静态 QPK 构建，也可用于 Runtime QPK 资源包。

## 角色立绘

将角色 PSD/PSB 源文件放在以下路径：

```text
assets/characters/<family>/<source>.psd
assets/characters/<family>/<source>.psb
```

可见的栅格图层与图层组会导出为 PNG 文件，输出到 `characters/<family>/` 目录下。命名为 `base`、`sprite` 或 `default` 的图层会作为基础立绘；其余可见且可导出的图层会作为差分表情资源，并汇总到 `characters/<family>/sprite.manifest.json`。

输出示例：

```text
characters/alice/base.png
characters/alice/happy.png
characters/alice/sprite.manifest.json
```

磁盘上已存在的 `characters/<family>/sprite.manifest.json` 具有最高优先级。当该文件存在时，导入器仍会导出 PSD 图层，但不会生成新的清单将其覆盖。

## UI 皮肤

将 UI 皮肤 PSD/PSB 源文件放在以下任一路径：

```text
assets/ui/<theme>/<skin>.psb
assets/ui/<theme>/<skin>/source.psb
```

命名为 `default`、`hover`、`pressed`、`disabled` 和 `selected` 的可见图层会导出为对应的皮肤状态 PNG：

```text
ui/default/button/default.png
ui/default/button/hover.png
ui/default/button/pressed.png
```

在皮肤同级目录或主题根目录下显式添加 `ui-skin.json`：

```text
ui/default/button/ui-skin.json
ui/default/ui-skin.json
```

示例：

```json
{
  "family": "default",
  "skins": {
    "button": {
      "base": { "asset": "button/default.png" },
      "states": {
        "hover": { "asset": "button/hover.png" },
        "pressed": { "asset": "button/pressed.png" },
        "disabled": { "asset": "button/disabled.png" }
      },
      "slice": { "top": 4, "right": 4, "bottom": 4, "left": 4 },
      "mode": "sliced",
      "fill": true,
      "contentInsets": { "top": 8, "right": 12, "bottom": 8, "left": 12 }
    }
  }
}
```

生成的清单路径为：

```text
ui/<theme>/ui-skin.manifest.json
```

`slice` 在设计上要求显式声明，导入器不会根据图像像素自动推断九宫格边距。磁盘上已存在的 `ui/<theme>/ui-skin.manifest.json` 优先级高于自动生成的输出。

## 运行时投影

皮肤选择通过 `view.plugins.ui` 进行投影，而不是由渲染器自行维护状态：

```ts
view.plugins.ui = {
  themeId: 'default',
  defaults: {
    button: 'button',
    panel: 'panel',
    input: 'input',
    tab: 'tab',
    toggle: 'toggle',
  },
}
```

具体控件可以覆盖默认皮肤配置：

```ts
choice.presentation = { skinId: 'button' }
view.ui.overlays = {
  settings: { open: true, skinId: 'panel' },
}
```

Web 渲染使用 `border-image` 搭配 `contentInsets` 内边距进行绘制。悬停（hover）、按下（pressed）、聚焦（focus）、禁用（disabled）和选中（selected）状态仅作为渲染器内的瞬态状态存在，绝不构成权威引擎状态。

## PSD 支持边界

首版导入器支持栅格图层、图层组、层级顺序、不透明度、偏移、混合模式和蒙版。文字图层、智能对象和调整图层应在导入前栅格化，或改用已导出的栅格图层表达。运行时图集九宫格以及对 Photoshop 全特性的逐像素复刻不在支持范围内。

所有生成的资源都必须继续走 Quack/QPK 打包流程，不得通过散装运行时资源推送下发生成的 PSD 立绘或 UI 皮肤。
