# QuaScript VS Code 扩展

面向 QuaScript `.qs` 文件的 VS Code 扩展包。

在 VS Code 的扩展面板中搜索 [`quajs.quascript`](https://marketplace.visualstudio.com/items?itemName=quajs.quascript)，或运行 `code --install-extension quajs.quascript`。

该扩展提供以下能力：

- `.qs` 语言注册
- 覆盖对话、选项、装饰器、TypeScript 脚本块以及 `${...}` TypeScript 表达式的 TextMate 语法高亮
- QuaScript 代码片段
- 内置 LSP 客户端与语言服务器，提供 Lint 诊断、格式化、代码补全、悬停提示、跳转定义与快速修复
- 五个 QuaEngine 项目检查视图：**Story Tree**（含由 `@ChapterSelect` 标记的可选章节节点）、**QPK Explorer**、**Asset Lineage**、**Story Point Inspector** 与 **Package Health**
- 项目检查与工作区命令，支持刷新项目分析、跳转剧情节点、检查 QPK 资源包与资源血缘、执行 `QuaScript: Fix All Auto-fixable Problems` 以及执行 `QuaScript: Restart Language Server`

独立 `.qs` 文件采用 TypeScript 优先设计：在 `<script lang="ts">` 中编写导入与类型定义，在 `<script setup lang="ts">` 中编写工厂函数局部绑定。

装饰器参数补全由已安装的 Qua 功能包通过 `package.json#quajs.language` 提供，由各个功能包自行维护对应的资源路径和参数候选值。

安装对应功能包或显式配置映射后，当前可用的包自有装饰器元数据覆盖剧情图、章节选择、背景、动画、音频、回看、画廊、成就、背包、UI 表面（ui-surface）、Live2D（live2d）、Spine（spine）、角色及角色动画装饰器。

## Lint 检查与格式化

VS Code「问题（Problems）」面板中显示的诊断信息即 QuaScript Lint 检查结果，涵盖解析器/文档诊断、虚拟 TypeScript 诊断、剧情/项目诊断以及代码风格诊断。每条诊断都提供稳定的 `code` 和 `source`，例如来自 `quascript/style` 的 `QS_STYLE_TRAILING_WHITESPACE`，或来自 `quascript/typescript` 的 `TS_2339`。

语言服务器同时提供「格式化文档（Format Document）」能力。如需保存时自动格式化，可添加以下配置：

```json
{
  "[quascript]": {
    "editor.formatOnSave": true
  }
}
```

格式化工具刻意采用保守策略：逐字节保留 `<script lang="ts">` 与 `<script setup lang="ts">` 中的代码内容，清除 DSL 行尾空白、合并多余空行、让装饰器紧贴目标语句，同时保持选项/装饰器参数及 TypeScript 表达式原样不变。

针对安全的风格类问题提供快速修复（Quick Fix）：

- 删除行尾空白
- 合并多余空行
- 将装饰器紧贴目标语句
- 在文件末尾插入换行符

执行命令 `QuaScript: Fix All Auto-fixable Problems` 可对当前活动文档运行 `source.fixAll.quascript`。修改本地工作区依赖的构建产物后，可执行 `QuaScript: Restart Language Server` 重启语言服务器。

## CLI 与 CI

`@quajs/script-compiler` 提供的 `qua-script` CLI 支持 Lint 检查与格式化命令：

```bash
qua-script lint "src/**/*.qs"
qua-script lint "src/**/*.qs" --json --max-warnings 0
qua-script lint "src/**/*.qs" --fix
qua-script format "src/**/*.qs" --check
qua-script format "src/**/*.qs" --write
```

编译文件请使用显式子命令形式：`qua-script compile scene.qs`。

## 配置

QuaScript 工具链按优先级从以下首个命中的配置源读取设置：

1. `quascript.config.json`
2. `qua.config.json` 中的 `quascript` 字段
3. `package.json` 中的 `quascript` 字段

示例：

```json
{
  "decorators": {
    "autoCollect": true,
    "mappings": {
      "SetBackground": {
        "function": "setBackgroundWithEngine",
        "module": "@quajs/plugin-background"
      }
    }
  },
  "lint": {
    "rules": {
      "QS_STYLE_TRAILING_WHITESPACE": "error",
      "QS_STYLE_MULTIPLE_BLANK_LINES": "warning",
      "QS_STYLE_DECORATOR_SPACING": "warning",
      "QS_STYLE_FINAL_NEWLINE": "warning"
    }
  },
  "format": {
    "maxBlankLines": 1,
    "insertFinalNewline": true
  },
  "files": {
    "include": ["src/**/*.qs"],
    "exclude": ["node_modules/**", "dist/**", ".git/**", ".qua/**", "coverage/**"]
  }
}
```

同样的配置项也可以在 VS Code 设置中通过 `quascript.decorators.*`、`quascript.lint.*`、`quascript.format.*` 和 `quascript.files.*` 进行调整。未显式配置时，`quascript.files.include` 默认值为 `["**/*.qs"]`（上例中收窄为 `["src/**/*.qs"]`）。

## 打包

```bash
pnpm --filter quascript vscode:package
```

该命令会构建 Node.js 扩展客户端和独立语言服务器 `server/server.cjs`。构建时会启动打包后的服务器，验证补全、签名提示、悬停和定义跳转，然后在 `dist/` 下生成 VSIX 安装包。

维护者用 [GitHub Actions](https://github.com/QuaDevTeam/QuaEngine/actions/workflows/vscode-publish.yml) 通过 OIDC 把 GitHub Release 中已核验的 VSIX 发布到 Visual Studio Marketplace。
