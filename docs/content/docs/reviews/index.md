---
title: "历史评审与验证记录"
description: "按日期保留的工程证据；阅读时注意测试环境和未覆盖范围。"
collapsed: true
order: 10
---

## 近期专项评审

- [2026-11-21：Native 移动端性能与就绪度评估](/docs/reviews/native-renderer-mobile-performance-2026-11-21)
- [2026-09-22：Editor Lit 界面回归核查](/docs/reviews/editor-lit-regression-2026-09-22)
- [2026-09-22：共享 Demo UI 验证](/docs/reviews/shared-demo-ui-2026-09-22)
- [2026-09-22：Native 启动呈现核查](/docs/reviews/native-startup-presentation-2026-09-22)
- [2026-09-22：Native 加载场景核查](/docs/reviews/native-loading-scene-2026-09-22)
- [2026-09-22：Native 图像内存预算核查](/docs/reviews/native-image-memory-budget-2026-09-22)
- [2026-09-22：Native 悬停闪烁修复记录](/docs/reviews/native-hover-flicker-2026-09-22)
- [2026-09-21：JavaScriptCore 迁移验证](/docs/reviews/native-jsc-migration-2026-09-21)
- [2026-09-21：Native 图像预热核查](/docs/reviews/native-image-prewarming-2026-09-21)

## 更早的基线记录

- [Native / Web 渲染对齐](/docs/reviews/native-web-render-parity)
- [Native UI 创作评审](/docs/reviews/native-ui-authoring)
- [2026-09-07：立绘与动画](/docs/reviews/native-sprite-animation-2026-09-07)
- [2026-09-07：历史 QuickJS 性能](/docs/reviews/native-quickjs-performance-2026-09-07)
- [2026-09-05：原生渲染器审查](/docs/reviews/native-renderer-audit-2026-09-05)

这些归档正文保留记录当时的原始语言（中文或英文）以及对应的测试日期和环境边界，不会因为收录进文档站而被改写为当前版本结论。其中 QuickJS 历史测试仅反映 Rust/wgpu Native 迁移前的基线，Native 目标此后先改用 JavaScriptCore，现在使用 Hermes；Godot 与 Unity 默认使用同一版本的 Hermes，也可以选择 QuickJS。当前整体能力与限制见 [项目进展](/docs/project/status)。
