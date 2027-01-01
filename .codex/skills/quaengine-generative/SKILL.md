---
name: quaengine-generative
description: Standardized ACP + MCP generative runtime QPK orchestration, zero-source-disclosure context extraction, multi-stage Dry-Run verification, and topological base-game upgrade migration via `@quajs/generative`.
---

# `@quajs/generative` Skill

## Responsibility
`@quajs/generative` provides the standardized, project-extensible TypeScript pipeline for generating, verifying, signing, and migrating **Generative Dynamic Runtime QPK Packages** using standard **ACP (Agent Client Protocol)** agents and the **QuaEngine MCP Server** (no proprietary LLM harness).

## Key Capabilities & Boundaries
- **Zero-source-disclosure (`disclosurePolicy: 'player-safe'`)**: Uses build-time `host-sdk.json` (`buildHostSdkArtifact` from `@quajs/quack`, `.d.ts`-only), filters out `externalAccess: 'private'` scopes and unvisited/locked story nodes, and confines ACP reverse `fs/*` operations to an ephemeral workspace via `createScopedWorkspaceFsGatekeeper`.
- **Standard ACP + MCP**:
  - `AcpJsonRpcClient`: standard JSON-RPC 2.0 ACP client (`initialize`, `session/new`, `session/prompt`, `session/update`, `session/cancel`) with sandboxed `fs/read_text_file`, `fs/write_text_file`, `fs/list_directory`.
  - `QuaGenerativeMcpServer`: exposes `qua_inspect_context`, `qua_validate_draft`, `qua_generate_asset`, and `qua_finalize_package`. Generated assets join the package of the next draft. Draft files with the same canonical path win.
- **Agent sessions**:
  - Agent failures resolve as `ok: false` with stage `agent` (`agent-timeout`, `agent-failed`, `agent-stopped`). Host errors reject. Check for a finalized package after every turn, however it ended.
  - `turnTimeoutMs` (default 30 minutes, `0` = none) limits one turn. On expiry the client sends `session/cancel` and waits 10 s.
  - Delete the workspace only after the agent is idle or its stream has ended. Otherwise keep it and report `workspace-kept` and `workspaceRoot`. Transports must resolve `close` after the process has exited.
  - `session/request_permission` is declined unless `onPermissionRequest` selects an option.
  - The host sets bundle name, versions, build number, `priority` and the source snapshot (`constrainDraft`). Add new identity or load-order fields there.
- **5-Stage In-Memory Verification (`verifyDraftInMemory`)**:
  1. Virtual-FS TypeScript check against Host SDK + upstream package `contract.d.ts`
  2. Static QSS analysis via QuaUI `analyzeQssSource`
  3. Project custom `ProjectValidationHook[]`
  4. In-memory QPK build & Quack gatekeeper (`buildRuntimePackageBuffer`, additive/native/slash-key/P-384 checks)
  5. Run a fresh QuickJS WebAssembly VM (a sandbox for untrusted source; players still run Hermes on Native) with a bounded heap and interrupt deadline. Only the prebuilt engine and in-memory package modules enter the VM. Project callbacks and signing keys stay in the host. Headless `QuaEngine` Dry-Run (`@quajs/assets-memory` + `UiSurfacePlugin` + `StoryGraphPlugin`): mounts upstream QPKs, activates/upgrades draft, renders every `uiSurface`, validates for wgpu (`validateUiSurfaceForWgpu`), probes TSX callbacks with the payloads renderers send (`src/dry-run-probes.ts`), verifies Save/Load/Rollback, runs every script step (each choice and locale variant) and scene, and unloads cleanly.
     - Limits: 5 s per unit, 60 s in total, heap of 96 MiB plus 5x the package bytes. Media is hashed by the host.
     - Errors: `script-load-failed`, `script-failed`, `scene-failed`, `missing-relative-import`, `undeclared-module`. Warnings for what the VM cannot know: `story-wait-unverified`, `story-host-value-unverified`, `story-target-unverified`.
     - List new QuaUI components in `VIRTUAL_AMBIENT_CORE_DTS` (`src/verifier.ts`). Reject the ones that do not work on every renderer, such as `FilePicker`, in `src/surface-validation.ts`.
     - Host modules are stubs. Declare them in the Host SDK. Pass `storyInputs` when scripts or scenes need values from the game.
     - The guest bundle is built from the workspace packages' `dist`. Rebuild changed engine or plugin packages before testing.
     - Guest globals such as timers live in `src/dry-run-environment.ts` and must behave like the platform ones.
- **Dual-Mode ECDSA P-384 Signing**:
  - `createLocalDeviceP384Signer` for offline/player-side per-device P-384 keypairs.
  - `createRemoteAttestationSigner` for server-attested P-384 signing.
- **Topological Base-Game Upgrade Migration (`migrateRuntimePackage`, `migratePackageGraph`)**:
  - Reads embedded `sourceSnapshot` from existing QPKs, topologically sorts dependent packages (upstream `A@1->2` migrated first, feeding `A@2`'s updated `contract.d.ts` into downstream `B@1->2`), and verifies atomic `upgradeRuntimePackage` scope preservation during Dry-Run.

## Project Extension Hooks

Migration carries forward every asset except code and stylesheets, including `data/`, and lists them as `migrationSource.retainedAssetPaths`. It also keeps `priority`, `contentMode` and `activationMode`. Draft files replace matching canonical asset names. Exercise both retained and explicitly replaced assets when verifying a package graph.
- `ProjectContextContributor`: inject domain-specific world/lore/mechanics context (respecting `disclosurePolicy`).
- `ProjectValidationHook`: add project balance/narrative/safety lint rules before signing.
- `ProjectAssetGenerator`: wire image/audio/character generators to `qua_generate_asset`.

## Validation
```bash
pnpm --filter @quajs/generative build
pnpm --filter @quajs/generative typecheck
pnpm --filter @quajs/generative exec vitest run
```

Before publishing, install the packed tarball alongside its released QuaEngine dependencies in a clean consumer. Import `QuaGenerativeMcpServer` in Node.js and type-check the import with TypeScript `NodeNext`.

## Review Checklist
- Never expose host game `.ts`/`.tsx`/`.qs` source files or locked story graph nodes in `player-safe` mode.
- Never allow ACP `fs/*` handlers to escape `workspaceRoot` (guard `..`, absolute paths, and symlinks).
- Always verify drafts through `verifyDraftInMemory` before signing with ECDSA P-384 (`ecdsa-p384-sha384`).
- Keep `@quajs/generative` Apache-2.0 and completely independent of renderer DOM/framework state.
