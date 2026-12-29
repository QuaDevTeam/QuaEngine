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

磁盘上已存在的 `assets/characters/<family>/sprite.manifest.json` 具有最高优先级。当该文件存在时，导入器仍会导出 PSD 图层，但不会生成新的清单将其覆盖。

## UI 皮肤

UI 皮肤源文件同时支持 `.psd` 与 `.psb`，既可直接放在主题目录下，也可放在单控件子目录中并命名为 `source`、`skin`、`sprite` 或 `states`：

```text
assets/ui/<theme>/<skin>.psd
assets/ui/<theme>/<skin>.psb
assets/ui/<theme>/<skin>/source.psd
assets/ui/<theme>/<skin>/source.psb
assets/ui/<theme>/<skin>/{skin,sprite,states}.{psd,psb}
```

命名为 `default`、`hover`、`pressed`、`disabled` 和 `selected` 的可见图层会导出为对应的皮肤状态 PNG：

```text
ui/default/button/default.png
ui/default/button/hover.png
ui/default/button/pressed.png
```

推荐每个主题维护一份 `assets/ui/<theme>/ui-skin.json`（也支持单控件级 `assets/ui/<theme>/<skin>/ui-skin.json`，按主题集中维护可将同一主题下的所有控件汇总生成为包内的 `ui/<theme>/ui-skin.manifest.json`）：

```text
assets/ui/default/ui-skin.json
```

当 `assets/ui/<theme>/<skin>/` 下存在标准状态 PNG（`default.png` 或 `base.png`，以及 `hover.png`、`pressed.png`、`disabled.png`、`selected.png`）时，导入器会自动推断 `base` 与 `states`；`ui-skin.json` 中只需声明 `slice`（及可选的 `mode`、`fill`、`contentInsets` 或局部资源覆盖）：

```json
{
  "family": "default",
  "skins": {
    "button": {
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

`slice` 在设计上要求显式声明，导入器不会根据图像像素自动推断九宫格边距。磁盘上已存在的 `assets/ui/<theme>/ui-skin.manifest.json` 优先级高于自动生成的输出。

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

Web 渲染使用 CSS `border-image` 搭配 `contentInsets` 内边距绘制；Native wgpu 渲染器与共享场景渲染器（供 Cocos、Godot 与 Unity 共用的 `@quajs/renderer-scene`）则读取同一份 `ui-skin.manifest.json` 投影直接绘制九宫格几何切片并应用 `contentInsets`。悬停（hover）、按下（pressed）、聚焦（focus）、禁用（disabled）与选中（selected）仅作为渲染器本地的临时交互状态，不写入引擎游戏状态。

## PSD 支持边界

当前导入器支持栅格图层、图层组、层级顺序、不透明度、偏移、混合模式和蒙版。文字图层、智能对象和调整图层应在导入前栅格化，或改用已导出的栅格图层表达。运行时图集九宫格以及对 Photoshop 全特性的逐像素复刻不在支持范围内。

所有生成的资源都必须继续走 Quack/QPK 打包流程，不得通过散装运行时资源推送下发生成的 PSD 立绘或 UI 皮肤。
