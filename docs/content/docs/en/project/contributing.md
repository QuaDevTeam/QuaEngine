---
title: "Contributing"
description: "Build QuaEngine from source, follow repository architecture boundaries, and submit reproducible issues or pull requests."
order: 2
---

## Working from source

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm --dir packages/quaui install --frozen-lockfile
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run lint
```

During day-to-day work, use `--filter` to target only the packages you touched instead of rebuilding the whole repository every time. Keep verification boundaries explicit: mocked unit tests, browser runs, offscreen GPU readbacks, and real window runs test different things and do not substitute for one another.

Follow [Third-party dependencies](/docs/en/project/dependencies) when updating packages, check workspace status with `pnpm deps:report`, and update [Host versions and compatibility](/docs/en/platforms/compatibility) whenever platform SDK versions change.

## Architecture rules

Engine and store own game logic and authoritative state; all module communication goes through `@quajs/pipeline`. Non-core features belong in plugins. Shared core packages must not depend on DOM APIs, `Blob`, or platform-specific storage. Dynamic runtime content ships as QPK packages, and every target build activates only the core family for that target.

Read [AGENTS.md](https://github.com/QuaDevTeam/QuaEngine/blob/main/AGENTS.md) at the repository root and the relevant package README before making changes. When you change a user-facing feature, update the matching skill and both Chinese and English documentation in the same change.

## Submitting issues and pull requests

Describe the concrete problem you hit, the updated behavior, the verification commands you ran, and what remains untested. Include a minimal reproduction, target platform, and version numbers. Never attach sensitive logs or unlicensed private assets.

The standalone Editor is licensed under MPL-2.0; read its [contributing guidelines](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/editor/CONTRIBUTING.md) before changing files under `packages/editor/`. For documentation fixes, edit source files under `docs/content/` or the relevant package README and `.zh-CN.md` counterpart directly—do not edit `.generated/`.
