# create-qua-game

Project scaffolding CLI for QuaEngine visual novel games and plugins.

## Usage

```bash
# From npm:
pnpm create qua-game@0.4.0 my-game
# or
npx create-qua-game@0.4.0 my-game

# From a source checkout:
pnpm --filter create-qua-game build
node packages/build/create-qua-game/bin/create-qua-game.cjs my-game --no-install
```

When you select pnpm, both starters write `pnpm-workspace.yaml` before installation, including with `--no-install`. They allow the install script for `@parcel/watcher@2.6.0`. The Vue starter also allows `lzma-native@8.0.6`. Review new versions with `pnpm approve-builds` if pnpm prompts after an upgrade. The CLI preserves an existing workspace file even with `--force`.

### Options

| Option                       | Description                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `-t, --template <name>`      | Starter template (`visual-novel-vue` or `plugin`). Default: `visual-novel-vue`     |
| `--list-templates`           | Print available templates and exit                                                 |
| `--install` / `--no-install` | Install or skip dependency installation after scaffolding                          |
| `--package-manager <pm>`     | Package manager (`pnpm`, `npm`, or `yarn`). Default: detected user agent or `pnpm` |
| `--force`                    | Allow writing into a non-empty target directory                                    |
| `-y, --yes`                  | Accept defaults and skip interactive prompts                                       |
| `--dry-run`                  | Print files that would be created without writing to disk                          |
| `-h, --help`                 | Show CLI help                                                                      |
| `-v, --version`              | Show package version                                                               |

## Templates

- **`visual-novel-vue`** (default): Vue 3 + Vite starter wired to QuaEngine, QuaScript, `@quajs/renderer-vue/plugins/preset`, Vite dev VFS in development, verified QPK asset loading (`asset-manifest.json`) in production, hash CSP/SRI via `@quajs/security-web`, and Quack asset bundling.
- **`plugin`**: TypeScript runtime plugin and optional Lit + scoped Sass editor panel with `quajs.extension` publication metadata. Plugin projects build with `npm run build` and have no game preview.

Official renderer packages also include `@quajs/renderer-react` and `@quajs/renderer-svelte`; the built-in CLI game template currently targets Vue.

## Registry & Editor Notes

- Standalone CLI projects install published `@quajs/*` packages (`^0.4.0`, with QuaUI `0.3.0` and QuaAudio and QuaLix `0.2.0`) from your configured npm registry, published via GitHub Actions and npm Trusted Publishing (OIDC + provenance, `.github/workflows/npm-publish.yml`).
- Creating a project from **File → New Project** in [QuaEngine Editor](../../../docs/content/docs/en/getting-started/index.md) instead vendors portable local SDK archives into `vendor/quajs`, which is useful for offline setups or testing unpublished workspace builds.
