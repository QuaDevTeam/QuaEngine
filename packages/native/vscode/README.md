# Qua Native Authoring

The extension provides language support for QuaUI stylesheets in `.qss` files. It uses the shared QSS compiler for diagnostics, completion, hover and formatting. TypeScript handles `.tsx` components, rust-analyzer handles Rust, and VS Code uses its SCSS language mode for `.qss.scss` files.

Find [`quajs.qua-native-authoring`](https://marketplace.visualstudio.com/items?itemName=quajs.qua-native-authoring) in the Extensions view or run `code --install-extension quajs.qua-native-authoring`.

## Commands

- `Qua Native: Format Document` runs the active editor formatter.
- `Qua Native: Validate Open QSS Documents` syncs the compiler settings and opens the Problems view.
- `Qua Native: Fix All Asset References` removes QSS image declarations whose package asset is invalid or missing from the active stylesheet. A quick fix is also available at each diagnostic.
- `Qua Native: Restart Language Server` restarts the QSS language server.

## Settings

- `quaNative.lint.strictComponents` (default `true`): warn when QSS selectors reference PascalCase components outside the registered QuaUI element set.
- `quaNative.lint.allowPreviewFeatures` (default `false`): allow planned QSS properties that are not yet supported by current `native-wgpu` UI surface capabilities.
- `quaNative.lint.maxSelectorDepth` (default `3`, `1–8`): maximum selector combinator depth (descendant/child segments) before reporting an error diagnostic.
- `quaNative.format.indentSize` (default `2`, `2–8`): number of spaces per indentation level when formatting `.qss` documents.
- `quaNative.format.insertFinalNewline` (default `true`): ensure formatted `.qss` documents end with a trailing newline.

## Packaging

```bash
pnpm --filter qua-native-authoring vscode:package
```

Maintainers use [GitHub Actions](https://github.com/QuaDevTeam/QuaEngine/actions/workflows/vscode-publish.yml) with OIDC to publish the verified VSIX from the GitHub release to Visual Studio Marketplace.
