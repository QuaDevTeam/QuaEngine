---
title: "Historical reviews and audits"
description: "Dated engineering verification records archived with their original language, test environments, and uncovered scope."
collapsed: true
order: 10
---

Each archived review preserves its original language (English or Chinese) along with its recording date, tested environment, and uncovered scope. Records are kept as dated engineering evidence rather than rewritten as current release sign-off.

## Recent focused reviews

- [2026-11-21: Native renderer mobile performance review](/docs/en/reviews/native-renderer-mobile-performance-2026-11-21)
- [2026-09-22: Editor Lit regression check](/docs/en/reviews/editor-lit-regression-2026-09-22)
- [2026-09-22: Shared demo UI validation](/docs/en/reviews/shared-demo-ui-2026-09-22)
- [2026-09-22: Native startup presentation check](/docs/en/reviews/native-startup-presentation-2026-09-22)
- [2026-09-22: Native loading scene validation](/docs/en/reviews/native-loading-scene-2026-09-22)
- [2026-09-22: Native image prewarming memory policy](/docs/en/reviews/native-image-memory-budget-2026-09-22)
- [2026-09-22: Native main menu hover flicker fix](/docs/en/reviews/native-hover-flicker-2026-09-22)
- [2026-09-21: JavaScriptCore migration validation](/docs/en/reviews/native-jsc-migration-2026-09-21)
- [2026-09-21: Native image prewarming validation](/docs/en/reviews/native-image-prewarming-2026-09-21)

## Earlier baseline records

- [Native and Web render parity check](/docs/en/reviews/native-web-render-parity)
- [Native UI authoring review](/docs/en/reviews/native-ui-authoring)
- [2026-09-07: Native sprites, animation, and border-image notes](/docs/en/reviews/native-sprite-animation-2026-09-07)
- [2026-09-07: Historical QuickJS execution optimization](/docs/en/reviews/native-quickjs-performance-2026-09-07)
- [2026-09-05: Native and Web renderer audit](/docs/en/reviews/native-renderer-audit-2026-09-05)

The historical QuickJS benchmarks record the pre-migration baseline for the Rust/wgpu Native target, which later moved to JavaScriptCore and now runs on Hermes. Godot and Unity use the same Hermes version by default and can opt into QuickJS. For the current platform overview and limits, see [Project status](/docs/en/project/status).
