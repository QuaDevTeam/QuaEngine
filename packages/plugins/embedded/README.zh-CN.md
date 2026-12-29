# @quajs/plugin-embedded

用于导出模块的引擎侧剧情会话参数与终态结果管理插件。根入口及协议/会话子入口均保持平台无关；`./web` 仅包含 iframe 传输层与父页面生命周期辅助函数。`@quajs/pipeline` 依然是唯一的引擎内通信通道。

## 导出与引导启动

使用 `quack project build --target web|godot|cocos|unity --embedded --all` 导出模块。Web 构建需要配置 `targets.web.build.embeddedEntry` 以及显式的 HTTP(S) `embeddedOrigins`，其余目标则沿用常规的 `build.entry`。每个引导工厂返回 `{ engine, destroy }`，并可按需提供 `onEmbeddedOpen` 和 `beforeEmbeddedResult` 钩子：

```ts
export async function bootstrap(services) {
  const engine = await createProjectEngine(services) // 项目侧的引擎工厂函数
  return {
    engine,
    async onEmbeddedOpen(story) {
      const value = await runProjectStory(engine, story.parameters)
      await story.complete(value)
    },
    async beforeEmbeddedResult(outcome) {
      await engine.saveToSlot('embedded', {}, { preview: { mode: 'disabled' } })
    },
    async destroy() { await engine.destroy() },
  }
}
```

`services.embedding` 与 `onEmbeddedOpen` 收到的 `story` 上下文均提供 `sessionId`、深拷贝后的 `parameters` 对象，以及 `complete(value)`、`cancel(reason)` 和 `fail(error)` 方法。`onEmbeddedOpen` 在渲染器就绪后运行，不会阻塞宿主获取会话句柄。在引擎代码内部，也可以通过 `engine.getPluginById('@quajs/plugin-embedded')` 访问该插件，或通过管线发送 `embedded/complete`（`{ sessionId, value }`）与 `embedded/cancel`（`{ sessionId }`）事件。本插件不新增 QuaScript 装饰器，渲染器也不持有会话结果。

## 结果与生命周期

`EmbeddedSessionPlugin` 会在引擎持有的插件投影中记录 `active`、`settling`、终态以及会话参数。调用 `complete`、`cancel` 或 `fail` 会落定唯一的终态结果（以最先调用者为准）。`beforeEmbeddedResult` 会在结果投递前执行并等待完成；若持久化失败，结果会转为错误码 `PERSISTENCE_FAILED` 的 `error`。每个会话只投递一次结果，随后按顺序销毁渲染器、应用实例、资源与原生资源，最后才发出 `closed` 事件。父工程的页面跳转和奖励发放应留在模块外部处理，并在跨会话、重放与读档场景下保持幂等。

v1 协议（`qua-embedded`）仅接受 `open` 和 `cancel` 两类请求消息。`open` 携带 `sessionId`、安全的相对路径 `storageNamespace` 和 `parameters`。响应消息包括 `ready`、`result`、`error` 和 `closed`；终态结果分为 `completed`（含 `value`）、`cancelled`（含 `reason`）或 `error`（含 `code`、`message`）。JSON 输入限制在 24 层深度和 64 KiB 体积上限以内，并会拒绝循环引用、getter、原型链键、非有限数值及非 JSON 对象。协议不暴露 eval、文件系统路径、原始 store 写入、动态模块激活或散装资源推送；导出产物仅包含经过身份与哈希校验的静态 QPK 资源包。

读档、跳转和回滚会将当前活跃会话租约重新绑定到宿主本次传入的 `sessionId` 和参数，而不会重放上一次宿主会话的结果。应用层仍应校验读取出的存档状态是否与当前任务或业务请求匹配。

## Web 父页面集成

```ts
import { mountEmbeddedFrame } from './export/client.js'

const story = mountEmbeddedFrame({ container, url, sessionId, storageNamespace, parameters })
await story.ready
const outcome = await story.result
await story.closed
// 或者调用 await story.destroy() 请求取消并等待资源清理完成。
```

子页面会校验精确配置的父页面 origin 与 `event.source`；父页面则校验子页面 origin、`event.source` 和 `sessionId`。每个 iframe 都运行在独立的 JS realm 中。如果剧情在 `ready` 之前就已结束，`ready` Promise 会 reject，而 `result` 仍会 resolve 为对应的终态结果。同源部署场景仍需按账号隔离 `storageNamespace`。请务必在目标部署环境中验证来源策略、媒体自动播放权限、可见性、样式及 CSP 配置。根包入口不引入任何 DOM 全局对象。

## 原生与 Creator 宿主适配

- **Godot**：设置 `storage_namespace`，调用 `open_story(sessionId, Dictionary)` 或 `cancel_story()`，并连接 `story_message`、`story_result` 和 `module_closed` 信号。
- **Unity UPM**：设置 `autoStart = false`、`contentPrefix` 和 `storageNamespace`，调用 `OpenStory(sessionId, parametersJson)` 或 `CancelStory()`，并订阅 `StoryMessage`、`StoryResult` 和 `Closed` 事件。消息会在原生 VM 回调之外派发（Unity Editor、Player 与 C# 编译仍有待实际环境验证）。
- **Creator**：调用 `start(parent, { request, input, layout, onMessage })` 获取 `{ engine, result, cancel, destroy }`，由调用方传入限定在当前容器内的输入事件、布局尺寸以及父工程原生媒体接入。单个 JS realm 同一时间只能托管一个活跃会话，重新打开前必须等待 `destroy()` 完成。

## 验证

在 `@quajs/plugin-embedded`、`@quajs/quack`、`@quajs/renderer-scene` 及各目标宿主包中运行构建、类型检查和测试。Rust 的 `cargo fmt`/`test`/`clippy` 以及 protocol-smoke 示例覆盖真实的原生插件运行路径；浏览器、Godot 和 Creator Web 测试夹具用于验证父子边界（仅记录绘制指令的桥接替身测试不能替代真实的 Unity C# 编译、Player/IL2CPP 构建或真机验证）。完整集成流程参见[把导出产物嵌入父工程](../../../docs/content/docs/guides/exported-module.md)。
