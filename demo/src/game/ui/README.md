# Shared demo UI

## Loading into the title

`loading.ts` projects the shared loading controls, an optional QPK image and the same title anchors as `screens/title.tsx`. Keep the progress and retry layout usable before any image or font has loaded. The image is a blue-hour variant of the title painting. Both compositions stay fixed through the dissolve.

The Web preflight in `demo/index.html` and `src/game/styles/asset-loading.scss` uses the same 1920 × 1080 title and progress positions before JavaScript starts. The dev server supplies one VFS background for both preflight and loading. Production starts with the fallback gradient and reads the illustration exclusively from its QPK. Test by delaying the entry script and checking the title and artwork through the first interactive menu.

Web mounts the scene outside Vue. `scripts/loading-art-bundle.ts` emits a small static QPK alongside the main pack. Deploy both files referenced by `asset-manifest.json`. The host mounts the menu behind the input guard after title decode. `src/targets/web/title-reveal.ts` fades the loading scene and staggers the menu buttons, respecting reduced motion. Native uses the local startup image and composites the title over the loading surface only when the loader is already visible and the GPU reports the title frame ready. Keep their IDs stable for QUI opacity transitions. Opening video and editor preview use their own entry paths.

Run `pnpm --filter demo test:asset-loading` against a production preview on port 4178 and `pnpm --filter demo test:asset-loading:native` with a desktop display. Check the actual image, the transition and the first usable menu. Include retry, missing artwork, cache hits and a narrow viewport.

## Shared surfaces

The title painting lives on `demo-title-art` below `demo-app-shell`. Menu, chapters, load, settings, credits and quit use the same 220 ms QuaUI page clock. Show the destination before removing its predecessor, and check both repeated close and quick reversal.

The title menu places 制作与鸣谢 between 设置 and 退出游戏. `screens/credits.tsx` keeps the title art and music playing while showing the team, engine and fonts. Voiced builds show the full “Built with Fish Audio” credit on the first screen. The title score adds its own credit independently. Keep the panel usable with neither audio source. The close button, backdrop and Escape all return to the title.

Settings keep the underlying scene live with `hostMode: 'none'`. The reading menu stops automatic advance and skip. The UI session blocks dialogue and choice input while a panel is open. Closing settings by button or Escape must leave the same line, voice and music playing without a return jump. The sound column reads the audio plugin's gain and spatial controls. Only a Native host that reports routes adds the output device field.

Web, Cocos, Godot, Unity, and Native use this one product UI source. `screens/*.tsx` and `app.scss` define the title, toolbar, menu, chapter selection, save/load, credits, and confirmations; `features.ts`, `settings-skin.ts`, `backlog-skin.ts`, and `feature-skin.ts` define plugin surfaces. `session.ts` owns navigation and sends engine/plugin intents.

`surface.ts` resolves TSX plus build-time QSS in logical 1920 × 1080 coordinates. Web `src/game/bootstrap.ts` is a thin Vue stage host over `@quajs/renderer-web/qui`; `src/targets/scene/main.ts` wires the shared scene UI across Cocos (`@quajs/renderer-cocos/qui` via `src/targets/cocos/main.ts`), Godot (`@quajs/renderer-godot/qui` via `src/targets/godot/main.ts`), and Unity (`@quajs/renderer-unity/qui` via `src/targets/unity/main.ts`); Native `src/targets/native/session.ts` provides script/host/frame integration. All five targets consume identical roots, IDs, skins, and intent handling. Base dialogue, character, and background projections continue through the respective engine renderers.

Shared source must not depend on Vue, DOM, native host, or target bootstrap adapters. Assets remain QPK references with provenance. Other projects can opt into this path or use custom Web framework surfaces. Main-menu art, typography, spacing, and behavior should be changed here once.

Validation: `pnpm --filter demo test:ui-surfaces`, demo TypeScript check, production Web build, `scripts/ui-review.mjs`, `scripts/quit-smoke.mjs`, `scripts/story-smoke.mjs`, and from repo root paired `demo/scripts/hud-parity.mjs` / `demo/scripts/render-parity.mjs` with a running native app. Native product availability is still gated separately by `native:e2e`, including actual OS presentation.
