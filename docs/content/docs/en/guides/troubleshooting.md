---
title: "Runtime and build troubleshooting"
description: "Diagnose blank previews, unrecognized decorators, branching jumps, silent audio, letterboxing, and target build errors."
order: 7
---

## Blank preview or stuck on loading

Open the terminal and browser console first to check whether a startup error is hidden behind the UI. Next, verify that the initial scene actually started, the asset root path is right, and the renderer is subscribed to engine projections. If development preview works while production fails, inspect the generated asset manifest and CSP response headers before editing scripts.

## Unrecognized decorators

Confirm that the feature package exports a `./script-compiler` entry point and that your project's compiler configuration discovers it. Check decorator spelling, argument syntax, and any stray blank lines between a decorator and the following statement. Calling `.use(new Plugin())` at runtime does not register build-time decorators with the script compiler.

## Choices do not jump to the expected branch

Check the target syntax and whether that target is registered. `- Go to the seaside -> nodeName` requests a jump and does not create `nodeName` automatically; a choice without a target simply continues to the next line. When jumping to a node inside a runtime package, verify that the QPK is active and that the node metadata preserves its package provenance.

## No audio playback

On Web, click the page first to rule out browser autoplay blocking before `AudioContext` unlocks, then check the audio codec, bundle path, bus gain, and active audio intent. On Cocos, Godot, Unity, or Native, check the target host's audio backend directly instead of applying browser unlock rules.

## Black bars around the stage on mobile

The logical stage scales proportionally at a fixed aspect ratio, so horizontal or vertical letterboxing is expected. Do not crop the stage or change its logical width to fill the screen. If you want vertical phone framing, switch to the `portrait` layout preset and compose UI inside its safe area.

## Rust/wgpu Native fails to load asset bundles after an upgrade

Check that `javascriptcore`, `jscVersion`, signing host, and module metadata in `target-bundle-manifest.json` match the current native binary. Clean and regenerate affected build outputs after an upgrade rather than re-enabling the removed QuickJS path.

Godot uses a separate GDExtension host with Hermes or QuickJS. Troubleshoot Godot builds by verifying the host OS/architecture dynamic library, static QPK hashes, and `target-bundle-manifest.json` instead of Native JSC metadata; see [Godot standalone projects](/docs/en/platforms/godot).

## Dependency installation blocked by security policies

Preserve the full error output and exact package versions, then check them against the registry source and existing lockfile rather than disabling security policies. Note that the documentation site has its own lockfile and project setup, so previewing docs does not require reinstalling the main repository's game dependencies.

## Reporting a reproducible issue

Include your OS, Node and pnpm versions, target platform, Git commit hash, a minimal script or folder structure that triggers the problem, full reproduction steps, and the raw error output. Strip API keys, private story text, and unlicensed assets before uploading logs or project snippets.
