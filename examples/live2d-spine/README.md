# `@quajs/example-live2d-spine`

Real WebGL showcase & end-to-end smoke test for `@quajs/plugin-live2d`, `@quajs/plugin-spine`, `@quajs/renderer-web/plugins/live2d` (`createCubismWebDriver`), and `@quajs/renderer-web/plugins/spine` (`createSpineWebGLDriver`) using publicly available official Live2D Cubism 5 & Spine 4.2 sample assets.

## Licensing Hygiene

No third-party SDK scripts or proprietary model binaries are checked into Git. Everything external is downloaded on demand into the gitignored `.cache/` directory via `scripts/fetch-assets.mjs`:

- **Live2D Cubism SDK for Web Core (5.1.0)**: `https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js`
- **Live2D Official Sample `Haru` & `Rice`**: `https://github.com/Live2D/CubismWebSamples`
- **Spine 4.2 WebGL Runtime (`@esotericsoftware/spine-webgl@4.2.66`)**: `https://unpkg.com/@esotericsoftware/spine-webgl@4.2.66/dist/iife/spine-webgl.js`
- **Spine 4.2 Official Samples (`mix-and-match-pro.json` & `spineboy-pro.skel`)**: `https://github.com/EsotericSoftware/spine-runtimes/tree/4.2/examples`

Please ensure you follow Live2D's and Esoteric Software's respective SDK/sample licenses when distributing any production game builds.

## Scene Coverage

1. **`rice-familiar` (Live2D Standalone `scene` plane)**: `Rice.model3.json` rendered directly on the stage scene plane with `Idle` loop.
2. **`haru` (Live2D Character)**: `Haru.model3.json` bound via `character.metadata.live2d`, testing `expressionMap`, `TapBody` motion completion (`wait: true` via `MOTION_ENDED`), and `ParamMouthOpenY` dialogue lip-sync.
3. **`mina` (Spine Character)**: `mix-and-match-pro.json` (`mix-and-match-pma.atlas`) bound via `character.metadata.spine`, testing composite multi-skin switching (`casual` / `dress` / `cape`), simultaneous track `0` + track `1` (`blink`) blending, and track `4` lip-sync (`aware`).
4. **`spineboy-guard` (Spine Binary `.skel` Standalone `stage` plane)**: `spineboy-pro.skel` (`spineboy-pma.atlas`) testing binary skeleton parsing, non-loop `jump` completion (`wait: true` via `ANIMATION_ENDED`), and Save/Clear/Reload restoration across both plugins.

## Sharpness Check

The smoke test resizes the page to 3840x2160 at DPR 1, 1280x720 at DPR 1.5, 960x540 at DPR 2 and 390x844 at DPR 3. Each model canvas must have one pixel for every physical pixel it covers. Screenshots go to `output/`.

## Commands

```bash
# Build workspace dependencies first on a fresh checkout
pnpm exec turbo run build --filter=@quajs/example-live2d-spine^...

# Download public SDKs & official sample models into .cache/
pnpm --filter @quajs/example-live2d-spine fetch-assets

# Launch interactive Vite dev server
pnpm --filter @quajs/example-live2d-spine dev

# Fetch assets, typecheck + build, and run headless Chromium WebGL + screenshot verification
pnpm --filter @quajs/example-live2d-spine smoke
```
