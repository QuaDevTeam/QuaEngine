# QuaEngine Web Security

QuaEngine Web builds should ship with a narrow CSP, static asset SRI, and signed QPK Runtime Packages. The engine stays platform-neutral: WebCrypto, Blob module URLs, dynamic `import()`, CSP, and Trusted Types live in `@quajs/security-web` and Vite/build adapters.

## Runtime QPK Trust

Runtime packages are trusted as a package unit. The global standard signature algorithm is `ecdsa-p384-sha384`; the signature value is a base64url encoded 96-byte WebCrypto/IEEE-P1363 ECDSA P-384 signature.

The signed payload is canonical JSON containing:

- `schema: "quajs.runtime-package-signature.v2"`
- `runtimePackage` with `signature` removed
- the complete bundle metadata, including the asset catalog and its content hashes

That means runtime scripts, scenes, plugins, migrations, story graph deltas, and runtime metadata are covered directly by the package signature; all asset and script bytes are covered through the manifest hashes and `merkleRoot`.

Signing requires a config declaring `runtimePackage` identity, compatibility and
actual asset/module entries; see [Runtime QPK configuration](../../packages/build/quack/README.md#runtime-qpk-configuration). Plain static bundle metadata is insufficient.

```bash
quack bundle ./runtime/chapter-2 --config ./quack.runtime.config.js --output ./dist/runtime.chapter-2.qpk --format qpk --sign-key ./keys/runtime-private.pem --sign-key-id release-2026-01
quack verify ./dist/runtime.chapter-2.qpk --public-key ./keys/runtime-public.pem --require-signature --key-id release-2026-01
```

`quack verify` checks unsafe paths, duplicate paths, manifest bounds, asset and variant hashes, manifest `merkleRoot`, runtime integrity metadata, signature algorithm, keyId, and ECDSA signature validity.

## Web Runtime Wiring

Use the Web trust policy and runtime loaders in browser apps:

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

Blob fallback is intentionally explicit. If runtime JS modules do not have same-origin URLs and must be imported from verified bytes, set `allowBlobFallback: true` and also set Vite `webSecurity.csp.allowRuntimeBlobModules: true`. This adds `blob:` to `script-src`.

## Live Audio Effects

[Live audio effects](../../packages/plugins/audio/README.md#live-effects) run a small WebAssembly module in an audio worklet. Games that use them need `'wasm-unsafe-eval'` in `script-src`. Set `webSecurity.csp.allowWebAssembly: true` in Vite, or `allowWebAssembly: true` in `createQuaCspPolicy()`. The setting is off by default. It allows WebAssembly to compile, but not `eval()` or other JavaScript from strings.

The worklet is a file of the game's own build, so `'self'` covers its URL. Browsers offer worklets only on HTTPS and localhost. When either condition is missing, tracks play without their effect and the console shows one warning.

## Vite Web Security

Enable static CSP/SRI generation in `@quajs/vite-plugin`:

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

Build output includes:

- `qua-security/csp.txt`
- `qua-security/csp-meta.html`
- `qua-security/headers.json`
- `qua-security/nonce-node-middleware.js`
- `qua-security/security-manifest.json`

Hash mode is the default for static CDN deployment. Nonce mode is for SSR, edge functions, or a custom server that can replace `__QUA_CSP_NONCE__` per request.

Trusted Types are opt-in through `trustedTypes: true`, which adds `require-trusted-types-for 'script'` and `trusted-types quaengine`. Current official renderers avoid HTML string sinks by default, so this is a deployment hardening option rather than a runtime requirement.

## Deployment Notes

Static CDN:
Use `qua-security/csp.txt` as the `Content-Security-Policy` response header. Prefer headers over meta tags when your host supports them.

Cloudflare Pages:
Create `_headers` with:

```txt
/*
  Content-Security-Policy: <contents of qua-security/csp.txt>
```

Cloudflare Workers:
Read or inline the generated CSP string and set `response.headers.set('Content-Security-Policy', csp)`.

Netlify:
Create `_headers` with the same `Content-Security-Policy` header. Netlify also supports a `netlify.toml` headers block.

Node/self-hosted:
Use the generated nonce middleware for nonce/both mode, or set the static hash CSP string directly for hash mode.

Avoid `unsafe-eval` and `unsafe-inline` in production. Runtime QPK JavaScript should be accepted only after QPK integrity and signature verification.
