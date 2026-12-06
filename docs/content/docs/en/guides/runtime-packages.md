---
title: "Runtime QPK packages"
description: "Deliver new chapters, assets, plugins, and idempotent migrations in signed side-by-side QPK packages."
order: 3
---

## When to use runtime packages

Deliver extra chapters, replacement runtime story modules, or AI-generated scripts and assets as Quack-built QPK Runtime Packages. Runtime packages mount side by side with base bundles, so you do not need to rebuild a monolithic base bundle for incremental updates.

## Lifecycle

1. Build the package with Quack to emit its `runtimePackage` manifest.
2. QuaAssets loads the bundle bytes and checks package identity, hashes, and signatures.
3. `RuntimeContentManager` resolves dependencies and activates script modules, plugins, and story graph deltas.
4. Only idempotent store or plugin migrations declared in the manifest run; player progress is never overwritten arbitrarily.
5. Active view projections, story points, and save slots record their required runtime packages.
6. Before unloading, the engine checks whether the current story point, checkpoints, active projections, or other active packages still reference the package.

The engine exposes `loadRuntimePackage`, `activateRuntimePackage`, `unloadRuntimePackage`, `getRuntimePackages`, `registerScriptModule`, and `runScriptModule`. See [Dynamic Runtime QPK architecture](/docs/en/design/dynamic-runtime-qpk) for arguments and the full manifest schema.

## Continuing the same scene

Multiple QPKs can continue the same scene, route, protagonist, or timeline. Read progress, animation cleanup, background diffs, and voice replay stay package-aware: `contentPackageId` tracks content ownership, and views depending on multiple packages merge their dependencies into `requiredRuntimePackages`.

## Trust checks and target boundaries

In production, dynamically loaded JavaScript and plugin modules run only after integrity and signature verification passes. Browser `Blob`, object URL, dynamic `import()`, and WebCrypto code stays in the Web adapter; engine core receives `runtimeModuleLoader` and `trustPolicy` by injection.

A package manifest may declare compatibility for multiple platforms, but activation evaluates only the block for the active build target. Runtime packages cannot install another target's core or override Native host capability declarations.

The [Godot target](/docs/en/platforms/godot) currently supports build-time static QPKs only and rejects dynamic Runtime Packages and executable modules; regenerate the project after content updates. Engine lifecycle APIs do not mean every host target permits dynamic code execution.

## Saving and unloading

Saves record active runtime package dependencies automatically, and loading checks that required packages are available. By default, `unloadRuntimePackage` rejects packages still referenced by the current story point, checkpoints, active projections, or dependent packages. Reserve `{ force: true }` for teardown, rollback, or deliberate state eviction rather than bypassing dependency checks during normal chapter switches.

Before wiring generated content in production, run a test package through loading, jumping, saving, missing-package errors, and guarded unloading.
