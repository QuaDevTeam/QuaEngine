---
title: "信任与安全"
description: "生产资源与动态代码需要可验证的身份，平台权限应保持明确。"
order: 9
---

在生产环境中，动态加载的运行期内容必须先通过 QPK 哈希与签名校验，才能由引擎激活。开发和测试环境可以显式允许未签名包，但发布配置绝不能沿用这项开关。

- [Web 安全指南](/docs/security/web-security)：CSP、SRI、运行期模块加载与发布响应头配置。
- [动态 Runtime QPK](/docs/design/dynamic-runtime-qpk)：包依赖、幂等迁移与受保护卸载。
- [JavaScriptCore 运行时](/docs/design/native-jsc-runtime)：原生脚本执行预算与隔离边界。

原生 JavaScript 的执行预算不等于进程级硬内存隔离，渲染器也不拥有授权或信任校验的最终决定权。编写扩展时，应把校验固定在引擎与平台服务的边界上。
