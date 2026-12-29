---
title: "资源工作流"
description: "开发期即时预览原始素材，构建期用 Quack 打包为可校验的 QPK 资源包。"
order: 1
---

## 三种资源阶段

开发期由 Vite VFS 直接映射原始文件，修改后可即时预览。构建期由 Quack 识别资源、提取元数据并输出 QPK / ZIP。运行期由 QuaAssets 按字节读取资源包，各平台适配器负责存储、拉取、解码与渲染句柄。

## 资源目录

```text
assets/
  images/
    backgrounds/
    cg/
  characters/
  audio/
    bgm/
    voice/
    sfx/
  video/
  fonts/
  data/
  app/
```

`images/`、`characters/`、`audio/`、`video/`、`fonts/`、`scripts/` 与 `data/` 是资源类型顶层目录：开发期 VFS 与 Quack 打包器都会按这些顶层目录归类资源，并在生成剧本所用的资源键时自动去掉这一层前缀。例如 `assets/images/backgrounds/station.png` 在 `@SetBackground` 中写作 `'backgrounds/station.png'`，`assets/characters/alice/base.svg` 写作 `'alice/base.svg'`，`assets/audio/bgm/night.ogg` 在 `@PlayBGM` 中写作 `'bgm/night.ogg'`。`assets/app/` 存放 `qua.project.yaml` 引用的应用图标。不要把 `.generated` 中未审核的草稿或本地凭据打入资源包。

## 原始录音音效

将原始录音放在 `assets/` 之外，例如 `sound/raw/`，由 Quack 把电话、收音机、磁带或自定义音效写入游戏播放的文件：

```yaml
# audio.effects.yaml
source: sound/raw
output: assets/audio
files:
  voice/call-*.wav: phone
```

打包前运行 `quack audio process`。原始录音只读取、不修改，各平台播放同一份结果，再次运行时只处理有变化的文件。除内置步骤外，音效还可以调用你自己的 JavaScript / TypeScript 函数或任意外部程序。该命令需要 `ffmpeg`。

全部步骤见 [Quack 参考](/docs/reference/quack#为原始录音添加音效)，也可以在[配音导演台](/docs/editor/authoring#试听并应用录音音效)中边听边选。声音需要在播放过程中变化时，请改用[实时音效](/docs/plugins/audio#实时音效)。

## 平台分工

通用资源数据在核心层以字节形式流转。浏览器相关的 `fetch`、IndexedDB、`Blob` 和对象 URL 集中在 `@quajs/assets-web`；Node 文件读写与压缩工具在 `@quajs/assets-node`；单元测试可使用 `@quajs/assets-memory`；Cocos、Native 以及共享场景目标（Godot / Unity）则分别由 `@quajs/assets-cocos`、`@quajs/assets-native` 和 `@quajs/scene-runtime/assets` 提供实现。

## 常见资源检查

打包前核对文件名大小写、扩展名以及包内 ID 是否与剧本一致；确认字体文件包含目标语言的全部字形；避免使用单张尺寸过大的纹理，防止移动设备内存溢出。音频编码和视频封装格式必须在目标平台上实际播放测试。

预加载能减少等待，但不要把所有对象 URL、解码后的图片或音频句柄一直常驻不释放。一旦投影不再需要某项资源，渲染器就应及时回收对应的实现资源。

## 更新资源与新增内容

更新已有资源包时，走 patch 补丁流程；追加新章节、脚本、插件或新资产能力时，使用并列挂载的 Runtime QPK。不要为 AI 生成的内容另建散装单资源注入通道。

动态挂载依赖当前宿主平台的支持。Godot 与 Unity 目前只接受构建时打入的静态 QPK，内容更新后需要重新生成工程，详情见 [Godot](/docs/platforms/godot) 与 [Unity](/docs/platforms/unity) 平台指南。

接口与构建配置见 [QuaAssets](/docs/reference/assets)、[Quack](/docs/reference/quack) 和 [资源加载场景](/docs/plugins/asset-loading)。
