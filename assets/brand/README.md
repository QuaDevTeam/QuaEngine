# QuaEngine brand kit

| | Identity | Master and exports |
| --- | --- | --- |
| <img src="quaengine-icon.png" width="72" height="72" alt=""> | **QuaEngine.** A sakura-pink scriptbook with a rounded spine, a short ribbon bookmark and a Q printed inside an ivory cherry blossom. | [Illustrated master](sakura-scriptbook.webp) · [Small vector mark](quaengine-favicon.svg) · [1024 px PNG](quaengine-icon.png) · [64 px favicon](quaengine-favicon.png) |
| <img src="quaeditor-icon.png" width="72" height="72" alt=""> | **QuaEngine Editor.** A cream pencil crosses the scriptbook on a rose-colored tile. | [1024 px RGBA PNG](quaeditor-icon.png) |
| <img src="mascot.webp" width="72" height="72" alt=""> | **QuaDevTeam.** The pink-haired portrait with the mint hairpin is the development team’s identity. | [Portrait master](mascot.png) · [Organization avatar](quadevteam-icon.png) · [Team wordmark](quadevteam-logo.png) |

## Covers

[![QuaEngine cover with a seaside station illustration](quaengine-readme-light.png)](quaengine-readme-light.png)

| Use | Size | Artwork |
| --- | --- | --- |
| English README | 1600 × 600 | [Light](quaengine-readme-light.png) · [Dark](quaengine-readme-dark.png) |
| 简体中文 README | 1600 × 600 | [浅色](quaengine-readme-zh-light.png) · [深色](quaengine-readme-zh-dark.png) |
| Project banner | 1280 × 640 | [PNG](quaengine-banner.png) |
| Repository social preview | 1200 × 600 | [PNG](quaengine-social.png) |
| Unlettered illustration | 1536 × 1024 | [Seaside platform](seaside-platform.webp) |

The cover pairs STIX Two Text and Songti with an original ImageGen illustration. The pink book in the cover scene echoes the project emblem. Both paper colors use the same print, with a 51 px transparent corner radius on the README images. The small SVG uses fewer ink lines and a 28-unit radius on a 128-unit canvas. Its PNG fallback is rasterized from that SVG. The English and Chinese READMEs select covers with GitHub-compatible `<picture>` markup and a light fallback.

## Export

From the repository root, with Python, Pillow and resvg-py available:

```bash
python3 scripts/brand/export.py
node packages/editor/electron/scripts/build-icons.mjs
```

For an isolated Python environment, prefix the Python command with `uv run --no-project --with Pillow --with resvg-py`. Export uses local fonts. On other systems pass `--title-font /path/to/serif.ttf --font-cjk /path/to/cjk.ttc`. The exporter reads the [scriptbook](sakura-scriptbook.webp), [favicon drawing](quaengine-favicon.svg) and [station illustration](seaside-platform.webp), refreshes the covers, and writes the project placeholders in the Vue starter. The [demo artwork](../../demo/README.md#应用图标) is maintained separately. The docs build copies the web assets from this directory.

- To regenerate only the README covers, run `python3 scripts/brand/readme.py`. Its typeface overrides are `--font` and `--font-cjk`.
- To regenerate only the Editor master, run `python3 scripts/brand/editor.py`. The 824 px continuous-corner tile sits inside a transparent 1024 px canvas with a 100 px inset. This footprint is for flattened desktop icons. See [Apple’s app icon guidance](https://developer.apple.com/design/human-interface-guidelines/app-icons).
- Electron consumes the Editor master for `dist/icons/quaeditor.{png,icns,ico}`. The window and macOS Dock use the PNG. Release packaging selects ICNS for macOS, ICO for Windows and PNG for Linux. Game project manifests specify their own icons.
- To also regenerate the team portrait exports, pass `--team-font '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'` to `export.py`. The original portrait and its [generation prompt](prompts/chibi-mascot-medium.txt) belong to QuaDevTeam. See the [scriptbook prompt](prompts/sakura-scriptbook.txt), [cover prompt](prompts/seaside-platform.txt) and [provenance record](generation.json) for the project artwork.
- The organization [profile avatar](https://github.com/organizations/QuaDevTeam/settings/profile) uses `quadevteam-icon.png`. The repository [social preview](https://github.com/QuaDevTeam/QuaEngine/settings) uses `quaengine-social.png`. Those settings are managed on GitHub.

## Documentation previews

Build the docs, start a fresh production preview and run `node scripts/brand/capture-docs.mjs`. The capture visits the first-scene tutorial in both languages, checks the language and QuaScript highlighting, and records the actual page in both themes. Set `DOCS_TEST_URL` and `CHROME_PATH` to override the preview URL or browser.

[English light](quaengine-docs-en-light.png) · [English dark](quaengine-docs-en-dark.png) · [中文浅色](quaengine-docs-light.png) · [中文深色](quaengine-docs-dark.png) · [Capture metadata and hashes](readme-previews.json)

## Rights

QuaDevTeam reserves these brand assets. Replace starter artwork with the game’s own icons before distribution. See [TRADEMARKS.md](../../TRADEMARKS.md) and [LEGAL.md](../../LEGAL.md).
