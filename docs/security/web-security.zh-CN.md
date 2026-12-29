# QuaEngine Web 安全指南

QuaEngine 的 Web 构建应当配套严格的 CSP、静态资源 SRI 以及经过签名的 Runtime QPK 资源包。引擎核心保持平台无关：WebCrypto、Blob 模块 URL、动态 `import()`、CSP 和 Trusted Types 均由 `@quajs/security-web` 与 Vite/构建适配器负责。

## Runtime QPK 信任校验

运行时资源包以整个包为单位进行信任校验。全局统一签名算法为 `ecdsa-p384-sha384`，签名值为经 base64url 编码的 96 字节 WebCrypto/IEEE-P1363 格式 ECDSA P-384 签名。

签名负载为规范化 JSON，包含以下字段：

- `schema: "quajs.runtime-package-signature.v2"`
- 移除 `signature` 字段后的 `runtimePackage`
- 完整的包元数据，包括资源目录及各资源内容哈希

这意味着运行时脚本、场景、插件、迁移脚本、剧情图增量与运行时元数据都直接受资源包签名保护，而所有资源与脚本字节则通过清单哈希与 `merkleRoot` 纳入校验范围。

签名时需要提供声明了 `runtimePackage` 标识、兼容性以及实际资源/模块条目的配置，详见 [Runtime QPK 配置](../../packages/build/quack/README.zh-CN.md#runtime-qpk-配置)。仅靠普通静态资源包元数据无法完成签名。

```bash
quack bundle ./runtime/chapter-2 --config ./quack.runtime.config.js --output ./dist/runtime.chapter-2.qpk --format qpk --sign-key ./keys/runtime-private.pem --sign-key-id release-2026-01
quack verify ./dist/runtime.chapter-2.qpk --public-key ./keys/runtime-public.pem --require-signature --key-id release-2026-01
```

`quack verify` 会检查不安全路径、重复路径、清单边界、资源及变体哈希、清单 `merkleRoot`、运行时完整性元数据、签名算法、`keyId` 以及 ECDSA 签名有效性。

## Web 运行时接入

在浏览器应用中接入 Web 信任策略与运行时加载器：

```ts
import {
  createWebRuntimeModuleLoader,
  createWebRuntimeRendererPluginLoader,
  createWebRuntimeTrustPolicy,
} from '@quajs/security-web'

const trustPolicy = createWebRuntimeTrustPolicy({
  keys: [{ id: 'release-2026-01', key: publicJwkOrSpkiPem }],
  requireSignature: import.meta.env.PROD,
  allowUnsignedInDevelopment: true,
})

const runtimeModuleLoader = createWebRuntimeModuleLoader({
  assets,
  moduleUrlMode: 'same-origin-with-blob-fallback',
  allowBlobFallback: false,
})
```

Blob 回退策略在设计上要求显式开启。如果运行时 JS 模块没有同源 URL、必须从已校验的字节中导入，需将 `allowBlobFallback` 设为 `true`，同时在 Vite 配置中开启 `webSecurity.csp.allowRuntimeBlobModules: true`；这会将 `blob:` 加入 `script-src`。

## 实时音效

[实时音效](../../packages/plugins/audio/README.zh-CN.md#实时音效)在音频 worklet 中运行一个小型 WebAssembly 模块。使用实时音效的游戏需要在 `script-src` 中加入 `'wasm-unsafe-eval'`：在 Vite 中设置 `webSecurity.csp.allowWebAssembly: true`，或向 `createQuaCspPolicy()` 传入 `allowWebAssembly: true`。该选项默认关闭。它只允许编译 WebAssembly，不允许 `eval()` 或其他由字符串生成的 JavaScript。

worklet 是游戏自身构建产物中的文件，`'self'` 已允许加载它的地址。浏览器只在 HTTPS 和 localhost 下提供 worklet。任一条件不满足时，音轨按原声播放，控制台提示一次。

## Vite Web 安全配置

在 `@quajs/vite-plugin` 中启用静态 CSP/SRI 生成：

```ts
quaEngine({
  webSecurity: {
    enabled: true,
    csp: {
      mode: 'hash',
      allowRuntimeBlobModules: false,
      allowWebAssembly: false,
      trustedTypes: false,
    },
    sri: {
      enabled: true,
      algorithm: 'sha384',
    },
  },
})
```

构建产物包含：

- `qua-security/csp.txt`
- `qua-security/csp-meta.html`
- `qua-security/headers.json`
- `qua-security/nonce-node-middleware.js`
- `qua-security/security-manifest.json`

Hash 模式是静态 CDN 部署的默认选项。Nonce 模式适用于 SSR、边缘函数或能够按请求替换 `__QUA_CSP_NONCE__` 的自定义服务端。

Trusted Types 为可选增强项，设置 `trustedTypes: true` 后会加入 `require-trusted-types-for 'script'` 和 `trusted-types quaengine`。当前官方渲染器默认避免使用 HTML 字符串注入点，因此这是一项部署加固选项，而非运行时硬性要求。

## 部署说明

静态 CDN：
将 `qua-security/csp.txt` 的内容作为 `Content-Security-Policy` 响应头返回。只要托管平台支持响应头，优先使用 HTTP Header 而非 `<meta>` 标签。

Cloudflare Pages：
创建 `_headers` 文件并写入：

```txt
/*
  Content-Security-Policy: <contents of qua-security/csp.txt>
```

Cloudflare Workers：
读取或内联生成的 CSP 字符串，并调用 `response.headers.set('Content-Security-Policy', csp)`。

Netlify：
创建包含相同 `Content-Security-Policy` 响应头的 `_headers` 文件。Netlify 同样支持在 `netlify.toml` 中通过 headers 块进行配置。

Node / 自托管部署：
使用 nonce 或 both 模式时接入生成的 nonce 中间件；使用 hash 模式时直接设置静态 hash CSP 字符串即可。

生产环境应避免使用 `unsafe-eval` 和 `unsafe-inline`。Runtime QPK 中的 JavaScript 必须在通过 QPK 完整性与签名校验后才允许加载执行。
