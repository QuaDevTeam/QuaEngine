---
title: "Engineering and release guides"
description: "Organize assets, configure targets, embed story modules, mount runtime packages, and verify release artifacts."
collapsed: true
order: 6
---

## From development to release

| Stage | Guide |
| --- | --- |
| Organize source assets | [Asset workflow](/docs/en/guides/assets) |
| Import PSD sprites and UI skins | [PSD sprite and UI skin authoring](/docs/en/guides/psd-sprite-ui-skin) |
| Define game identity and targets | [Project configuration](/docs/en/guides/project-config) |
| Integrate into an existing app | [Embedding in existing apps](/docs/en/guides/embedding) |
| Hand exported artifacts to a parent project | [Embedding exported modules](/docs/en/guides/exported-module) |
| Load incremental content at runtime | [Runtime QPK packages](/docs/en/guides/runtime-packages) |
| Customize save, load, and rollback | [Custom save, load, and rollback](/docs/en/guides/custom-lifecycle) |
| Build and verify deployments | [Building and releasing](/docs/en/guides/releasing) |
| Diagnose common issues | [Runtime and build troubleshooting](/docs/en/guides/troubleshooting) |
| Maintain toolchains and host baselines | [Third-party dependencies](/docs/en/project/dependencies) · [Host compatibility](/docs/en/platforms/compatibility) |

Pin dependency versions and release targets first, then check asset integrity and player flows. A passing build is only the starting point: verify input, audio, saving, and reload recovery in target browsers or native windows before shipping.
