---
title: "Maintaining and deploying the docs site"
description: "Bilingual content syncing, strict translation checks, theme overrides, and static Cloudflare Workers deployment for the standalone svedocs workspace."
order: 3
---

## Running locally

From the repository root:

```bash
pnpm --dir docs install --frozen-lockfile
# Skip if Chrome is already installed; Linux CI needs Chromium and CJK fonts
pnpm --dir docs exec playwright install --with-deps chromium
pnpm docs:dev
```

The docs site uses its own pnpm workspace and lockfile, so you do not need Rust, Electron, or the main game dependencies installed. The terminal prints the local preview URL.

## Content structure and bilingual coverage

The site maintains full Chinese and English parity, enforced by `checks.translations: true` in `docs/svedocs.config.ts` and verified on every `svedocs check --strict` run:

- **Handbook guides**: Simplified Chinese files live under `docs/content/docs/`, and English counterparts live under `docs/content/docs/en/`. Standalone pages (home and brand) live under `docs/content/pages/` and `docs/content/pages/en/`. Each pair shares the same relative path and identical `order` and `collapsed` frontmatter.
- **Synced READMEs, design docs, guides, and security notes**: Source files stay in their original directories and are imported as language pairs by `docs/scripts/prepare-content.mjs`. Package and plugin READMEs, engine docs, and files under `docs/design/`, `docs/guides/`, and `docs/security/` use `.md` for English and `.zh-CN.md` for Chinese (except `packages/editor/`, which uses `README.md` for Chinese and `README.en.md` for English).
- **Historical verification records**: Files in `docs/reviews/*.md` are dual-mounted at both `/docs/reviews/*` and `/docs/en/reviews/*` with localized titles, descriptions, and an archive notice banner, while preserving each report's original Chinese or English body verbatim.

`docs/scripts/prepare-content.mjs` rebuilds `.generated/content` on every dev, check, and build run: it injects `source`, `title`, `description`, and generated social `image` frontmatter, wraps English documents in `<div lang="en">`, rewrites relative cross-file links to the matching locale route (falling back to GitHub for files outside the docs site), and copies brand assets from `assets/brand` into `docs/static/brand`. When adding a synced package or design doc, register its bilingual metadata in `prepare-content.mjs`; for handbook edits, modify the Chinese and English files under `docs/content/` directly and never edit `.generated/`.

## Theme customization

`docs/svedocs.config.ts` defines site metadata, navigation, `zh`/`en` locales and UI strings, locale-scoped local search (`scope: 'current'`), SEO, and validation checks. `docs/vite.config.ts` wires the `svedocs` and `sveltekit` plugins (SvelteKit 3, with no separate `svelte.config.js`) and maps component overrides (`Navbar`, `Footer`, `Sidebar`, `DocsShell`, `Error`) to `docs/src/lib/theme`. svedocs handles Markdown compilation, search indexing, routing, code block controls, and machine-readable outputs.

Do not rescan Markdown or build a second search index in page components. The 404 page uses the theme `Error` component with search, home, and common doc links, and `docs/scripts/finalize-build.mjs` copies `build/404/index.html` to `build/404.html` for static hosts; never redirect 404s to `/`. Keep `paths: { relative: false }` in `vite.config.ts` so `404.html` loads root CSS and hydration scripts at any URL depth.

## Social cards and SEO

Each page generates a 1200×630 PNG card with its title, description, route, locale label, and the QuaEngine sakura scriptbook emblem. Layout lives in `docs/scripts/social-template.html` and generation runs via `docs/scripts/social-images.mjs`. Pages can override the card with frontmatter `image` (plus `imageAlt`, `imageWidth`, `imageHeight`, and `imageType`). Generated cards are written to gitignored `docs/static/og` without touching source Markdown.

Site config owns publisher, organization, and brand icon metadata; svedocs outputs canonical URLs, `zh-CN`/`en` language attributes and reciprocal `hreflang` links, `og:locale`, OG/Twitter tags, page and breadcrumb JSON-LD, `sitemap.xml`, and `robots.txt`. The home page supports an independent `seoTitle`. Error pages emit `noindex, follow` and stay out of `sitemap.xml`.

## Checks and builds

```bash
pnpm docs:check
pnpm --dir docs test:markdown
pnpm docs:build
pnpm --dir docs preview
# In another terminal, run browser and navigation checks:
pnpm --dir docs test:smoke
pnpm --dir docs test:seo
pnpm --dir docs test:sidebar
pnpm --dir docs test:editor
```

`pnpm docs:check` runs content preparation, `svelte-kit sync`, `svelte-check`, and `svedocs check --strict` (checking asset links and `checks.translations: true` parity; the workspace uses **svedocs 0.5.0** and **SvelteKit 3**). Generating PNG social cards requires Chrome or Playwright Chromium (`CHROME_PATH` overrides the executable path); after the first run, images are reused by template, text, and asset hash. Linux CI installs Chromium and CJK fonts via `playwright install --with-deps chromium`. Browser smoke suites connect to the running `preview` server (`http://127.0.0.1:4173` by default); restart `preview` after each `docs:build` so its loaded client manifest matches the fresh output.

## Deploying with Wrangler

The production domain is [quaengine.com](https://quaengine.com). `docs/wrangler.jsonc` deploys static output to the standalone `quaengine-docs` Worker bound via Custom Domain (`registry.quaengine.com` runs separately).

Authenticate Wrangler with the Cloudflare account, then run from the repository root:

```bash
# Build and validate Wrangler config without deploying
pnpm docs:check
pnpm docs:build
pnpm --dir docs deploy:check

# Test Cloudflare static routing; run smoke checks in another terminal
pnpm --dir docs dev:worker
DOCS_TEST_URL=http://127.0.0.1:4176 pnpm --dir docs test:smoke

# Re-check, build, and deploy to production
DOCS_SITE_URL=https://quaengine.com pnpm --dir docs deploy
DOCS_TEST_URL=https://quaengine.com pnpm --dir docs test:smoke
```

Wrangler uses the version pinned in the `docs` workspace. Credentials stay in local auth or protected CI secrets and are never committed. `DOCS_SITE_URL` sets canonical URLs and `sitemap.xml` origins and must match the live domain.

Static output is built into `docs/build/`. Workers Assets preserves directory `index.html`, `404.html`, static assets, `sitemap.xml`, and Markdown twins, returning true HTTP 404 responses for unknown paths. Content-hashed app assets get long-term caching; HTML documents do not.

Local search runs without an external service. `/llms.txt`, `/llms-full.txt`, and per-page `/index.md` expose machine-readable Markdown in static mode without SSR content negotiation.

CI runs checks and archives static artifacts by default; production deploys run through the Wrangler commands above. After deploying, verify HTTPS, direct deep links, language switching, search, code copy, and 404 responses.
