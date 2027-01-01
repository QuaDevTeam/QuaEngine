# @quajs/generative

QuaEngine 标准化的生成式 Runtime QPK 编排、离线验证与版本迁移服务包。它基于 **ACP（Agent Client Protocol）** 与 **MCP（Model Context Protocol）** 对接外部 AI 编程代理（如 Claude Code、Codex、OpenCode、Gemini CLI 等），不自建 Agent Harness，同时允许宿主项目通过钩子注入项目特有上下文、资源生成器和领域校验规则。

该包既可运行在服务端，也可配合 `disclosurePolicy: 'player-safe'` 和零源码披露的 `host-sdk.json` 运行在玩家本地设备上。

## 核心组件

| 导出符号                                   | 职责                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extractGenerativeContext`                 | 提取当前引擎上下文快照（Host SDK 类型定义、已挂载包契约、作用域、玩家可见进度前沿、禁用目标与故障记录），受 `disclosurePolicy` 约束                           |
| `verifyDraftInMemory`                      | 5 阶段内存验证管线（静态 TS 类型检查、QSS 与 Quack 增量/Native 校验、运行全部脚本与场景的无头隔离 QuaEngine Dry-Run、wgpu 表面校验、存档/读档/回退/迁移测试） |
| `validateUiSurfaceForWgpu`                 | 校验编译后的 `NativeUiSurfaceProjection` 是否满足 wgpu 节点与表面键规范                                                                                       |
| `QuaGenerativeMcpServer`                   | 标准 JSON-RPC 2.0 MCP Server（支持 stdio ndjson 流或进程内 `handleRequest`）                                                                                  |
| `AcpJsonRpcClient`                         | ACP JSON-RPC 2.0 客户端（`initialize`、`session/new`、`session/prompt`、`session/cancel`、权限请求与受限 `fs/*` 回调）                                        |
| `AcpResponseError` / `AcpTurnTimeoutError` | ACP 协议错误响应与单轮提示超时的强类型异常类                                                                                                                  |
| `createScopedWorkspaceFsGatekeeper`        | 将 ACP 代理的文件读写限制在单次草稿工作区，阻止路径穿越、符号链接逃逸与密钥/游戏源码读取                                                                      |
| `createLocalDeviceP384Signer`              | 玩家侧本地设备 ECDSA P-384 + SHA-384 签名器                                                                                                                   |
| `createRemoteAttestationSigner`            | 服务端/远程证明接口签名器（发送草案校验摘要换取 P-384 签名）                                                                                                  |
| `createAcpGenerativeOrchestrator`          | 端到端编排器，提供 `generatePackage`、`migrateRuntimePackage` 与按依赖 DAG 拓扑排序的 `migratePackageGraph`                                                   |

Dry-run 在独立的 QuickJS WebAssembly 虚拟机中运行无头引擎和草稿模块。文件系统、网络访问、项目验证回调和签名密钥由宿主保管。wgpu 检查针对 Native 投影数据，并会拒绝仅能在浏览器中打开的 `FilePicker`（`unsupported-file-picker`）。

- **限制**：每个单元（一次激活、一个界面或一个脚本步骤）最多运行五秒，总计最多 60 秒。堆上限为 96 MiB 加上相关资源包总大小的五倍。媒体哈希由宿主计算，大文件不会耗尽时限。
- **剧情**：逐步运行每个已声明的脚本，每个选项和每个语言变体各运行一次，并进入每个已声明的场景。崩溃、语法错误和被引擎拒绝的调用都是错误：`script-load-failed`、`script-failed`、`scene-failed`。
- **导入**：`missing-relative-import` 与 `undeclared-module` 是错误。在 Host SDK 或 `extraAmbientDts` 中通过 `declare module` 声明的模块，以及 Host SDK 装饰器所在的模块，均视为已声明。
- **回调**：每个 UI 回调运行一次，并收到渲染器会发送的数据，例如文本框的 `metadata.value` 和复选框的 `metadata.checked`。已禁用节点的回调会跳过。
- **警告**：Dry-run 会用桩替代宿主模块，也不包含游戏本体。无法检查的内容以 `story-wait-unverified`、`story-host-value-unverified` 和 `story-target-unverified` 报告，请在游戏中测试这些路径。

脚本或场景需要游戏传入数据时，向 `verifyDraftInMemory` 或 `generatePackage` 传入 `storyInputs`（`{ scripts, scenes }`，以清单 ID 为键）。结果中的 `scriptsTested` 与 `scenesTested` 列出已运行的内容。

## 公开 MCP 工具

`QUA_MCP_TOOL_DEFINITIONS` 声明了 4 个面向 ACP Agent 的标准 MCP 工具：

1. `qua_inspect_context`：按需查看经过 `disclosurePolicy` 过滤的上下文（`hostSdk`、`mountedPackages`、`activeScopes`、`playerProgressFrontier`、`disabledTargets`、`faultedPackages`）。
2. `qua_validate_draft`：在内存中对当前包草案执行完整 5 阶段验证并返回结构化 `DraftDiagnostic[]` 错误列表供 Agent 自我修复。
3. `qua_generate_asset`：调用宿主项目注入的 `ProjectAssetGenerator` 生成图片、音频、角色、字体或数据素材。素材会自动加入 Agent 随后校验或定稿的包，草稿中路径相同的文件会替换它。
4. `qua_finalize_package`：执行最终验证、通过 `PackageSigner` 完成 P-384 签名并产出可挂载的 QPK 二进制缓冲区。

## 零源码披露与双模式签名

在玩家侧本地生成内容时，不应暴露游戏源码、未解锁剧情或内部脚本：

- 使用 `@quajs/quack` 的 `buildHostSdkArtifact` 在构建期生成公开的 `host-sdk.json`（只包含公共 API `.d.ts`、已注册 Host Actions、公开作用域 Schema、UI Slot 名称与非剧透素材目录）。
- 调用 `extractGenerativeContext` 或编排器时传入 `disclosurePolicy: 'player-safe'`：
  - 只暴露 `hostSdk` 公开契约、`playerProgressFrontier`（`currentSceneId`、`currentStepId`、`visitedStoryNodeIds` 与 `locale`）及已挂载包的公开 `contract`；
  - 过滤私有作用域、内部项目路径与未解锁剧情。
- 签名方式按部署形态二选一：
  - **本地设备签名**：`createLocalDeviceP384Signer({ keyId, privateKey })`，配合客户端信任策略将设备公钥标记为 `trustLevel: 'sandboxed'` 或 `'trusted'`。
  - **远程签名服务**：`createRemoteAttestationSigner({ keyId, attestAndSign })`，本地生成并校验后将摘要提交到发行方签发 P-384 签名。

## 快速示例

```ts
import {
  createAcpGenerativeOrchestrator,
  createLocalDeviceP384Signer,
} from '@quajs/generative'
import { generateP384KeyPair } from '@quajs/quack'

const keys = generateP384KeyPair()
const orchestrator = createAcpGenerativeOrchestrator({
  createAcpTransport: openProjectAgentTransport,
  hostSdk,
  disclosurePolicy: 'player-safe',
  signer: createLocalDeviceP384Signer({
    keyId: 'local-device-1',
    privateKey: keys.privateKeyPem,
  }),
  contributors: [myWorldLoreContributor],
  assetGenerator: myProjectAssetGenerator,
  validationHooks: [myBalanceCheckHook],
})

const generated = await orchestrator.generatePackage({
  packageId: 'gen-sidequest-harbor',
  version: '1.0.0',
  goal: '在港口夜晚加入一位占卜师支线与独立占卜弹窗 UI',
  engine,
})

if (!generated.ok || !generated.buffer)
  throw new Error(JSON.stringify(generated.diagnostics))
await engine.loadRuntimePackageFromBytes(generated.buffer, 'harbor.qpk', { activate: true })
```

## Agent 会话

Agent 出错时，`generatePackage` 以 `ok: false` 返回结果。对应诊断的阶段为 `agent`，代码为以下之一：

- `agent-timeout`：单轮运行超过 `turnTimeoutMs`，默认 30 分钟，设为 `0` 则不限时。此时 Agent 会收到 `session/cancel`，并有十秒收尾时间，期间完成的工作仍然有效。
- `agent-failed`：Agent 已退出，或返回了错误。
- `agent-stopped`：本轮提前结束，例如 `max_tokens` 或 `refusal`。

如果 Agent 此前已完成定稿，结果仍为 `ok: true`，上述问题降为警告。宿主自身代码（例如 `createAcpTransport` 或签名器）抛出的错误仍会使调用被拒绝。

- **关闭**：Agent 以子进程运行时，传输层的 `close` 应在进程退出后再完成。Agent 停止后，草稿工作区会被删除。如果 Agent 可能仍在写入，目录会保留，结果中附带 `workspace-kept` 警告，并由 `workspaceRoot` 给出路径。
- **权限**：除非 `onPermissionRequest` 返回要选择的 `optionId`，否则 `session/request_permission` 一律拒绝。Agent 对操作的描述未经验证。该机制只回应主动询问的 Agent，并不能隔离 Agent 进程。
- **由宿主决定的字段**：包名、版本、构建号、`priority` 与 `hermesAot`（面向 Native 目标时自动启用，将生成的脚本编译为 Hermes `.hbc` 字节码）均取自请求，源码快照始终包含在内，Agent 无法在草稿中更改。

## 引擎升级后的批量包迁移

当游戏本体或引擎升级导致旧版动态包不兼容（进入 `incompatible-suspended`）时，利用包内保存的 `sourceSnapshot`（`data/<pkg>/source-snapshot.json`）与新版本 `hostSdk`，按依赖拓扑顺序批量迁移并原地热升级：

```ts
const report = await orchestrator.migratePackageGraph(suspendedPackages, {
  targetHostSdk: nextHostSdk,
  engine,
})

if (!report.ok)
  throw new Error(JSON.stringify(report.results[report.failedPackageId!]?.diagnostics))
for (const packageId of report.order) {
  const { buffer } = report.results[packageId]
  if (buffer)
    await engine.upgradeRuntimePackage(packageId, buffer)
}
```

新版本保留代码和样式表以外的全部资源，包括 `data/` 下的文件，除非 Agent 写入了路径相同的文件。`priority`、`contentMode` 和 `activationMode` 也沿用旧版本。

迁移验证阶段会自动加载旧包、填充旧版作用域状态，在无头目标版本引擎上执行 `upgradeRuntimePackage` 并验证原有作用域与 UI 恢复无损。
