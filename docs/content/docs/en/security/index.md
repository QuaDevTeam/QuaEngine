---
title: "Trust and security"
description: "Verify QPK hashes and signatures for production dynamic content and keep trust checks at engine and platform boundaries."
order: 9
---

In production, dynamically loaded runtime content must pass QPK hash and signature verification before the engine activates it. Development and test environments may explicitly opt into unsigned packages, but release configurations must never keep that flag enabled.

- [Web security guide](/docs/en/security/web-security): CSP, SRI, runtime module loading, and deployment response headers.
- [Dynamic Runtime QPK architecture](/docs/en/design/dynamic-runtime-qpk): package dependencies, idempotent migrations, and guarded unload rules.
- [Native JavaScriptCore runtime](/docs/en/design/native-jsc-runtime): native script execution budgets and isolation limits.

Native JavaScript execution budgets are not hard process-level memory isolation, and renderers never hold final authority over authorization or trust checks. Keep verification enforced at the engine and platform service boundaries when writing extensions.
