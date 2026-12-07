## Summary

<!-- Describe what this PR changes and why. Link related issues below. -->

- Related issue: <!-- Closes #123 / Refs #123 / N/A -->

## Type of Change

- [ ] `feat` — New feature or capability
- [ ] `fix` — Bug fix
- [ ] `docs` — Documentation or README update
- [ ] `refactor` — Code change without behavior change
- [ ] `test` — Adding or updating tests
- [ ] `ci` / `build` / `chore` — Tooling, workflows, or maintenance

## Affected Areas & Targets

<!-- Check all that apply -->

- [ ] Core (`@quajs/engine`, `store`, `pipeline`, `assets`, `render-core`)
- [ ] Plugins (`packages/plugins/*`, `packages/game/*`)
- [ ] Build / CLI (`quack`, `script-compiler`, `vite-plugin`, `create-qua-game`, `language-server`)
- [ ] Web (`renderer-web`, `vue`, `react`, `svelte`)
- [ ] Cocos (`renderer-cocos`, `cocos-host`, `assets-cocos`, `store-cocos`)
- [ ] Godot (`renderer-godot`, `godot-host`)
- [ ] Unity (`renderer-unity`, `unity-host`)
- [ ] Native (`packages/native/*`)
- [ ] Editor (`packages/editor/*` — MPL-2.0)
- [ ] Documentation (`docs/`, `README*`)

## Verification

### Commands Run

<!-- Paste the exact build, typecheck, lint, test, or smoke commands you ran -->

```bash
# e.g.
# pnpm --filter <pkg> build
# pnpm --filter <pkg> test -- --run
# pnpm run lint
```

### Not Verified / Known Scope Limits

<!-- Be explicit about what was NOT run (e.g. Unity Editor / Player, Windows/Linux native window, physical iOS/Android device). -->

- None / List untested targets or hosts here.

## Checklist

- [ ] PR title follows [Conventional Commits](https://www.conventionalcommits.org/) (e.g. `feat(scope): summary`, `fix(scope): summary`).
- [ ] Architecture boundaries in [AGENTS.md](AGENTS.md) are preserved (engine/store owns state, `@quajs/pipeline` is the sole bus, target cores stay mutually exclusive, logical stage coordinates are used).
- [ ] User-facing changes update matching bilingual docs (`docs/content/` or package READMEs — never `docs/.generated/`) and `.codex/skills/*/SKILL.md`.
- [ ] Changes under `packages/editor/` comply with [packages/editor/CONTRIBUTING.md](packages/editor/CONTRIBUTING.md) (MPL-2.0).
- [ ] No secrets, personal data, or proprietary `demo/` / reserved brand assets are included.
