# Contributing to QuaEngine

Thank you for your interest in contributing to **QuaEngine**!

For the full, always-up-to-date contributor guide, read our documentation:

- **English:** [Contributing Guide](https://quaengine.com/docs/en/project/contributing/) ([source](docs/content/docs/en/project/contributing.md))
- **简体中文:** [参与共建指南](https://quaengine.com/docs/project/contributing/) ([source](docs/content/docs/project/contributing.md))
- **Architecture & guardrails:** [Architecture Overview](https://quaengine.com/docs/en/design/) · [AGENTS.md](AGENTS.md)
- **Standalone Editor (`packages/editor/`, MPL-2.0):** [packages/editor/CONTRIBUTING.md](packages/editor/CONTRIBUTING.md)

## Quick Start

Use **pnpm 12.30.1** with Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`. CI uses the latest 22.x release.

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
# Once per machine for Native, Godot, Unity, and Quack tests (requires Rust/Cargo, Python 3, CMake, and a C++ compiler; QuaLix media tests also use FFmpeg 9):
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot

pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run test
```

## Submodule Repositories

The following packages are maintained in their own repositories and linked here as Git submodules. Please submit code changes for them upstream first:

- **QuaUI** (`packages/quaui`): [QuaDevTeam/QuaUI](https://github.com/QuaDevTeam/QuaUI)
- **QuaAudio** (`packages/quaaudio`): [QuaDevTeam/QuaAudio](https://github.com/QuaDevTeam/QuaAudio)
- **QuaLix** (`packages/qualix`): [QuaDevTeam/QuaLix](https://github.com/QuaDevTeam/QuaLix)

## Pull Request Checklist

- **PR title** follows [Conventional Commits](https://www.conventionalcommits.org/) (enforced by CI), e.g. `feat(engine): ...`, `fix(create-qua-game): ...`, `docs(design): ...`, with no trailing period. PR checks also reject empty PR descriptions.
- **Architecture boundaries** from [AGENTS.md](AGENTS.md) are respected (engine owns state, `@quajs/pipeline` is the sole bus, target cores stay mutually exclusive).
- **Verification** commands you actually ran (and any untested target platforms) are listed clearly in the PR description.
- **Docs & skills** are updated together for user-facing changes (edit `docs/content/` or package READMEs; never edit `docs/.generated/`).
- **Licensing** follows each area's terms, including Apache-2.0 for core packages, MPL-2.0 for the Editor, the [Demo license](demo/LICENSE) for game-specific code and content, and the [brand policy](TRADEMARKS.md). For Demo contributions, confirm ownership and agree on written permissions with the maintainers before submission. Do not include private production files or permission records in a public PR.
