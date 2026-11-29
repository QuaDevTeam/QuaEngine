# Qua Native Authoring

The extension provides language support for QuaUI stylesheets in `.qss` files. It uses the shared QSS compiler for diagnostics, completion, hover and formatting. TypeScript handles `.tsx` components, rust-analyzer handles Rust, and VS Code uses its SCSS language mode for `.qss.scss` files.

## Commands

- `Qua Native: Format Document` runs the active editor formatter.
- `Qua Native: Validate Open QSS Documents` syncs the compiler settings and opens the Problems view.
- `Qua Native: Fix All Asset References` removes QSS image declarations whose package asset is invalid or missing from the active stylesheet. A quick fix is also available at each diagnostic.
- `Qua Native: Restart Language Server` restarts the QSS language server.
