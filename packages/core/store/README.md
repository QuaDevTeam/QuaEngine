# @quajs/store

TypeScript-first state management library with pluggable storage backends and middleware support.

## Features

- **Redux-like Architecture**: State, mutations, actions, and getters in modular stores
- **Pluggable Storage Backends**: Ships with an in-memory backend and accepts platform adapters such as `@quajs/store-web`, `@quajs/store-node`, `@quajs/store-cocos`, `@quajs/store-native`, or custom implementations
- **Middleware System**: Hooks for encryption, compression, logging, and validation
- **Snapshot System**: Save and restore single, scoped, or full-application store snapshots
- **TypeScript-First**: Typed state, mutations, and serialization hooks
- **Multiple Store Management**: Register and coordinate multiple named stores
- **Platform-Neutral Core**: Works in browser, Node.js, and embedded JS runtimes depending on the injected backend

## Installation

```bash
npm install @quajs/store
# or
pnpm add @quajs/store
```

## Quick Start

### Basic Store Creation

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
      // Async operations like API calls can go here
    }
  },
  getters: {
    playerInfo: state => `${state.playerName} - Level ${state.level}`,
    isHighScore: state => state.score > 10000
  }
})

// Use the store
gameStore.commit('setPlayerName', 'Alice')
await gameStore.dispatch('startNewGame', 'Bob')
const playerInfo = gameStore.getters.playerInfo // "Bob - Level 2"
```

## Storage Backends

### Default Memory Backend

By default, store snapshots and save slots use the platform-neutral in-memory backend. This keeps `@quajs/store` free of Web APIs. Applications that need durable saves must inject a storage backend.

```typescript
const store = createStore({
  name: 'myStore',
  state: { data: 'kept in memory unless storage is configured' }
})
```

### Web IndexedDB Backend

Browser persistence lives in the Web adapter package and is injected through the same storage contract:

```typescript
import { configureStorage } from '@quajs/store'
import { createWebStoreStorage } from '@quajs/store-web'

configureStorage(createWebStoreStorage({ dbName: 'MyGameSaves' }))
```

### Node .quastore File Backend

Node persistence lives in `@quajs/store-node`. It writes binary `.quastore` files and encrypts them by default with a user-provided key.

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

If `encryption.key` is omitted, the backend reads `QUASTORE_KEY`. To write plaintext `.quastore` files for development only, pass `encryption: false`.

### Custom Storage Backend

You can specify a different storage backend:

```typescript
import { createStore, MemoryBackend } from '@quajs/store'

// Use memory storage (data lost on app close)
const tempStore = createStore({
  name: 'tempStore',
  state: { temp: 'data' },
  storage: {
    backend: MemoryBackend
  }
})

// Custom backend with options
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

### Creating Custom Backends

Implement the `StorageBackend` interface:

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
    // Implement file system storage
  }

  async getSnapshot(id: string): Promise<QuaSnapshot | undefined> {
    // Implement file system retrieval
  }

  // ... implement other required methods
}
```

## Middleware System

Middleware allows you to intercept and modify data during storage operations:

### Middleware Example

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

### Custom Middleware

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

## Snapshot System

Save and restore complete application state:

```typescript
// Single-store snapshots
import { QuaStoreManager } from '@quajs/store'

const snapshotId = await store.snapshot('save-point-1')
await store.restore(snapshotId)

// Manager single-store snapshots
const progressionSnapshotId = await QuaStoreManager.snapshotStore('progression', 'day-3')
await QuaStoreManager.restoreStore('progression', progressionSnapshotId, { force: true })

// Scoped snapshots for selected stores
const scopedSnapshotId = await QuaStoreManager.snapshotStores(['engine', 'progression'], 'checkpoint-1')
await QuaStoreManager.restoreStores(scopedSnapshotId, { force: true })

// Global snapshots for all registered stores
const globalSnapshotId = await QuaStoreManager.snapshotAll('checkpoint-1')
await QuaStoreManager.restoreAll(globalSnapshotId, { force: true })

// Unified scoped API
const allSnapshotId = await QuaStoreManager.snapshot({ scope: 'all', id: 'autosave' })
await QuaStoreManager.restore(allSnapshotId, { force: true })

// List all snapshots
const snapshots = await QuaStoreManager.listSnapshots()
```

## State Serialization

Store state serialization is pluggable. The default serializer keeps the current JSON clone behavior, while custom serializers can encode state types such as `Map`, `Date`, or domain classes before snapshots and save slots are written.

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

// Per-store serializer
const growthStore = createStore({
  name: 'growth',
  state: { values: new Map([['charm', 1]]) },
  serializer: mapSerializer
})

// Global serializer for stores created after this call
configureSerialization(mapSerializer)
```

## Global Configuration

Configure storage settings globally:

```typescript
import { configureStorage, StorageMiddleware } from '@quajs/store'

class EncryptSaveMiddleware implements StorageMiddleware {
  beforeWrite(key, value) {
    // Encrypt or encode the full snapshot/save slot envelope here.
    return value
  }

  afterRead(key, value) {
    // Decrypt or decode the full snapshot/save slot envelope here.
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

// All stores created after this will use the global config by default
```

## Multiple Store Management

```typescript
import { commit, createStore, dispatch, useStore } from '@quajs/store'

// Create multiple stores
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

// Access stores by name
const store = useStore('user')

// Cross-store actions using store/action notation
await dispatch('user/login', { username: 'alice' })
commit('game/levelUp')
```

## API Reference

### Core Functions

- `createStore(options)` - Create a new store
- `configureStorage(config)` - Configure global storage settings
- `configureSerialization(serializer)` - Configure global state serialization for subsequently created stores
- `useStore(name)` - Get a store by name
- `dispatch(action, payload)` - Dispatch cross-store actions
- `commit(mutation, payload)` - Commit cross-store mutations
- `snapshot(options)` - Snapshot one, selected, or all stores
- `snapshotStore(storeName, id?)` - Snapshot a single named store
- `snapshotStores(storeNames, id?)` - Snapshot a selected list of named stores
- `snapshotAll(id?)` - Snapshot all registered stores
- `restore(snapshotId, options?)` - Restore one, selected, or all stores
- `restoreStore(storeName, snapshotId, options?)` - Restore a single named store
- `restoreStores(snapshotId, options?)` - Restore selected stores from a scoped snapshot
- `restoreAll(snapshotId, options?)` - Restore all registered stores
- `jsonStateSerializer` - Default JSON-clone state serializer
- `assertStateSerializer(serializer)` - Validate that a custom serializer implements `serialize` and `deserialize`

### Store Methods (`QuaStore`)

- `store.getState()` - Return the store's current state
- `store.replaceState(nextState)` - Replace the store's state object directly
- `store.commit(mutation, payload)` - Commit a mutation
- `store.dispatch(action, payload)` - Dispatch an action
- `store.snapshot(id?)` - Create a snapshot
- `store.restore(snapshotId, options?)` - Restore from snapshot
- `store.restoreIfExists(snapshotId, options?)` - Restore from snapshot, or return `false` when nothing was saved. Throws when the snapshot exists but cannot be read
- `store.deleteSnapshot(snapshotId)` - Delete a snapshot for this store
- `store.saveToSlot(input)` - Persist state, metadata, and optional preview to a game save slot
- `store.patchSlotPreview(slotId, patch)` - Attach or update preview metadata/image on an existing save slot
- `store.loadFromSlot(slotId, options?)` - Restore state from a game save slot
- `store.deleteSlot(slotId)` - Delete a save slot and its associated preview record
- `store.listSlots()` - List persisted save slot index records
- `store.getSlot(slotId)` - Read a save slot record by ID
- `store.getSlotPreview(slotId, options?)` - Read a save slot preview record
- `store.getSlotPreviews(slotIds, options?)` - Read preview records for multiple save slots
- `store.hasSlot(slotId)` - Check whether a save slot exists
- `store.exportSaveData({ includeSnapshot? })` - Export state and snapshots. `includeSnapshot(id)` leaves out snapshots the save does not need
- `store.importSaveData(data, options?)` - Import previously exported state and snapshots
- `store.reset()` - Reset to initial state

### QuaStoreManager Methods

- `QuaStoreManager.createStore(options)` - Create and register a store
- `QuaStoreManager.register(name, store)` - Register an existing store instance
- `QuaStoreManager.unregister(name)` - Unregister a store by name
- `QuaStoreManager.getStore(name)` - Get a registered store by name
- `QuaStoreManager.listStores()` - List registered store names
- `QuaStoreManager.hasStore(name)` - Check whether a store name is registered
- `QuaStoreManager.getStoreCount()` - Return the number of registered stores
- `QuaStoreManager.resetStore(name)` - Reset one named store to its initial state
- `QuaStoreManager.resetAllStores()` - Reset all registered stores to their initial state
- `QuaStoreManager.snapshotStore(storeName, id?)` - Snapshot one store
- `QuaStoreManager.snapshotStores(storeNames, id?)` - Snapshot selected stores
- `QuaStoreManager.snapshotAll(id?)` - Snapshot all stores
- `QuaStoreManager.snapshot(options)` - Snapshot by scope (`storeName`, `storeNames`, or `scope: 'all'`)
- `QuaStoreManager.restoreStore(storeName, snapshotId, options?)` - Restore one store
- `QuaStoreManager.restoreStores(snapshotId, options?)` - Restore selected stores from a scoped snapshot
- `QuaStoreManager.restoreAll(snapshotId, options?)` - Restore all stores
- `QuaStoreManager.restore(snapshotId, options?)` - Restore by explicit scope or auto-detect scoped snapshots
- `QuaStoreManager.getSnapshot(id)` - Read a raw snapshot record by ID
- `QuaStoreManager.listSnapshots(storeName?)` - List snapshots
- `QuaStoreManager.deleteSnapshot(id)` - Delete a snapshot
- `QuaStoreManager.clearSnapshots(storeName?)` - Clear snapshots
- `QuaStoreManager.clearAllSnapshots()` - Clear snapshots across all stores

## Storage Backends

### Official Backends

- **MemoryBackend** - In-memory storage, included in `@quajs/store`
- **IndexedDBBackend** - Browser persistence, provided by `@quajs/store-web`
- **QuastoreFileBackend** - Encrypted binary `.quastore` file persistence, provided by `@quajs/store-node`
- **CocosStorageBackend** - Cocos Creator persistence, provided by `@quajs/store-cocos`
- **NativeStorageBackend** - Rust/Hermes Native file persistence, provided by `@quajs/store-native`
- **SceneHostStorageBackend** - Godot and Unity scene-host persistence, provided by `@quajs/scene-runtime/store`

### Backend Interface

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

## Middleware Interface

```typescript
interface StorageMiddleware {
  beforeWrite?: (key: string, value: any) => any | Promise<any>
  afterRead?: (key: string, value: any) => any | Promise<any>
}
```

## Examples

Check the `/examples` directory for:

- [Usage Examples](./examples/usage.ts) - Basic usage patterns
- [Custom Backends](./examples/backends/custom-backends.ts) - Example backend implementations
- [Custom Middleware](./examples/middlewares/custom-middlewares.ts) - Example middleware implementations

## TypeScript Support

The library is fully typed and provides excellent TypeScript support:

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
      state.playerName = name // Fully typed
    }
  }
})
```

## Environment Support

- **Browser**: Use `@quajs/store-web` for IndexedDB persistence or inject a custom browser backend
- **Node.js**: Use `@quajs/store-node` for encrypted `.quastore` files or inject a custom backend
- **Embedded Game Runtimes**: Hermes, QuickJS, and Creator JSB via `@quajs/store-native`, `@quajs/scene-runtime/store`, and `@quajs/store-cocos`

## Error Handling

The library provides descriptive error messages:

```typescript
try {
  await store.restore('non-existent-snapshot')
}
catch (error) {
  console.error(error.message) // "Snapshot with id 'non-existent-snapshot' not found."
}
```

## Performance Considerations

- **Lazy Loading**: Storage managers are created only when needed
- **Efficient Serialization**: JSON serialization with optional compression middleware
- **Memory Management**: Automatic cleanup when stores are unregistered
- **Async Operations**: All storage operations are asynchronous and non-blocking

## Contributing

This package is part of the QuaEngine project. See the main repository for contribution guidelines.

## License

Apache 2.0 - see the main QuaEngine repository for details.
