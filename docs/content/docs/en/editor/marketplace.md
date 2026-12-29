---
title: "Install and publish plugins"
description: "Understand runtime versus devtools extensions, install verified package versions, and publish your own plugin."
order: 10
---

## What plugins provide

Packages declare `runtime`, `devtools`, or both under `package.json.quajs.extension` (schema 1). Runtime provides in-game behavior, while devtools adds editor panels or project indexers. Installing a package into your dependencies does not automatically wire its runtime into your game engine.

Character Browser, Animation Editor, Voice Studio, and Novel Writer ship built into the editor. Always evaluate third-party packages and their permissions yourself: Registry static checks and optional AI screening help catch common issues, but they are neither a security sandbox nor a malware guarantee.

## Install and enable

1. Open a project and select Plugins (**插件**) in the activity bar (or run Plugin Marketplace / **插件市场** from the command palette; it opens as a dockable view without hiding navigation or open files).
2. Review the package name, exact version, capability type, source, and review status.
3. Install through your project's npm or pnpm workflow. Exact versions are pinned and install lifecycle scripts are disabled (Yarn projects should install through their own Yarn workflow).
4. Review dependency updates, devtools enablement, and any required runtime wiring in your game entry. Toggling editor devtools never rewrites your story files.

Official badges are granted solely by the Registry's verified allowlist, never by an `@quajs` scope or custom JSON catalog. Even when discovered via a custom catalog, installations still go through the selected Registry's review check. If you cancel mid-install, inspect `package.json` and your lockfile in case the package manager already wrote partial changes.

## Publish a plugin

Open the plugin package directory directly (no game manifest needed), open the Plugins (**插件**) view from the activity bar, switch to its Publish (**发布**) tab, and click Sign in with GitHub (**使用 GitHub 登录**). Next, click Generate Ownership Claim (**生成认领声明**), review the undoable `package.json` draft, and save it.

Build your plugin, sign in to npm locally, and click Pack and Inspect Files (**打包并检查文件**) to verify the exact tarball name, version, file list, and SHA-512 digest before clicking Publish `<version>` to npm (**发布 `<version>` 到 npm**) on that same staged archive. npm authentication stays local: Registry never sees your npm token, and any OTP stays in main-process memory only for that publish call.

Once the release is live under npm's `latest` tag, click Submit Published Package (**提交已发布的包**) to register it with Registry. Ownership claims expire after 24 hours and are consumed on initial registration (routine updates do not require re-claiming). Pre-releases publish under `next`, so promote a stable version to `latest` before submitting. Any `package.json` edit requires repacking; if you cancel near the end of publishing, check npm before retrying in case npm already accepted the tarball.

Packages that include `"quaengine-plugin"` in `package.json.keywords` alongside a valid `quajs.extension` declaration are also automatically discovered from npm by the Registry cron job and listed once they pass all integrity, tarball, and automatic review checks. Authors can still claim ownership at any time through the editor's claim workflow.

## Review and recovery

If a package is hidden after review, read the reason shown in the UI, fix the issue, and publish a new version for automatic re-review. Routine updates work automatically, though changing npm maintainers can require publishing a fresh claim. If login fails, check your OS secure storage (Keychain / Credential Manager), Registry URL, and network. The editor never falls back to plaintext credentials.

See the [Registry reference](/docs/en/editor/registry) for ownership, review, sync, and operational details, and the [editor plugin contract](/docs/en/design/editor-plugins) for extension APIs. Dynamic runtime game content still travels through Runtime QPKs and engine activation; marketplace installation does not replace package trust or state migrations.
