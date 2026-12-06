---
title: "参与共建"
description: "从源码构建 QuaEngine、遵守架构边界并提交可复现 Issue 或 PR 的工作流说明。"
order: 2
---

## 从源码工作

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm --dir packages/quaui install --frozen-lockfile
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run lint
```

日常改动时用 `--filter` 只运行受影响的包，不必每次都重新构建整个仓库。注意区分不同测试的覆盖边界：mock 单元测试、浏览器测试、GPU 离屏读回与真实物理窗口测试验证的问题各不相同，不能互相替代。

升级第三方依赖时请遵循 [第三方依赖维护](/docs/project/dependencies)，用 `pnpm deps:report` 检查工作区依赖状态；涉及平台 SDK 版本变动时，记得同步更新 [宿主版本与兼容性](/docs/platforms/compatibility)。

## 架构约定

游戏逻辑和权威状态由 engine 与 store 持有，模块间通信统一走 `@quajs/pipeline`；非核心能力通过插件扩展；通用核心不能依赖 DOM、`Blob` 或平台特定存储；动态内容以 QPK 包形式交付，且每次打包只激活当前所选平台的核心。

开始修改前，请先阅读仓库根目录的 [AGENTS.md](https://github.com/QuaDevTeam/QuaEngine/blob/main/AGENTS.md) 和对应包的 README。修改面向用户的特性时，请在同一次改动中同步更新对应的 skill 和中英文文档。

## 提交规范

提交 Issue 或 PR 时，请写清楚实际遇到的问题、改动后的行为、已执行的验证命令，以及尚未覆盖的测试范围。同时附上最小复现工程、具体平台与版本信息，不要提交敏感日志或未授权的私有素材。

Editor 源码采用 MPL-2.0 协议，提交编辑器改动前请先阅读其[贡献约定](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/editor/CONTRIBUTING.md)。如果只是修改文档，直接编辑 `docs/content/` 下的源文件，或修改对应的包 README 与 `.zh-CN.md` 译文，不要编辑 `.generated` 目录。
