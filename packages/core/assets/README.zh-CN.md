# @quajs/assets

QuaEngine 的平台无关资源运行时核心。本包负责资源包解析、面向存储的缓存编排、补丁应用、Provider 契约，以及字节、文本和 JSON 读取 API。Fetch、IndexedDB、文件系统访问、Blob、Object URL 和 WebCrypto 等平台能力均由适配器提供。

## 相关包

- `@quajs/assets`：核心运行时，不包含浏览器或 Node 平台 API。
- `@quajs/assets-web`：提供 Fetch、IndexedDB、WebCrypto、Blob/Object URL 辅助函数、开发期 VFS Provider 以及 Vite 开发期 VFS 工具。
- `@quajs/assets-node`：提供文件系统/HTTP 拉取器、文件系统缓存、Node 加密实现以及 Node 编解码器。
- `@quajs/assets-memory`：提供内存版拉取器、存储与加密实现，适用于测试和轻量运行时。

## 快速开始

```typescript
import { QuaAssets } from '@quajs/assets'
import { createMemoryAssetsAdapter } from '@quajs/assets-memory'

const assets = new QuaAssets({
  endpoint: 'memory://assets',
  adapter: createMemoryAssetsAdapter(),
  locale: 'default',
})

await assets.initialize()
await assets.loadBundle('main.qpk')

const bytes = await assets.getBytes('images', 'background.png')
const config = await assets.getJSON<{ title: string }>('data', 'config.json')
```

## Web 运行时

```typescript
import { createWebAssets, getBlobURL, revokeObjectURL } from '@quajs/assets-web'

const assets = createWebAssets({
  endpoint: 'https://cdn.example.com/assets',
  web: {
    databaseName: 'MyGameAssets',
  },
})

await assets.initialize()
await assets.loadBundle('main.qpk')

const url = await getBlobURL(assets, 'images', 'background.png')
document.querySelector<HTMLImageElement>('#bg')!.src = url

revokeObjectURL(url)
```

## 核心构造函数

```typescript
interface QuaAssetsOptions {
  endpoint?: string
  adapter: AssetRuntimeAdapter
  provider?: AssetProvider
  locale?: string
  enableCache?: boolean
  cacheSize?: number
  retryAttempts?: number
  timeout?: number
  plugins?: QuaAssetsPlugin[]
}

const options: QuaAssetsOptions = {
  adapter,
}

const assets = new QuaAssets(options)
```

`adapter` 为必填项。核心包不会默认创建浏览器适配器，也不对外暴露 Blob 或 Object URL 相关 API。

## 核心 API

```typescript
await assets.initialize()
await assets.checkLatest()
await assets.loadBundle('main.qpk')

const asset = await assets.getAsset('data', 'config.json')
const bytes = await assets.getBytes('images', 'bg.png')
const text = await assets.getText('scripts', 'scene.js')
const json = await assets.getJSON('data', 'config.json')

await assets.preloadAssets([
  { type: 'images', name: 'bg.png' },
  { type: 'audio', name: 'theme.ogg' },
])

await assets.applyPatch('patch-1-to-2.qpk', 'main')
await assets.cleanup()
```

`getAsset()` 返回 `AssetData`：

```typescript
interface AssetData {
  id: string
  type: AssetType
  name: string
  bundleName: string
  locale: string
  data: Uint8Array
  mimeType?: string
  hash?: string
  size: number
  version: number
  mtime: number
  fromCache: boolean
}
```

## 适配器契约

```typescript
interface AssetRuntimeAdapter {
  name: string
  storage: AssetStorage
  fetcher?: AssetFetcher
  crypto: AssetCrypto
  codec?: AssetCodec
  now?: () => number
}
```

适配器负责提供各平台的具体实现，例如：

- Web 适配器使用 Fetch、IndexedDB/Dexie、WebCrypto 和 Object URL 辅助函数。
- Node 适配器使用文件系统/HTTP 拉取、文件系统缓存、Node 加密实现和 Node 编解码器。
- Memory 适配器使用内存文件/内存存储，以及平台无关的 SHA-256 实现。

## 开发期 VFS

开发期 VFS 是 Web 适配器提供的能力：

```typescript
import { createDevVfsProvider } from '@quajs/assets-web'

const provider = createDevVfsProvider()
const assets = createWebAssets({
  endpoint: '/@qua-assets',
  provider,
})
```

Vite 中间件位于 `@quajs/assets-web/vite`，由 `@quajs/vite-plugin` 接入 Vite。

## 事件

```typescript
assets.on('bundle:loading', ({ bundleName }) => {})
assets.on('bundle:progress', ({ bundleName, progress }) => {})
assets.on('bundle:loaded', ({ bundleName, status }) => {})
assets.on('bundle:error', ({ bundleName, error }) => {})
assets.on('asset:changed', (change) => {})
assets.on('cache:full', ({ size, limit }) => {})
assets.on('patch:applied', ({ bundleName }) => {})
```

`asset:changed` 由当前激活的 Provider 发出，并由引擎通过 `@quajs/pipeline` 转发给渲染器。挂载、卸载、打补丁或切换 bundle 时也会触发一次，`assets` 列出受影响的文件。可以用 `isAssetAffectedByChange()` 判断某个文件是否受影响：

```typescript
import { isAssetAffectedByChange } from '@quajs/assets'

assets.on('asset:changed', (change) => {
  if (isAssetAffectedByChange(change, 'images', 'bg.png'))
    reloadBackground()
})
```

## 动态 Bundle

`loadDynamicBundle()` 将 bundle 与其他 bundle 并存挂载，`unloadDynamicBundle()` 将其移除。动态 bundle 在重启后仍保留在缓存中，但会在 `initialize()` 时变为未激活状态：再次请求该 bundle 之前，无法查到其中的文件。`getMountedBundles()` 只列出已激活的 bundle。

## 注意事项

- 公开构造函数基于平台适配器设计，不暴露 Web 专用的 Blob 方法。
- 核心代码不得引入 `Blob`、`fetch`、`window`、`document`、`URL.createObjectURL`、`crypto.subtle`、`AbortController` 和 Dexie。
- 仅限浏览器环境的辅助工具应放在 `@quajs/assets-web` 中。
