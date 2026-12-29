# @quajs/pipeline

连接 QuaEngine 逻辑层与渲染层的事件管线，支持异步中间件和可插拔传输层（transport）。

## 特性

- **事件总线架构**：连接逻辑层与渲染层的唯一通信通道
- **Koa 风格中间件**：支持异步洋葱模型中间件链
- **传输层系统**：内置本地进程内传输层，并提供可插拔的 `PipelineTransport` 接口以对接 Worker、WebSocket 或原生宿主桥
- **TypeScript 优先**：提供强类型的事件载荷与上下文对象
- **跨平台**：支持浏览器、Node.js 及嵌入式 JS 运行时
- **监听器管理**：支持通配符订阅和按事件类型注册监听器

## 安装

```bash
npm install @quajs/pipeline
# 或
pnpm add @quajs/pipeline
```

## 快速开始

```typescript
import { Pipeline } from '@quajs/pipeline'

// 创建管线实例
const pipeline = new Pipeline()

// 监听事件
pipeline.on('user:action', (context) => {
  console.log('User action:', context.event.payload)
})

// 发送事件
await pipeline.emit('user:action', { type: 'click', target: 'button' })
```

## 核心概念

### 事件

管线中的每个事件都遵循统一结构：

```typescript
interface PipelineEvent<T = any> {
  type: string // 事件类型标识
  payload: T // 事件数据
  timestamp: number // 事件创建时间戳
  id: string // 唯一事件 ID
}
```

### 上下文

事件会被包装在上下文对象中，依次流经各个中间件：

```typescript
interface PipelineContext<T = any> {
  event: PipelineEvent<T>
  handled: boolean // 标记事件是否已被处理
  stopPropagation: boolean // 阻止后续处理
}
```

## 中间件系统

通过中间件在事件流经管线时进行处理：

### 函数式中间件

```typescript
async function loggingMiddleware(context, next) {
  console.log(`Before: ${context.event.type}`)
  await next()
  console.log(`After: ${context.event.type}`)
}

pipeline.addMiddleware(loggingMiddleware)
```

### 类式中间件

```typescript
import { Middleware } from '@quajs/pipeline'

class ValidationMiddleware extends Middleware {
  constructor() {
    super(['user:action']) // 仅处理指定类型的事件
  }

  async setup(pipeline) {
    // 初始化中间件（在管线初始化阶段调用）
    console.log('Validation middleware initialized')
  }

  async handle(context, next) {
    // 校验事件载荷
    if (!context.event.payload) {
      context.stopPropagation = true
      return
    }

    await next()
    context.handled = true
  }
}

pipeline.addMiddleware(new ValidationMiddleware())
```

## 传输层系统

传输层负责在中间件放行后发布事件。默认传输层为本地实现，直接将事件分发给已注册的监听器。自定义传输层可以将事件通过网络发出、镜像到其他运行时，或自行决定是否在本地分发。

管线始终是唯一的事件总线。传输层本身不持有监听器状态；外部传入的事件需通过 `context.receive()` 注入回管线，从而保证中间件与监听器集中管理。

### 创建传输层

```typescript
import type { PipelineContext, PipelineTransport, PipelineTransportContext } from '@quajs/pipeline'

class MyTransport implements PipelineTransport {
  readonly name = 'my-transport'

  async setup(context: PipelineTransportContext) {
    // 在此处建立连接或分配资源。
  }

  async publish(context: PipelineContext, transport: PipelineTransportContext) {
    // 通过网络发送事件，随后可按需在本地分发。
    console.log(`Sending ${context.event.type} over network`)
    await transport.deliver(context)
  }

  subscribe(type: string) {
    // 可选：通知远端开始转发该事件类型。
  }
}

const pipeline = new Pipeline({
  transport: new MyTransport()
})
```

### 接收外部事件

```typescript
class RemoteTransport implements PipelineTransport {
  readonly name = 'remote'
  private context?: PipelineTransportContext

  setup(context: PipelineTransportContext) {
    this.context = context
  }

  publish(context: PipelineContext) {
    sendToRemote(context.event)
  }

  async onRemoteMessage(message) {
    await this.context?.receive({
      type: message.type,
      payload: message.payload,
      id: message.id,
      timestamp: message.timestamp
    })
  }
}
```

### WebSocket 传输层示例

完整的 WebSocket 传输层实现见 [examples/websocket-plugin.ts](./examples/websocket-plugin.ts)。

## API 参考

### Pipeline 类

#### 构造函数

```typescript
const pipeline = new Pipeline(options)
```

配置项：

- `middlewares?: (MiddlewareFunction | Middleware)[]` - 初始中间件列表
- `plugins?: Plugin[]` - 初始插件列表
- `transport?: PipelineTransport` - 初始事件传输层，默认使用本地分发

#### 方法

**事件管理**

- `emit<T>(type: string, payload: T): Promise<void>` - 发送事件
- `receive<T>(event: PipelineEventInput<T>): Promise<void>` - 注入外部事件，不再触发二次发布
- `on<T>(type: string, listener: EventListener<T>): this` - 注册事件监听器
- `off<T>(type: string, listener: EventListener<T>): this` - 移除事件监听器
- `on<T>('*', listener: EventListener<T>): this` - 监听所有事件

**中间件管理**

- `addMiddleware(middleware: MiddlewareFunction | Middleware): this` - 添加中间件
- `removeMiddleware(middleware: MiddlewareFunction | Middleware): this` - 移除指定的中间件
- `clearMiddlewares(): this` - 清空所有中间件

**插件管理**

- `use(plugin: Plugin): this` - 安装插件

**传输层管理**

- `setTransport(transport: PipelineTransport): this` - 替换当前传输层
- `getTransport(): PipelineTransport` - 获取当前传输层

**工具方法**

- `getEventTypes(): string[]` - 获取所有已注册的事件类型
- `getListenerCount(type: string): number` - 获取指定事件类型的监听器数量
- `removeAllListeners(type?: string): this` - 移除监听器

### Middleware 类

用于实现中间件的抽象基类：

```typescript
abstract class Middleware<T = any> {
  constructor(eventTypes?: string[])
  setup?(pipeline: Pipeline): void | Promise<void>
  abstract handle(context: PipelineContext<T>, next: MiddlewareNext): Promise<void> | void
}
```

### Plugin 类

用于生命周期扩展的抽象基类。插件可以在其中注册中间件，或通过 `pipeline.setTransport(...)` 安装传输层。

```typescript
abstract class Plugin {
  abstract readonly name: string
  abstract setup(pipeline: Pipeline): void | Promise<void>
}
```

事件会等待所有插件完成设置。插件在自身设置期间发出的事件，只等待在它之前安装的插件。

### PipelineTransport 接口

```typescript
interface PipelineTransport {
  readonly name: string
  setup?: (context: PipelineTransportContext) => void | Promise<void>
  publish: <T>(context: PipelineContext<T>, transport: PipelineTransportContext) => void | Promise<void>
  subscribe?: (type: string, context: PipelineTransportContext) => void | Promise<void>
  unsubscribe?: (type: string, context: PipelineTransportContext) => void | Promise<void>
  dispose?: (context: PipelineTransportContext) => void | Promise<void>
}

interface PipelineTransportContext {
  readonly pipeline: Pipeline
  createEvent: <T>(type: string, payload: T, init?: PipelineEventInit) => PipelineEvent<T>
  deliver: <T>(delivery: PipelineEvent<T> | PipelineContext<T>) => Promise<void>
  receive: <T>(event: PipelineEventInput<T>) => Promise<void>
  getEventTypes: () => string[]
  getListenerCount: (type: string) => number
}
```

### LocalPipelineTransport 类

默认的进程内本地传输层（`name = 'local'`），将通过中间件的事件直接分发给当前 `Pipeline` 实例上已注册的监听器。

```typescript
import { LocalPipelineTransport, Pipeline } from '@quajs/pipeline'

const pipeline = new Pipeline({
  transport: new LocalPipelineTransport()
})
```

## 示例

### 基础用法

```typescript
import { Pipeline } from '@quajs/pipeline'

const pipeline = new Pipeline()

// 基础事件监听
pipeline.on('game:start', (context) => {
  console.log('Game started!', context.event.payload)
})

await pipeline.emit('game:start', { level: 1 })
```

### 搭配中间件使用

```typescript
import { Middleware, Pipeline } from '@quajs/pipeline'

class TimingMiddleware extends Middleware {
  async handle(context, next) {
    const start = Date.now()
    await next()
    console.log(`Event ${context.event.type} took ${Date.now() - start}ms`)
  }
}

const pipeline = new Pipeline({
  middlewares: [new TimingMiddleware()]
})
```

### 搭配 WebSocket 传输层使用

```typescript
import { Pipeline } from '@quajs/pipeline'
import { WebSocketTransport } from './examples/websocket-plugin'

const pipeline = new Pipeline({
  transport: new WebSocketTransport('ws://localhost:8080/events')
})

// 事件将通过 WebSocket 传输
await pipeline.emit('player:move', { x: 10, y: 20 })
```

## 错误处理

管线内置了以下错误处理行为：

- 中间件抛出的错误会被捕获并重新抛出
- 监听器错误会被记录日志，不会阻塞其他监听器的执行
- 插件初始化错误会被记录日志，不会阻止管线实例创建
- 传输层初始化错误会被记录日志

## 性能考量

- 在条件允许时异步并行处理事件
- 中间件按洋葱模型顺序执行
- 监听器管理内存占用低，并支持自动清理
- 仅在某事件类型的监听器从无到有或全部移除时，才向传输层发送订阅变更通知

## TypeScript 支持

提供完整的 TypeScript 泛型事件载荷支持：

```typescript
interface GameActionPayload {
  action: 'move' | 'attack' | 'defend'
  target?: string
}

pipeline.on<GameActionPayload>('game:action', (context) => {
  // context.event.payload 具有完整的 GameActionPayload 类型
  console.log(context.event.payload.action)
})

await pipeline.emit<GameActionPayload>('game:action', {
  action: 'move',
  target: 'player2'
})
```

## 运行环境兼容性

`@quajs/pipeline` 为纯平台中立实现，不依赖任何 DOM 或 Node.js 专有 API：

- **浏览器与 Web Worker**：可直接使用默认的 `LocalPipelineTransport`，或接入自定义 `postMessage` / `WebSocket` 传输层
- **Node.js**：可直接运行于构建工具、无头校验器与自动化测试
- **嵌入式 JS 虚拟机**：无需修改即可运行在 Hermes、QuickJS 与 Cocos Creator JSB 运行时中

## 参与贡献

请参阅 [QuaEngine 贡献指南](../../../docs/content/docs/project/contributing.md)。

## 许可证

Apache-2.0，详情请参阅仓库中的 [LICENSE](../../../LICENSE) 和
[LEGAL.md](../../../LEGAL.md)。
