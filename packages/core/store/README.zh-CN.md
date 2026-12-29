# @quajs/store

TypeScript 优先的状态管理库，支持可插拔存储后端和中间件机制。

## 特性

- **类 Redux 架构**：在模块化 Store 中组织 state、mutations、actions 和 getters
- **可插拔存储后端**：内置内存后端，支持注入 `@quajs/store-web`、`@quajs/store-node`、`@quajs/store-cocos`、`@quajs/store-native` 等平台适配器或自定义实现
- **中间件机制**：提供读写拦截钩子，可用于加密、压缩、日志记录与数据校验
- **快照系统**：支持保存和恢复单个、指定范围或整个应用的 Store 快照
- **TypeScript 优先**：为状态、mutation 和序列化钩子提供完整类型定义
- **多 Store 管理**：支持注册和协同管理多个命名 Store
- **平台无关核心**：根据注入的后端不同，可运行于浏览器、Node.js 及嵌入式 JS 运行时

## 安装

```bash
npm install @quajs/store
# 或
pnpm add @quajs/store
```

## 快速开始

### 创建基础 Store

```typescript
import { createStore } from '@quajs/store'

const gameStore = createStore({
  name: 'gameState',
  state: {
    playerName: '',
    level: 1,
    score: 0
  },
  mutations: {
    setPlayerName: (state, name: string) => {
      state.playerName = name
    },
    levelUp: (state) => {
      state.level += 1
    },
    addScore: (state, points: number) => {
      state.score += points
    }
  },
  actions: {
    async startNewGame({ commit }, playerName: string) {
      commit('setPlayerName', playerName)
      commit('levelUp')
      // 异步操作（如接口请求）可以放在这里
    }
  },
  getters: {
    playerInfo: state => `${state.playerName} - Level ${state.level}`,
    isHighScore: state => state.score > 10000
  }
})

// 使用 Store
gameStore.commit('setPlayerName', 'Alice')
await gameStore.dispatch('startNewGame', 'Bob')
const playerInfo = gameStore.getters.playerInfo // "Bob - Level 2"
```

## 存储后端

### 默认内存后端

默认情况下，Store 快照和存档槽使用平台无关的内存后端，从而避免 `@quajs/store` 依赖 Web API。需要持久化存档的应用必须注入对应的存储后端。

```typescript
const store = createStore({
  name: 'myStore',
  state: { data: 'kept in memory unless storage is configured' }
})
```

### Web IndexedDB 后端

浏览器端持久化能力位于 Web 适配器包中，通过同一套存储契约注入：

```typescript
import { configureStorage } from '@quajs/store'
import { createWebStoreStorage } from '@quajs/store-web'

configureStorage(createWebStoreStorage({ dbName: 'MyGameSaves' }))
```

### Node .quastore 文件后端

Node 端持久化能力位于 `@quajs/store-node`。它会将数据写入二进制 `.quastore` 文件，并默认使用用户提供的密钥进行加密。

```typescript
import { configureStorage } from '@quajs/store'
import { createNodeStoreStorage } from '@quajs/store-node'

configureStorage(createNodeStoreStorage({
  rootDir: './saves',
  encryption: {
    key: process.env.QUASTORE_KEY
  }
}))
```

如果未传入 `encryption.key`，后端会读取环境变量 `QUASTORE_KEY`。仅在开发环境下需要写入明文 `.quastore` 文件时，可传入 `encryption: false`。

### 自定义存储后端

你也可以显式指定其他存储后端：

```typescript
import { createStore, MemoryBackend } from '@quajs/store'

// 使用内存存储（应用关闭后数据丢失）
const tempStore = createStore({
  name: 'tempStore',
  state: { temp: 'data' },
  storage: {
    backend: MemoryBackend
  }
})

// 带配置项的自定义后端
const customStore = createStore({
  name: 'customStore',
  state: { data: 'value' },
  storage: {
    backend: {
      driver: FileSystemBackend,
      options: { basePath: './saves' }
    }
  }
})
```

### 实现自定义后端

实现 `StorageBackend` 接口即可：

```typescript
import {
  QuaGameSavePreviewRecord,
  QuaGameSaveSlotIndex,
  QuaGameSaveSlotPayload,
  QuaSnapshot,
  StorageBackend,
} from '@quajs/store'

class FileSystemBackend implements StorageBackend {
  constructor(private options: { basePath: string }) {}

  async saveSnapshot(snapshot: QuaSnapshot): Promise<void> {
    // 实现文件系统写入
  }

  async getSnapshot(id: string): Promise<QuaSnapshot | undefined> {
    // 实现文件系统读取
  }

  // ... 实现其他必需方法
}
```

## 中间件系统

中间件用于在存储读写过程中拦截和转换数据：

### 中间件示例

```typescript
import { createStore, StorageMiddleware } from '@quajs/store'

class AuditMiddleware implements StorageMiddleware {
  beforeWrite(key, value) {
    return {
      ...value,
      metadata: {
        ...value.metadata,
        updatedBy: 'player-session',
      },
    }
  }
}

const secureStore = createStore({
  name: 'secureStore',
  state: { sensitiveData: 'secret' },
  storage: {
    middlewares: [
      new AuditMiddleware()
    ]
  }
})
```

### 自定义中间件

```typescript
import { StorageMiddleware } from '@quajs/store'

class TimestampMiddleware implements StorageMiddleware {
  async beforeWrite(key: string, value: any): Promise<any> {
    return {
      ...value,
      _timestamp: Date.now()
    }
  }

  async afterRead(key: string, value: any): Promise<any> {
    return {
      ...value,
      _readAt: Date.now()
    }
  }
}
```

## 快照系统

保存和恢复完整的应用状态：

```typescript
// 单 Store 快照
import { QuaStoreManager } from '@quajs/store'

const snapshotId = await store.snapshot('save-point-1')
await store.restore(snapshotId)

// 通过 Manager 创建和恢复单 Store 快照
const progressionSnapshotId = await QuaStoreManager.snapshotStore('progression', 'day-3')
await QuaStoreManager.restoreStore('progression', progressionSnapshotId, { force: true })

// 指定多个 Store 的范围快照
const scopedSnapshotId = await QuaStoreManager.snapshotStores(['engine', 'progression'], 'checkpoint-1')
await QuaStoreManager.restoreStores(scopedSnapshotId, { force: true })

// 所有已注册 Store 的全局快照
const globalSnapshotId = await QuaStoreManager.snapshotAll('checkpoint-1')
await QuaStoreManager.restoreAll(globalSnapshotId, { force: true })

// 统一的范围快照 API
const allSnapshotId = await QuaStoreManager.snapshot({ scope: 'all', id: 'autosave' })
await QuaStoreManager.restore(allSnapshotId, { force: true })

// 列出所有快照
const snapshots = await QuaStoreManager.listSnapshots()
```

## 状态序列化

Store 的状态序列化机制支持自定义替换。默认序列化器沿用当前的 JSON 克隆行为；自定义序列化器可在快照和存档槽写入前对 `Map`、`Date` 或领域类等状态类型进行编解码。

```typescript
import { configureSerialization, createStore, QuaStateSerializer } from '@quajs/store'

const mapSerializer: QuaStateSerializer = {
  serialize(state) {
    return {
      ...state,
      values: Array.from(state.values.entries())
    }
  },
  deserialize(serializedState) {
    return {
      ...serializedState,
      values: new Map(serializedState.values)
    }
  }
}

// 单个 Store 的序列化器
const growthStore = createStore({
  name: 'growth',
  state: { values: new Map([['charm', 1]]) },
  serializer: mapSerializer
})

// 全局序列化器，对该调用之后创建的 Store 生效
configureSerialization(mapSerializer)
```

## 全局配置

全局配置存储参数：

```typescript
import { configureStorage, StorageMiddleware } from '@quajs/store'

class EncryptSaveMiddleware implements StorageMiddleware {
  beforeWrite(key, value) {
    // 在此处加密或编码完整的快照/存档槽封装数据。
    return value
  }

  afterRead(key, value) {
    // 在此处解密或解码完整的快照/存档槽封装数据。
    return value
  }
}

configureStorage({
  backend: {
    driver: FileSystemBackend,
    options: { basePath: './saves' }
  },
  middlewares: [
    new EncryptSaveMiddleware()
  ]
})

// 之后创建的所有 Store 将默认使用该全局配置
```

## 多 Store 管理

```typescript
import { commit, createStore, dispatch, useStore } from '@quajs/store'

// 创建多个 Store
const userStore = createStore({
  name: 'user',
  state: { name: '' },
  mutations: { setName: (state, name: string) => { state.name = name } },
  actions: { async login({ commit }, payload: { username: string }) { commit('setName', payload.username) } },
})
const gameStore = createStore({
  name: 'game',
  state: { level: 1 },
  mutations: { levelUp: (state) => { state.level += 1 } },
})

// 按名称获取 Store
const store = useStore('user')

// 使用 store/action 语法跨 Store 调用
await dispatch('user/login', { username: 'alice' })
commit('game/levelUp')
```

## API 参考

### 核心函数

- `createStore(options)` - 创建新的 Store
- `configureStorage(config)` - 配置全局存储参数
- `configureSerialization(serializer)` - 为后续创建的 Store 配置全局状态序列化器
- `useStore(name)` - 按名称获取 Store
- `dispatch(action, payload)` - 分发跨 Store action
- `commit(mutation, payload)` - 提交跨 Store mutation
- `snapshot(options)` - 为单个、指定范围或全部 Store 创建快照
- `snapshotStore(storeName, id?)` - 为单个命名 Store 创建快照
- `snapshotStores(storeNames, id?)` - 为指定的多个命名 Store 创建快照
- `snapshotAll(id?)` - 为所有已注册 Store 创建快照
- `restore(snapshotId, options?)` - 恢复单个、指定范围或全部 Store
- `restoreStore(storeName, snapshotId, options?)` - 恢复单个命名 Store
- `restoreStores(snapshotId, options?)` - 从范围快照恢复指定的多个 Store
- `restoreAll(snapshotId, options?)` - 恢复所有已注册 Store
- `jsonStateSerializer` - 默认的 JSON 克隆状态序列化器
- `assertStateSerializer(serializer)` - 校验自定义序列化器是否实现了 `serialize` 与 `deserialize`

### Store 实例方法（`QuaStore`）

- `store.getState()` - 获取当前状态
- `store.replaceState(nextState)` - 直接替换当前状态对象
- `store.commit(mutation, payload)` - 提交 mutation
- `store.dispatch(action, payload)` - 分发 action
- `store.snapshot(id?)` - 创建快照
- `store.restore(snapshotId, options?)` - 从快照恢复
- `store.restoreIfExists(snapshotId, options?)` - 从快照恢复；如果从未保存过则返回 `false`，快照存在但无法读取时抛出错误
- `store.deleteSnapshot(snapshotId)` - 删除当前 Store 的指定快照
- `store.saveToSlot(input)` - 将状态、元数据与可选预览图写入游戏存档槽
- `store.patchSlotPreview(slotId, patch)` - 为已有存档槽附加或更新预览元数据与缩略图
- `store.loadFromSlot(slotId, options?)` - 从游戏存档槽恢复状态
- `store.deleteSlot(slotId)` - 删除指定存档槽及其关联预览记录
- `store.listSlots()` - 列出持久化的存档槽索引记录
- `store.getSlot(slotId)` - 按 ID 读取存档槽记录
- `store.getSlotPreview(slotId, options?)` - 读取指定存档槽的预览记录
- `store.getSlotPreviews(slotIds, options?)` - 批量读取多个存档槽的预览记录
- `store.hasSlot(slotId)` - 检查指定存档槽是否存在
- `store.exportSaveData({ includeSnapshot? })` - 导出状态与快照；`includeSnapshot(id)` 用于排除存档不需要的快照
- `store.importSaveData(data, options?)` - 导入此前导出的状态与快照数据
- `store.reset()` - 重置为初始状态

### QuaStoreManager 方法

- `QuaStoreManager.createStore(options)` - 创建并注册 Store
- `QuaStoreManager.register(name, store)` - 注册已有 Store 实例
- `QuaStoreManager.unregister(name)` - 按名称注销 Store
- `QuaStoreManager.getStore(name)` - 按名称获取已注册 Store
- `QuaStoreManager.listStores()` - 列出所有已注册的 Store 名称
- `QuaStoreManager.hasStore(name)` - 检查指定名称的 Store 是否已注册
- `QuaStoreManager.getStoreCount()` - 返回当前已注册的 Store 数量
- `QuaStoreManager.resetStore(name)` - 将指定名称的 Store 重置为初始状态
- `QuaStoreManager.resetAllStores()` - 将所有已注册 Store 重置为初始状态
- `QuaStoreManager.snapshotStore(storeName, id?)` - 为单个 Store 创建快照
- `QuaStoreManager.snapshotStores(storeNames, id?)` - 为指定的多个 Store 创建快照
- `QuaStoreManager.snapshotAll(id?)` - 为所有 Store 创建快照
- `QuaStoreManager.snapshot(options)` - 按范围创建快照（`storeName`、`storeNames` 或 `scope: 'all'`）
- `QuaStoreManager.restoreStore(storeName, snapshotId, options?)` - 恢复单个 Store
- `QuaStoreManager.restoreStores(snapshotId, options?)` - 从范围快照恢复指定的多个 Store
- `QuaStoreManager.restoreAll(snapshotId, options?)` - 恢复所有 Store
- `QuaStoreManager.restore(snapshotId, options?)` - 按显式范围恢复，或自动识别范围快照
- `QuaStoreManager.getSnapshot(id)` - 按 ID 读取原始快照记录
- `QuaStoreManager.listSnapshots(storeName?)` - 列出快照
- `QuaStoreManager.deleteSnapshot(id)` - 删除指定快照
- `QuaStoreManager.clearSnapshots(storeName?)` - 清空快照
- `QuaStoreManager.clearAllSnapshots()` - 清空所有 Store 的快照

## 存储后端参考

### 官方存储后端

- **MemoryBackend** - 内存存储，内置于 `@quajs/store`
- **IndexedDBBackend** - 浏览器持久化存储，由 `@quajs/store-web` 提供
- **QuastoreFileBackend** - 加密二进制 `.quastore` 文件持久化存储，由 `@quajs/store-node` 提供
- **CocosStorageBackend** - Cocos Creator 持久化存储，由 `@quajs/store-cocos` 提供
- **NativeStorageBackend** - Rust/Hermes Native 原生文件持久化存储，由 `@quajs/store-native` 提供
- **SceneHostStorageBackend** - Godot 与 Unity 共享场景宿主持久化存储，由 `@quajs/scene-runtime/store` 提供

### 后端接口

```typescript
interface StorageBackend {
  readonly storageInfo?: { driver: string, persistence: 'session' | 'persistent' | 'host-defined', namespace?: string }
  init?: (options?: any) => Promise<void> | void
  transaction?: <T>(mode: 'readonly' | 'readwrite', action: () => Promise<T>) => Promise<T>
  saveSnapshot: (snapshot: QuaSnapshot) => Promise<void>
  getSnapshot: (id: string) => Promise<QuaSnapshot | undefined>
  deleteSnapshot: (id: string) => Promise<void>
  listSnapshots: (storeName?: string) => Promise<QuaSnapshotMeta[]>
  clearSnapshots: (storeName?: string) => Promise<void>
  saveGameSlotIndex: (slot: QuaGameSaveSlotIndex) => Promise<void>
  getGameSlotIndex: (slotId: string) => Promise<QuaGameSaveSlotIndex | undefined>
  listGameSlotIndexes: () => Promise<QuaGameSaveSlotIndex[]>
  deleteGameSlotIndex: (slotId: string) => Promise<void>
  saveGameSlotPayload: (slot: QuaGameSaveSlotPayload) => Promise<void>
  getGameSlotPayload: (slotId: string) => Promise<QuaGameSaveSlotPayload | undefined>
  deleteGameSlotPayload: (slotId: string) => Promise<void>
  saveGameSlotPreview: (preview: QuaGameSavePreviewRecord) => Promise<void>
  getGameSlotPreview: (previewId: string) => Promise<QuaGameSavePreviewRecord | undefined>
  deleteGameSlotPreview: (previewId: string) => Promise<void>
  clearGameSlots: () => Promise<void>
  close?: () => Promise<void> | void
}
```

## 中间件接口

```typescript
interface StorageMiddleware {
  beforeWrite?: (key: string, value: any) => any | Promise<any>
  afterRead?: (key: string, value: any) => any | Promise<any>
}
```

## 示例

更多示例见 `/examples` 目录：

- [基础用法示例](./examples/usage.ts) - 常见使用方式
- [自定义后端](./examples/backends/custom-backends.ts) - 后端实现示例
- [自定义中间件](./examples/middlewares/custom-middlewares.ts) - 中间件实现示例

## TypeScript 支持

本库提供完整的类型定义与 TypeScript 支持：

```typescript
interface GameState {
  playerName: string
  level: number
  score: number
}

const typedStore = createStore({
  name: 'typedGame',
  state: {
    playerName: '',
    level: 1,
    score: 0
  } as GameState,
  mutations: {
    setPlayerName: (state: GameState, name: string) => {
      state.playerName = name // 具备完整类型推断
    }
  }
})
```

## 运行环境支持

- **浏览器**：使用 `@quajs/store-web` 实现 IndexedDB 持久化，或注入自定义浏览器后端
- **Node.js**：使用 `@quajs/store-node` 读写加密 `.quastore` 文件，或注入自定义后端
- **嵌入式游戏运行时**：通过 `@quajs/store-native`、`@quajs/scene-runtime/store` 与 `@quajs/store-cocos` 运行在 Hermes、QuickJS 及 Creator JSB 中

## 错误处理

库内抛出的错误均带有明确说明信息：

```typescript
try {
  await store.restore('non-existent-snapshot')
}
catch (error) {
  console.error(error.message) // "Snapshot with id 'non-existent-snapshot' not found."
}
```

## 性能考量

- **按需初始化**：仅在需要时创建存储管理器
- **高效序列化**：默认使用 JSON 序列化，可按需叠加压缩中间件
- **内存管理**：注销 Store 时自动清理相关资源
- **异步操作**：所有存储操作均为异步非阻塞执行

## 参与贡献

本包属于 QuaEngine 项目的一部分，贡献指南请参阅主仓库文档。

## 许可证

Apache 2.0，详情请参阅 QuaEngine 主仓库。
