---
title: "写下第一幕"
description: "用真实的 QuaScript 文件编写对白，理解旁白、插值和选项，再接入背景与音乐。"
order: 2
---

## 先替换开场文本

打开模板的 `src/game/scenes/opening.qs`，用下面的内容替换原文件。这段脚本不依赖外部图片或音乐，适合先验证对白流程。

```qs
<script lang="ts">
export interface Scope {
  playerName: string
}
</script>

<script setup lang="ts">
const playerName = scope.playerName
</script>

午后的风，翻过还没写完的一页。
小葵: 终于等到你啦，${playerName}。
小葵: 今天，我们来写一个怎样的故事？

- 从一场相遇开始
- 从一个秘密开始

小葵: 那就把第一句话写下来吧。
```

没有角色前缀的正文是旁白。`小葵:` 是角色对白；`Narrator:` 则只是一个名叫 Narrator 的说话者，并不会自动成为无署名旁白。`${...}` 内可以使用合法的 TypeScript 表达式。

模板的场景已经通过 `engine.dialogue(opening, { playerName: 'Player' })` 传入了参数。修改 `playerName` 可以观察插值变化。文件中声明的 `Scope` 是场景对宿主的输入约定。

## 理解上面的选择

没有目标的选项会直接显示给玩家，等待点击选择，把结果记入当前步骤的上下文，然后顺着往下走。上面两个选项故意汇聚到同一句台词，方便先确认输入链路是否通畅。

如果写成 `- 去海边 -> seaside`，`seaside` 会被当成故事节点目标，必须在故事图或 `src/game/bootstrap.ts` 的 `engine.registerStoryTargetResolver(...)` 中提前注册；只写名字不会自动生成目标节点。分支写法见[选择与故事图](/docs/authoring/branching)。

## 添加背景与音乐

模板已经启用背景和音频插件（并自带了 `assets/images/backgrounds/classroom.svg` 示例背景）。把你自己的素材放到 `assets/images/backgrounds/sunset.png` 与 `assets/audio/evening.ogg`（或先用自带的 `'backgrounds/classroom.svg'` 测试背景），再在 `opening.qs` 末尾加上：

```qs
@SetBackground('backgrounds/sunset.png', {
  transition: { type: 'fade', duration: 500 }
})
@PlayBGM('evening.ogg', { loop: true, fadeInMs: 600 })
晚霞停在窗边。小葵把笔推到你面前。
```

资源 ID 使用相对于 `assets/` 下各资源域目录（`assets/images/`、`assets/audio/`、`assets/characters/`、`assets/video/`、`assets/fonts/`）的路径；打包器与开发期 VFS 会自动剥离顶层域目录名，因此不要加 `images/` 或 `audio/` 前缀，也不要填写操作系统的绝对路径。装饰器紧贴正文上方时，会在显示该句文本前先执行演出；如果中间隔了空行，则会拆成独立的动作步骤。

如果把 `@PlayBGM` 放在开场第一句，浏览器可能会在玩家首次点击页面前暂缓播放声音；Web 渲染器会自动将音频挂起，等玩家第一次点击后立即恢复播放，不会报错或中断剧情。

## 接下来检查什么

改完后运行 `pnpm typecheck`，再到预览里把对白和选项走一遍，确认背景图正常加载、点击页面后音乐开始播放、刷新页面后控制台没有资源报错。后续加上存档或章节跳转时，一并验证读档能否恢复到相同的故事状态。

想了解点击推进背后的状态流转可继续阅读[理解引擎的几个概念](/docs/getting-started/concepts)；需要加入角色立绘时，阅读[角色与演出](/docs/authoring/characters)。
