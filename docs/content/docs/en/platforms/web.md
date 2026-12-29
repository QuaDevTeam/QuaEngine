---
title: "Web and framework renderers"
description: "Share one Web lifecycle, DOM projection, and WebAudio runtime across Vue, React, and Svelte adapters."
order: 1
---

## Package layering

`@quajs/renderer-web` owns the controller, snapshot subscriptions, object URL lifetime, logical-stage coordinate conversion, and native DOM plugins (including optional `@quajs/renderer-web/qui` for shared QuaUI surfaces and `@quajs/renderer-web/plugins/asset-loading` for pre-mount loading screens). The Vue, React, and Svelte adapters only provide component ergonomics and framework context; they do not duplicate Web runtime or resource management logic.

| Usage | Documentation |
| --- | --- |
| Direct Web controller and DOM plugins | [Web renderer](/docs/en/reference/renderer-web) |
| Vue reference implementation and composables | [Vue renderer adapter](/docs/en/reference/renderer-vue) |
| React and external store subscriptions | [React renderer adapter](/docs/en/reference/renderer-react) |
| Svelte actions and readonly stores | [Svelte renderer adapter](/docs/en/reference/renderer-svelte) |

## Styling stays in your project

Official renderers do not auto-import visual CSS. Vue projects can explicitly import the optional `styles/base.scss`, `styles/default.scss`, and `styles/story-tree.scss` entry points and override them with project stylesheets. If you replace the visual styling completely, preserve the semantic DOM structure, stable class names, accessibility attributes, and `data-qua-input-ignore` regions.

## Assets and caching

Asset bytes, storage, network fetches, and object URLs live in platform adapters. All browser-specific APIs stay inside `@quajs/assets-web` rather than entering `@quajs/assets`. Development Vite VFS and production QPK bundles are two separate loading paths—test both before shipping.

## Pre-deployment checks

If you are embedding the story viewport inside an existing web page or app, follow [Embedding in existing apps](/docs/en/guides/embedding) to scope input listeners, handle singleton sessions, isolate per-account storage, and verify teardown order. Check [Host versions and compatibility](/docs/en/platforms/compatibility) as well.

Before release, check site subpaths, static asset MIME types, cache headers, SRI, CSP (for games using live audio effects, enable `webSecurity.csp.allowWebAssembly` in `@quajs/vite-plugin` or `allowWebAssembly: true` in `createQuaCspPolicy` to add `'wasm-unsafe-eval'`), and Runtime QPK signing configuration. Only enable Blob module fallback explicitly when you need it; do not disable production trust verification to work around setup issues.

Further reading: [Web security guide](/docs/en/security/web-security), [Building and releasing](/docs/en/guides/releasing), and [Web asset adapter](/docs/en/reference/assets-web).
