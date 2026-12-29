# @quajs/assets-web

面向平台无关 QuaAssets 的 Web 适配器，提供 Fetch、IndexedDB、浏览器加密能力与 Blob URL 支持。

对于大型 Web 项目，建议在引擎和渲染器的资源运行时之间共享持久化字节存储：

```ts
const storage = createWebAssetStorage({ databaseName: 'game-assets' })
const assets = await createWebAssetRuntime({
  web: { storage },
  initialBundles: { filename: manifest.bundleFile, expected: manifest.bundleIdentity },
  cacheSize: 256 * 1024 * 1024,
})
```

`cacheSize` 是存储清理阈值，而非内存预算。已挂载的资源包必须保持可用：不要让淘汰机制删掉它唯一的来源。应共享同一个存储实例，不要额外创建内存副本。游戏状态与运行时资源包的卸载控制权仍归引擎所有。

应先重新校验部署清单（`fetch(url, { cache: 'no-cache' })`）。传入预期的名称、版本、构建号与归档 SHA-256 后，即可完整命中 IndexedDB 缓存，无需再次下载或解码 QPK 资源包。如果缓存成员缺失，会自动触发修复。资源包字节数据与活跃元数据在单个事务中提交，淘汰机制也会保护处于活跃状态的资源包。`onProgress` 会上报 `checking-cache` / `downloading` / `verifying` / `caching` / `ready` 阶段、字节数、包索引/总数，以及可为空的进度值。进度值为 `null` 表示当前没有可靠的总字节数（例如经过 HTTP 压缩的流）。

在等待初始化或下载完成**之前**，应先借助 `@quajs/plugin-asset-loading` 和 `@quajs/renderer-web/plugins/asset-loading` 挂载一个不依赖外部资源的加载场景。启动流程与按需依赖包集成方式见 [Web 资源加载](../../../docs/design/web-asset-loading.zh-CN.md)。Web 请求的无活动超时遵循运行时的 `timeout` 配置；请求失败后可通过加载场景发起重试。

默认 IndexedDB 缓存 schema 版本为 3。其多条目索引 `lookupKeys` 可以在不反序列化无关图片数据的前提下，解析规范名称、完整路径与后缀别名。打开已有缓存时，会自动将这些索引键补充到已存储的资源记录中。写入操作按上限 8 MiB 分批执行；超过该大小的单个资源会单独写入。容量计算、统计和淘汰均遍历数值索引键，而不读取图片数据。返回的字节数组仅作为调用方的临时数据，适配器不会再维护第二份 JavaScript 层数据缓存。

Object URL 的所有权归调用方所有。官方 Web 与各框架渲染器共用 `@quajs/renderer-web` 中的 `WebAssetUrlHandle` 生命周期、有界读取并发与空闲 URL 预算。自行调用 `createObjectURL` 的代码在不再使用时必须手动释放对应的 URL。注意，`revokeObjectURL` 并不能保证浏览器立即回收图片或 GPU 内存。

初始 QPK 资源包的下载和解析仍会在内存中完整展开整个归档；使用 LZMA 压缩的 QPK 资源包会在浏览器端通过 `lzma-web` 自动解压。如果内容体积超出项目的启动内存预算，应拆分为多个 Quack 构建的资源包，并通过引擎 API 按需挂载和卸载；本适配器不实现流式或 Range 分片 QPK 解析。

在本地 Vite 开发模式下，`createViteDevAssetRuntime`、`createDevVfsProvider` 与 `DevVfsAssetProvider` 用于加载项目散文件并响应 HMR 热更新，子入口 `@quajs/assets-web/vite` 则提供由 `@quajs/vite-plugin` 复用的开发期 VFS 清单与服务端中间件辅助函数。

验证方式：先执行包级测试（含 `fake-indexeddb`）、类型检查和构建，再在实际浏览器中进行 QPK 场景切换与媒体解码验证。
