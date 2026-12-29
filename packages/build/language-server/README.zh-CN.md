# @quajs/language-server

面向 QuaScript `.qs` 文件的 Language Server Protocol（LSP）支持。

语言服务器直接复用 `@quajs/script-compiler` 的文档解析逻辑，确保编辑器诊断结果与构建时编译共用同一套语法模型。其提供的能力包括：

- 面向 `<script lang="ts">` 与 `<script setup lang="ts">` 的 `.qs` 结构诊断
- 面向装饰器激活状态及各功能包自有编译期校验规则的编译器语义诊断
- 为模块脚本、`setup` 脚本、`${...}` 插值、选项 `if` 条件以及装饰器参数生成带 Source Map 的虚拟 TypeScript 文档
- 通过 TypeScript 语言服务提供 TypeScript 语义诊断、补全、悬停提示与跳转定义
- 基于与编译器一致的激活装饰器集合，提供装饰器名称补全与悬停提示
- 基于各包本地 `quajs.language` 元数据提供装饰器参数补全
- 基于角色资料 JSON 文件（`assets/characters/characters.json`、`assets/characters/character-profiles.json`、`src/game/characters.json`）、当前文件说话人与 `assets/characters/*` 目录提供角色名称补全
- 基于剧情声明（含剧情树所用的 `@ChapterSelect` 元数据）提供项目/剧情级诊断与补全

特定功能模块的补全建议应由对应的功能包提供，而不是硬编码在核心编译器中。

## 编辑器集成

`@quajs/language-server/editor` 为非 VS Code 宿主导出了可复用的编辑器元数据：

```ts
import {
  quascriptShikiLanguage,
  registerQuaScriptMonacoLanguage,
} from '@quajs/language-server/editor'
```

Monaco 可直接使用其中的 Monarch 分词器与语言配置：

```ts
import { registerQuaScriptMonacoLanguage } from '@quajs/language-server/editor'
import * as monaco from 'monaco-editor'

registerQuaScriptMonacoLanguage(monaco)
```

Shiki 可直接使用兼容 TextMate 的语法定义：

```ts
import { quascriptShikiLanguage } from '@quajs/language-server/editor'
import { createHighlighter } from 'shiki'

const highlighter = await createHighlighter({
  langs: [quascriptShikiLanguage],
  themes: ['github-light'],
})
```

`editor` 子入口刻意不依赖 Monaco 或 Shiki，仅导出 QuaScript 语言 ID、文件扩展名、Monaco 语言配置、Monaco Monarch 词法规则、TextMate/Shiki 语法定义以及共享代码片段。完整的语义工具链能力仍由 LSP 服务器或根包导出的辅助 API 提供。

根包导出的 `analyzeQuaScript` 辅助函数会在返回诊断信息的同时返回 `dialogueHighlights`（在编辑器实时编辑时可调用 `analyzeQuaScript(source, { authoring: true })` 执行轻量级快速分析，跳过完整工程级检查）。根包还导出 `lintQuaScript`（聚合语法解析、代码风格、虚拟 TypeScript 与剧情诊断）、`formatQuaScriptDocumentEdits` 和 `getQuaScriptCodeActions`，用于文档格式化与快速修复。每条高亮记录包含角色标签、说话人源码范围以及来自编译器 AST 的字面量文本范围。所有范围均采用从 0 开始的行/列号与 UTF-16 偏移量，不包含插值表达式及其定界符；旁白、注释与选项不计入对话高亮。宿主负责配色方案以及向各自编辑器坐标体系的转换。

常驻型宿主可以向分析、补全、悬停与跳转定义函数传入 `typescriptSession: new QuaScriptTypeScriptSession()`。该会话会在同一项目的连续请求之间缓存 TypeScript 标准库和依赖的语法树，并同时只维护一个活动虚拟文档。切换工作区或源码索引失效时请释放该会话；未传入会话的辅助调用会自动销毁临时创建的语言服务。分析过程在生成虚拟 TypeScript 文档时也会直接复用已解析的文档。

`checkTypeScriptProject(projectRoot)` 会对实际 `tsconfig` 工程执行不输出产物的类型检查（no-emit check），覆盖未打开 TypeScript 文件中的配置、语法与语义错误，返回包含文件路径与源码范围的诊断列表。宿主应在非 UI 线程调用它，并与单文件 QuaScript 检查结果合并；该函数读取磁盘上已保存的文件，而非编辑器内存缓冲区。

## 插件语言贡献

功能包可以通过包元数据扩展编辑器能力：

```json
{
  "quajs": {
    "language": {
      "decorators": {
        "SetBackground": {
          "args": [
            {
              "name": "asset",
              "assetRoots": ["assets/images"],
              "assetExtensions": [".png", ".webp"]
            },
            {
              "name": "transition",
              "values": ["instant", "fade", "crossfade"]
            }
          ]
        }
      }
    }
  }
}
```

语言服务器仅负责通用的元数据 Schema 与补全管线。资源根目录、静态参数候选值以及角色名称提示均保留在拥有该装饰器的功能包内部。

当前各功能包已通过该机制提供背景资源、剧情图/章节选择元数据、背包道具 ID 与选项、音频参数、画廊/成就条目及其他包自有装饰器的智能提示。

## 工具链配置

语言服务器读取 `quascript.config.json`、`qua.config.json#quascript`、`package.json#quascript` 以及 VS Code 的 `quascript.*` 设置。可通过如下配置将装饰器解析规则与构建时编译保持同步：

```json
{
  "decorators": {
    "autoCollect": false,
    "mappings": {
      "SetBackground": {
        "function": "setBackgroundWithEngine",
        "module": "@quajs/plugin-background"
      }
    }
  }
}
```

`analyzeQuaScript` 还会基于同一份已解析 AST 返回 `previewSteps`：包含原始编译器步骤索引及等待型对话/选项步骤的从 0 开始源码范围。宿主借助它实现“预览到光标位置（preview-to-cursor）”，在编译序列中保留纯动作步骤的索引，同时不会把纯动作步骤当作等待目标暴露给用户。回放与检查点恢复仍由引擎负责。

### 装饰器智能提示

装饰器名称沿用编译器的激活映射解析逻辑，涵盖值导入、自动收集以及显式覆写。补全项包含说明文档和保留 `@` 前缀的源码替换范围；悬停提示展示声明的 DSL 参数及对应的运行时绑定。参数签名提示通过 `getQuaScriptSignatureHelp` 和 LSP `textDocument/signatureHelp` 实现，支持多行调用、未写完的调用以及嵌套表达式。插件参数名称与说明来自 `quajs.language.decorators`；由于编译器降级转换（lowering）可能改写实际调用形式，工具不会自行猜测运行时函数签名。

跳转定义会通过 TypeScript 解析映射后的实现位置，支持重导出（re-export）和 `extraFiles` 草稿文件。独立运行的服务器维护单个 TypeScript 会话，并在配置或文件变更时使其失效。已关闭或被新版本覆盖的文档不会推送过期的诊断信息。

构建完成后，可在仓库根目录执行 `node packages/build/language-server/test/lsp-smoke.mjs`，对实际的 stdio 传输通道、能力协商、补全编辑与文档说明、参数签名、悬停提示以及跳转定义进行冒烟验证。
