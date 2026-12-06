# Web 资源加载

资源加载是由 `@quajs/plugin-asset-loading` 提供的 UI 场景，与叙事场景相互独立：准备下一章节的资源不会改变当前剧情节点、存档、选项或回放位置。应用在等待准备完成后再进入目标场景。

在准备远程资源之前，先初始化引擎及其加载插件。加载界面由纯文本、原生进度条和重试按钮构成，样式由本地宿主 CSS 提供，不依赖任何 QPK 图片或字体。Demo 会在读取部署清单前挂载这一界面，并在 JavaScript 入口自身加载期间显示一段轻量 HTML 状态提示。

```ts
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'
import { mountAssetLoadingScene } from '@quajs/renderer-web/plugins/asset-loading'

const loading = new AssetLoadingPlugin()
engine.use(loading)
await engine.init()
const dispose = mountAssetLoadingScene({
  container: document.body,
  pipeline: engine.getPipeline(),
  getViewState: () => engine.getViewState(),
})

await loading.run('Preparing chapter two', async (report) => {
  const assets = engine.getAssets()
  const index = await assets.checkLatest('workspace-index.json')
  if (!('bundles' in index)) throw new Error('Expected a workspace index')
  await assets.loadWorkspaceBundles(index, ['chapter-two'], {
    onBundleState: report,
  })
})
// 在此处进入目标场景。宿主销毁时释放加载界面。
```

`createAssetLoadingWebRendererPlugin({ container })` 为渲染器插件宿主提供同样的加载界面。Web、Vue、React 和 Svelte 均导出了 `plugins/asset-loading`，可按需选用插件方式或独立挂载。视觉样式由宿主提供，宿主也可以自定义翻译阶段、重试和错误文案；相关选择器均以 `.qua-asset-loading` 开头。状态由引擎插件维护，渲染器通过管线发送 `asset-loading/retry`。发生失败时，返回的 Promise 会保持挂起状态，避免剧情在不知情的情况下继续推进。仅对幂等的资源准备流程执行重试；如需解除挂起的重试等待，请销毁该插件。

进度阶段区分缓存检查、网络传输、完整性校验和本地发布。总字节数未知时，显示不确定态进度条与已接收字节数；由于 HTTP 压缩，响应头中的 `Content-Length` 可能无法直接对应解码后的数据流大小。完整下载完成后进度到达 80%，写入并发布缓存到达 90%，只有整体成功完成后才到达 100%。加载多个资源包时，包计数与进度均对应当前正在处理的资源包。

## 部署标识与缓存发布

Vite 部署清单包含输出的不可变文件名以及 `bundleIdentity`（`name`、数值型 `version`、`buildNumber`、归档 SHA-256 `hash`，以及可选的产物 `target`）。即便处于同一次构建中，不同的 Web 目标也有各自独立的缓存标识。每次启动都应重新验证可变的部署清单，并将该标识作为 `loadBundle` 的 `expected` 选项传入，或在 `createWebAssetRuntime.initialBundles` 中使用 `{ filename, expected }` 条目。不带版本标识的文件名请求无法确认内容新鲜度，因此会重新发起拉取。

下载前，QuaAssets 会精确比对版本/哈希以及所有已提交成员键。完全命中时，既跳过网络归档下载，也跳过归档解析；缓存不完整时则从归档中修复缺失项。新获取的字节必须同时匹配部署标识及每个声明成员的哈希。若沿用已有版本/构建号却篡改内容，会被直接拒绝；发布方必须产出新的构建版本。

IndexedDB 在单个事务中发布全部字节与活跃元数据。如果多批次写入被中断或触发配额限制，上一个版本仍保持活跃状态。新版本的资源查询不会回退到已被该版本删除的旧文件。缓存清理会移除非活跃版本和零散的 LRU 记录，同时保护当前活跃资源包；因此当活跃工作集本身较大时，缓存配额表现为软限制。应用存档使用独立的存储数据库。

Quack 工作区支持立即加载/懒加载资源包、包间依赖以及显式产物目标。运行时会在开始传输前校验完整的请求依赖图，优先加载依赖项，并对未携带调用方取消信号的相同并发静态资源包请求进行去重。包 ID 为规范的工作区名称，翻译后的显示名称仅作为展示元数据。Runtime QPK 的代码与插件激活仍经由 `RuntimeContentManager`，并遵循既有的信任策略与来源追踪规则。

发布新的可变索引文件之前，必须先部署新的不可变资源产物。索引文件应配置协商缓存（revalidation）响应头，带版本号的归档文件则应配置长期不可变缓存；自定义 Service Worker 也必须遵守这一区分。已缓存的归档并不能让 HTML/JS 或可变索引离线可用。当前归档解析会将整个 QPK 完整载入内存，因此大型游戏应合理拆分并控制单个资源包体积。Demo 目前仍使用现有的单个静态资源包；工作区 API 可以直接处理拆分后的资源包，无需改动其内容目录结构。

## 验证

测试覆盖纯缓存二次启动、缺失成员修复、哈希不匹配、不可变标识强制校验、版本移除、并发加载、立即/懒加载依赖、缺失依赖与循环依赖、IndexedDB 事务回滚与缓存淘汰、渲染器输入/焦点清理，以及重试后继续执行。生产环境 Demo 冒烟测试会下载真实 QPK，强制令首次请求失败，在限速条件下完成重试，并在第二次启动时禁止所有归档网络请求。这验证了生产链路下的浏览器缓存与资源解码能力，但不代表对特定 CDN 的认证，也不承诺支持流式或 Range 分片 QPK 解码。
