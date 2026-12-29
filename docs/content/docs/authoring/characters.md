---
title: "角色与演出"
description: "区分角色身份、对话、立绘与出场状态，让人物按作者安排进入画面。"
order: 3
---

## 角色身份与画面表现

`@quajs/character` 提供角色定义、对白、立绘、表情、位置与显隐 API。角色资料可以声明稳定 ID、显示名、别名、头像、默认立绘和表情映射。

角色开口不等于自动登场。旁白、录音、电话与画外音都应由剧本明确决定是否显示人物。编辑器的 [角色面板](/docs/editor/character) 可以索引项目内角色和 sprite manifest。

## 显示一个角色

安装 `@quajs/character` 后，即可在 `.qs` 中直接使用 `@ShowCharacter`、`@SetExpression` 等角色装饰器；配套的立绘或动画运行时插件仍需在引擎启动时通过 `engine.use(...)` 注册。下面示例中的 `'alice/base.svg'` 对应项目里的 `assets/characters/alice/base.svg`（顶层 `characters/` 目录名在资源键中会自动省去）：

```qs
@ShowCharacter('Alice', {
  sprite: 'alice/base.svg',
  position: { x: 960, y: 640 },
  layer: 1
})
Alice: 这次，我想站在离窗户近一点的地方。
```

`x`、`y` 属于逻辑舞台单位，不是浏览器像素。横屏默认舞台为 `1920 × 1080`。立绘原点、缩放与底部对齐应与素材导出约定一起检查，不要只根据一张桌面截图确定手机表现。

## 表情与分层立绘

Sprite manifest 可以组织基础立绘、表情差分、图层与 UI 皮肤。运行时使用清单解析资源，而不是把 PSD 图层信息写进渲染器私有状态。

资源准备和差分命名见 [立绘插件](/docs/plugins/sprite) 与 [PSD 工作流](/docs/guides/psd-sprite-ui-skin)。需要移动、透明度或连续表情切换时，使用 [动画插件](/docs/plugins/animation) 和 [动画编辑器](/docs/editor/animation)。

## 保存、回看与动态资源

角色的位置和显隐状态完全来自引擎投影。由动态资源包提供的表情、头像和立绘，必须保留来源包信息，恢复存档或回放语音时引擎才能提前加载对应的 QPK。不要把只挂在某个 DOM 元素上的临时样式当成角色的真实状态。

TypeScript 完整类型与公开 API 见[角色与对白运行时](/docs/reference/character)及 [`@quajs/character` 源码](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/game/character/src/index.ts)，渲染接线见 [Web](/docs/reference/renderer-web) 或 [Vue](/docs/reference/renderer-vue)。
