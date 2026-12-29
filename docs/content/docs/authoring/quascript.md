---
title: "QuaScript 写作基础"
description: "模块、旁白、插值、装饰器与类型化 Scope 的实用规则。"
order: 1
---

## 独立剧本模块

`.qs` 文件会编译为默认导出的工厂函数，接收 `Scope` 并返回一组故事步骤。顶层 `<script lang="ts">` 用于导入依赖和声明类型；`<script setup lang="ts">` 在每次生成步骤时执行。

```qs
<script lang="ts">
export interface Scope {
  playerName: string
  letters: number
}
</script>

<script setup lang="ts">
const name = scope.playerName
</script>

桌面上还有 ${scope.letters} 封没寄出的信。
小葵: ${name}，要一起把它们送出去吗？
```

每个文件最多包含一个 `<script lang="ts">` 和一个 `<script setup lang="ts">`。不要把通用循环或完整业务流程当作新的剧本语法；复杂逻辑通过 TypeScript 宿主、作用域和辅助函数组织。

## 对白与旁白

`角色名: 台词` 表示角色对白，角色名可以直接使用中文；不带冒号前缀的文本则是旁白。角色开口说话不等于自动登场，比如电话那头的人物可以只有台词而不显示立绘。

`${expression}` 支持任意非空且括号配对的 TypeScript 表达式。外部传入的字段通过 `scope.字段名` 读取；在 `<script setup>` 中声明的局部变量则可以直接按变量名引用。

## 装饰器的顺序

```qs
@SetBackground('backgrounds/station.png')
@PlayBGM('bgm/station.ogg', { loop: true })
窗边的收音机终于亮了。
```

连续的装饰器会附着在紧随其后的台词上，在台词显示前依次执行。中间一旦空行，附着关系就会断开，变成一个独立的动作步骤，编辑器的可视化表单也遵循同一规则。要撤掉背景需要显式写 `@ClearBackground()`；不写背景装饰器则默认沿用上一幕的背景。

安装背景、音频、动画等功能插件包后，编译器、Vite 与语言服务默认会自动识别它们提供的装饰器，无需在每个 `.qs` 文件里手动导入。不过编译期识别不代表运行时已启用——初始化引擎时，仍需调用 `engine.use(new Plugin())` 注册对应的运行时插件。若项目关闭了装饰器自动收集，或需要自定义装饰器映射，请参阅文末的插件与编译器参考。

## 选择、目标与场景导航

```qs
- 把信寄出去 -> post-office
- 暂时收好
```

第一个选项要求存在名为 `post-office` 的节点；第二个没有目标，会记录选择后继续。目标还可以指向标签、场景、脚本或运行期包。条件、禁用原因和缩略图可以使用 `@Choice(...)` 的结构化参数。

如果需要在剧本中临时压入或切换已注册的独立场景（例如开场影片、标题画面或可返回的过场小游戏），可以直接使用内置的可恢复场景导航装饰器：

```qs
@PushScene(scene('mini-game'), { presentation: 'overlay' })
@PopScene()
@GotoScene(scene('title'))
```

这些导航装饰器与引擎的 `pushScene`、`popScene` 和 `gotoScene` 保持一致，在存读档与场景恢复时自动维护场景栈；配合启动与加载编排的完整写法见 [资源加载与启动场景](/docs/plugins/asset-loading)。

## 编辑与检查

推荐在 QuaEngine Editor 或 VS Code 扩展中编辑，获得诊断、补全、悬浮提示与定义跳转。出现编译错误时先修复最早的语法问题，再检查装饰器目录与项目配置。

语法细节、编译器配置和 TypeScript 宿主示例见 [QuaScript 参考](/docs/reference/quascript) 与 [插件与装饰器 API](/docs/reference/api/plugins)。
