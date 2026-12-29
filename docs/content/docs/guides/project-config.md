---
title: "统一项目配置"
description: "在 qua.project.yaml 中声明游戏身份、图标以及 Web、Cocos、Godot、Unity 和 Native 目标。"
order: 2
---

## 一个项目，一份入口

根目录使用 `qua.project.yaml`、`qua.project.yml` 或 `qua.project.json` 中的一份。自动发现时多个文件同时存在会产生歧义，必须移除重复配置或显式指定路径。

下面是 Vue 模板使用的基础结构，配置里的图标文件必须实际存在。

```yaml
schemaVersion: 1
name: My Story
bundleId: com.example.my-story
version: 0.1.0
home:
  title: 我的第一篇故事
  shortName: My Story
  lang: zh-CN
  themeColor: '#fffaf6'
  backgroundColor: '#fffaf6'
icons:
  source: assets/app/icon.png
  favicon: assets/app/favicon.png
targets:
  web:
    enabled: true
    layout: landscape
    devices:
      desktop: true
      pad: true
      phone: true
    pwa:
      enabled: false
```

## 由构建工具解析

配置文件由 `@quajs/quack/project` 读取、规范化和校验。在 Vite 中，可以通过 `virtual:qua-project` 导入 `quaProject` 与 `quaWebRuntime`。引擎本身只接收规范化后的项目元数据和逻辑舞台配置，不直接解析 YAML，也不依赖任何浏览器 API。

```bash
pnpm run project:validate
pnpm run project:doctor
```

这两条命令由默认游戏模板提供。`project:doctor` 会检查图标、设备支持、PWA、Cocos、Godot、Unity 与 Native 的配置问题。

## 图标与身份

`bundleId` 应保持稳定，并使用你自己的域名命名空间。正式发布前，把模板自带的开发占位图标换成自己的作品图标，并同步检查 HTML favicon、Web manifest 以及原生应用的打包路径，不要只换了 README 封面却遗漏应用图标。

## Cocos、Godot、Unity 与 Native 目标

在 `targets` 中显式开启需要发布的平台。对于 Native 目标，`qua.project.yaml` 中的 `targets.native.platforms` 接受 `macos`、`windows`、`linux`、`ios` 与 `android`（配置了 `ios` 时，CLI 构建阶段可额外传入 `--platform ios-simulator`）；构建平台、debug/release 模式、版本号与 `buildNumber` 共同决定输出目录，通过 `targets.native.build.startupAssets` 可以区分首屏启动包与按需加载的验证包。已有 release 清单时，构建工具会拒绝用不同产物原地覆盖。

Cocos 配置需要提供 `creatorVersion`、`projectDir`、`platforms` 和 `build.entry`，其中业务入口导出 `bootstrap(services)`。注意区分两条命令：`quack project sync --target cocos` 只更新平台配置和图标，而 `quack project build --target cocos --all` 才会生成可独立打开的完整 Creator 工作区。Hybrid 媒体、静态资源与 Demo 配置详见[Cocos 与 Creator 工作区](/docs/platforms/cocos)。

Godot 配置写在 `targets.godot` 下，至少需要指定 `build.entry`；可按需配置 `projectDir`、`layout`、`build.viteConfig`、`build.profile`（`debug` 或 `release`）、[`build.jsEngine`](/docs/platforms/godot#选择-javascript-引擎)（默认 `hermes`，也可选 `quickjs`）以及 `assetTarget`。执行 `quack project build --target godot --all` 会生成本机 GDExtension、编译后的游戏程序、QPK 资源和完整 Godot 工程。该目标使用独立的 `godot-core-resolver`，目前仅支持构建时静态 QPK，详细配置和前提条件见[Godot 独立项目](/docs/platforms/godot)。

Unity 配置写在 `targets.unity` 下，需提供 `build.entry`，`editorVersion`（`6000.3.NfN`）为可选项（默认 `6000.3.28f1`），同样支持 `build.jsEngine`；执行 `quack project build --target unity --all` 会生成独立工程与本地 UPM 嵌入包，详见[Unity 适配与嵌入](/docs/platforms/unity)。

完整字段与构建 API 见[Quack 参考](/docs/reference/quack)与[编译、打包与工具链 API](/docs/reference/api/tooling)，目标原则见[平台概览](/docs/platforms)。
