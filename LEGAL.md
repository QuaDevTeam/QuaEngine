# Legal Overview

This file summarizes the licensing and rights boundaries for QuaEngine. It is
only a convenience overview. The applicable license text, notices, and written
agreements control if there is any conflict.

## Source Code

QuaEngine source packages are licensed under the Apache License, Version 2.0,
unless a file, package, or directory states otherwise.

| Area | License |
| --- | --- |
| `packages/core/**` | Apache-2.0 |
| `packages/game/**` | Apache-2.0 |
| `packages/platform/**` | Apache-2.0 |
| `packages/render/**` | Apache-2.0 |
| `packages/native/**` (JS packages and Rust crates including `quajs_audio_effects`, `quajs_audio_hrtf`, `quajs_hermes`, `quajs_native_app`, `quajs_native_runtime`, `quajs_wgpu_renderer`) | Apache-2.0 |
| `packages/services/**` (`@quajs/generative` and Registry Worker) | Apache-2.0 |
| `packages/utils/**` | Apache-2.0 |
| `packages/quaui`, `packages/quaaudio`, `packages/qualix` (companion Git submodules) | Apache-2.0 |
| `packages/editor/**` (first-party IDE source, including built-in plugins) | [MPL-2.0](packages/editor/LICENSE) |
| `packages/build/script-compiler` | Apache-2.0 |
| `packages/plugins/**` | Apache-2.0 |
| `packages/build/create-qua-game` | Apache-2.0 |
| `packages/build/create-qua-game/templates/**` | Apache-2.0 |
| `packages/build/language-server` | Apache-2.0 |
| `packages/build/project-inspector` | Apache-2.0 |
| `packages/build/quack` | Apache-2.0 |
| `packages/build/vite-plugin` | Apache-2.0 |
| `packages/build/vscode-quascript` | Apache-2.0 |
| `examples/**` (first-party example code; third-party SDKs and models fetched on demand retain vendor terms) | Apache-2.0 |

### Standalone IDE

The first-party source files under `packages/editor/` are covered by MPL-2.0,
including `core`, `ui`, `controls`, `electron`, `character`, `animation`,
`novel-writer`, `voice-studio`, and `release`, their tests, build scripts,
configuration, documentation, and bundled agent instructions.
See [the IDE notice](packages/editor/NOTICE) and
[licensing guide](packages/editor/README.md#开源许可与社区共建).
The repository-root Apache license is not an alternative license for this code.
Third-party materials retain their own licenses and notices. Shared engine,
compiler, language-service, inspector, and VS Code extension packages outside
`packages/editor/` retain their existing licenses; using them in the IDE does
not relicense them.

MPL permits commercial use, modification, and redistribution. When distributing
covered source, keep it under MPL and preserve the required notices. When
distributing executable forms, make the corresponding covered source, including
modifications, available to recipients and tell them how to obtain it as required
by MPL Sections 3.1 and 3.2. Separate files that contain no MPL-covered code may
use other licenses as part of a Larger Work (Section 3.3).

Private modifications and server-only use without distributing covered software
do not, by themselves, require source disclosure under MPL. Sending changes
upstream is encouraged but not required. Using the IDE to create a game, story,
or other output does not by itself put that output under MPL; inclusion of
covered source remains subject to its license. Names and brand assets remain
subject to the separate trademark policy below.

## Trademarks And Brand Assets

Open-source software licenses used by QuaEngine do not grant trademark, logo,
icon, badge, package scope, or brand asset rights.

QuaEngine, QuaScript, Quack, @quajs, related package scopes, logos, icons,
badges, and visual brand assets are reserved by QuaDevTeam. See
`TRADEMARKS.md`.

## Demo Content

[Call Me Again Tomorrow (明天，请再一次呼唤我)](demo/README.md) is a proprietary
evaluation project. The [bilingual Demo license](demo/LICENSE) covers the
game-specific source and tools, narrative, characters, localizations, visual
and audio works, performances, UI, branding, icons and production materials.
It covers protected portions in documentation, screenshots, QPKs, embedded
modules and exports even when stored outside `demo/`.

Local inspection, building and playback are permitted for evaluating or
demonstrating QuaEngine. Reuse, public hosting, redistribution, adaptations,
model training and voice cloning require separate written permission, subject
to applicable law and existing grants. See the license for the full scope.
Independent games, separately licensed code and [Noto fonts](demo/assets/fonts/OFL.txt)
keep their own terms. The Demo license reserves applicable rights in human
authorship, selection, editing and arrangement without assuming every generated
element or name carries exclusive copyright.

## Third-Party Materials

Third-party dependencies, tools, fonts, media, and generated outputs may be
covered by their own licenses, terms, or service policies. Those separate
licenses and terms continue to apply.

## Contributions

For Demo-specific submissions, agree in writing with the maintainers on
the rights to use, adapt, translate and distribute the contribution before
submitting it. Identify third-party material and relevant permissions. Keep
private contracts, performer consents, voice data and production records
out of the public repository. The default for engine code below does not
supply missing rights to the Demo.

Contributions intentionally submitted to the IDE under `packages/editor/` are
submitted under MPL-2.0. Contributors retain copyright in their work and must
have the rights needed to submit it under that license. See the
[IDE contribution guide](packages/editor/CONTRIBUTING.md).

Unless explicitly stated otherwise, contributions intentionally submitted to
other QuaEngine source packages are submitted under Apache-2.0, consistent with
Section 5 of the Apache License, Version 2.0. Contributions spanning these areas
follow the license of each affected area.
