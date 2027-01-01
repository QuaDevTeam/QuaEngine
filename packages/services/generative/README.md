# @quajs/generative

Standardized ACP + MCP orchestration, in-memory verification, and migration pipeline for generative QuaEngine Runtime QPK packages. Instead of building a proprietary agent harness, `@quajs/generative` drives external coding agents over **ACP (Agent Client Protocol)** while exposing QuaEngine verification and packaging tools over **MCP (Model Context Protocol)**. Host projects plug in domain context contributors, asset generators, and custom validation hooks.

The pipeline runs either on a backend service or locally on a player's device using `disclosurePolicy: 'player-safe'` and a build-time `host-sdk.json` artifact that never discloses game source code.

## Core exports

| Export                                     | Responsibility                                                                                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extractGenerativeContext`                 | Extract a disclosure-filtered snapshot of the Host SDK `.d.ts`, mounted package contracts, active scopes, unlocked player frontier, disabled targets, and faults                                                                            |
| `verifyDraftInMemory`                      | Five-stage in-memory verifier (TS typecheck against Host SDK + upstream `.d.ts`, QSS + Quack additive/native checks, isolated headless QuaEngine dry-run of every script and scene, wgpu surface check, save/load/rollback/migration tests) |
| `validateUiSurfaceForWgpu`                 | Validate compiled `NativeUiSurfaceProjection` trees against wgpu node and surface-key rules                                                                                                                                                 |
| `QuaGenerativeMcpServer`                   | JSON-RPC 2.0 MCP server supporting both stdio ndjson streams and in-process `handleRequest`                                                                                                                                                 |
| `AcpJsonRpcClient`                         | ACP JSON-RPC 2.0 client (`initialize`, `session/new`, `session/prompt`, `session/cancel`, permission requests and gated `fs/*` callbacks)                                                                                                   |
| `AcpResponseError` / `AcpTurnTimeoutError` | Typed error classes for ACP protocol error responses and per-turn prompt timeout expiry                                                                                                                                                     |
| `createScopedWorkspaceFsGatekeeper`        | Restrict ACP agent filesystem reads/writes to the per-draft workspace while blocking path traversal, symlink escapes, secrets, and game source files                                                                                        |
| `createLocalDeviceP384Signer`              | Local-device ECDSA P-384 + SHA-384 signer for client-side generation                                                                                                                                                                        |
| `createRemoteAttestationSigner`            | Remote signing service client that exchanges a draft digest/attestation for a P-384 signature                                                                                                                                               |
| `createAcpGenerativeOrchestrator`          | End-to-end orchestrator providing `generatePackage`, `migrateRuntimePackage`, and topological DAG `migratePackageGraph`                                                                                                                     |

Dry-run executes the headless engine and draft modules inside a fresh QuickJS WebAssembly VM. The host retains filesystem access, network access, project validation callbacks and signing keys. The wgpu check inspects native projection data. It also rejects `FilePicker` (`unsupported-file-picker`), which only opens in browsers.

- **Limits**: five seconds for each unit (activation, a surface, one script step) and 60 seconds in total. The heap is 96 MiB plus five times the size of the packages involved. The host hashes media, so large files do not use up the time limit.
- **Stories**: every declared script runs step by step, once per choice and per locale variant, and every declared scene is entered. Crashes, syntax errors and rejected engine calls are errors: `script-load-failed`, `script-failed`, `scene-failed`.
- **Imports**: `missing-relative-import` and `undeclared-module` are errors. A module counts as declared through a `declare module` block in the Host SDK or `extraAmbientDts`, or as the module of a Host SDK decorator.
- **Callbacks**: each UI callback runs once with the data a renderer sends, such as `metadata.value` for a text field or `metadata.checked` for a checkbox. Callbacks of disabled nodes are skipped.
- **Warnings**: the dry run stubs host modules and does not contain the base game. It reports what it could not check as `story-wait-unverified`, `story-host-value-unverified` and `story-target-unverified`. Test those paths in the game.

Pass `storyInputs` (`{ scripts, scenes }`, keyed by manifest id) to `verifyDraftInMemory` or `generatePackage` when scripts or scenes need values from the game. The result lists `scriptsTested` and `scenesTested`.

## Standard MCP tools

`QUA_MCP_TOOL_DEFINITIONS` registers four tools for ACP agents:

1. `qua_inspect_context`: Inspect disclosure-filtered context sections (`hostSdk`, `mountedPackages`, `activeScopes`, `playerProgressFrontier`, `disabledTargets`, `faultedPackages`).
2. `qua_validate_draft`: Run the five-stage in-memory verification pipeline and return structured `DraftDiagnostic[]` errors so the agent can iterate.
3. `qua_generate_asset`: Invoke the host project's `ProjectAssetGenerator` to synthesize image, audio, character, font, or data assets. They are added to the package the agent validates or finalizes next. A draft file with the same path replaces one.
4. `qua_finalize_package`: Re-verify, sign through the configured `PackageSigner`, and emit a mountable QPK buffer.

## Zero-source-disclosure and signing modes

When generating packages on a player's machine, game source files and unreached story branches must stay hidden:

- Emit `host-sdk.json` at build time with `buildHostSdkArtifact` from `@quajs/quack`. It publishes only public TypeScript declarations, registered Host Actions, public scope schemas, UI slot names, and non-spoiler asset catalog entries.
- Set `disclosurePolicy: 'player-safe'` on `extractGenerativeContext` and the orchestrator:
  - Only the public `hostSdk`, `playerProgressFrontier` (`currentSceneId`, `currentStepId`, `visitedStoryNodeIds`, and `locale`), and public contracts of mounted packages are exposed.
  - Private scopes, host source paths, and unvisited narrative content are excluded.
- Choose a `PackageSigner` that fits your deployment:
  - **Local device key**: `createLocalDeviceP384Signer({ keyId, privateKey })`, paired with a trust policy that grants the device key `trustLevel: 'sandboxed'` or `'trusted'`.
  - **Remote attestation signer**: `createRemoteAttestationSigner({ keyId, attestAndSign })` to request a publisher-signed P-384 signature over a verified draft digest.

## Quick start

```ts
import {
  createAcpGenerativeOrchestrator,
  createLocalDeviceP384Signer,
} from '@quajs/generative'
import { generateP384KeyPair } from '@quajs/quack'

const keys = generateP384KeyPair()
const orchestrator = createAcpGenerativeOrchestrator({
  createAcpTransport: openProjectAgentTransport,
  hostSdk,
  disclosurePolicy: 'player-safe',
  signer: createLocalDeviceP384Signer({
    keyId: 'local-device-1',
    privateKey: keys.privateKeyPem,
  }),
  contributors: [myWorldLoreContributor],
  assetGenerator: myProjectAssetGenerator,
  validationHooks: [myBalanceCheckHook],
})

const generated = await orchestrator.generatePackage({
  packageId: 'gen-sidequest-harbor',
  version: '1.0.0',
  goal: 'Add a harbor fortune-teller side quest with a custom reading panel UI',
  engine,
})

if (!generated.ok || !generated.buffer)
  throw new Error(JSON.stringify(generated.diagnostics))
await engine.loadRuntimePackageFromBytes(generated.buffer, 'harbor.qpk', { activate: true })
```

## Agent sessions

`generatePackage` resolves with `ok: false` when the agent fails. The diagnostic has the stage `agent` and one of these codes:

- `agent-timeout`: a turn took longer than `turnTimeoutMs`, which defaults to 30 minutes. `0` turns the limit off. The agent receives `session/cancel` and ten more seconds, and work it finishes in that time still counts.
- `agent-failed`: the agent exited, or answered with an error.
- `agent-stopped`: the turn ended early, for example with `max_tokens` or `refusal`.

A package the agent has already finalized is returned with `ok: true`, and the problem becomes a warning. Errors from your own code still reject, for example from `createAcpTransport` or the signer.

- **Closing**: for an agent that runs as a child process, let `close` of the transport resolve after the process has exited. The draft workspace is deleted once the agent has stopped. If it may still be writing, the directory stays, a `workspace-kept` warning is added, and `workspaceRoot` in the result names it.
- **Permissions**: `session/request_permission` is declined unless `onPermissionRequest` returns the `optionId` to select. The agent's description of what it wants to do is not verified. This does not sandbox the agent process: it only answers agents that ask.
- **Host-controlled fields**: the bundle name, versions, build number, `priority`, and `hermesAot` (enabled automatically when targeting Native so generated scripts compile to Hermes `.hbc` bytecode) come from your request. The source snapshot is always included. The agent cannot change them in its draft.

## Migrating packages across base-game upgrades

When a base-game or engine update leaves existing player packages in `incompatible-suspended`, pass their embedded `sourceSnapshot` (`data/<pkg>/source-snapshot.json`) and the updated `hostSdk` to `migratePackageGraph` so packages migrate in topological dependency order and hot-upgrade in place:

```ts
const report = await orchestrator.migratePackageGraph(suspendedPackages, {
  targetHostSdk: nextHostSdk,
  engine,
})

if (!report.ok)
  throw new Error(JSON.stringify(report.results[report.failedPackageId!]?.diagnostics))
for (const packageId of report.order) {
  const { buffer } = report.results[packageId]
  if (buffer)
    await engine.upgradeRuntimePackage(packageId, buffer)
}
```

The new version keeps every asset that is not code or a stylesheet, including files under `data/`, unless the agent writes a file with the same path. It also keeps the previous `priority`, `contentMode` and `activationMode`.

During verification, the migration test mounts the previous QPK on an isolated headless target engine, seeds prior scope state, runs `upgradeRuntimePackage`, and verifies scope data and UI restoration.
