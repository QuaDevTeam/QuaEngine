# Qua Native Authoring

该扩展为 `.qss` 文件中的 QuaUI 样式表提供语言支持，基于共享 QSS 编译器实现诊断提示、代码补全、悬停信息与格式化。`.tsx` 组件由 TypeScript 处理，Rust 代码由 rust-analyzer 处理，`.qss.scss` 文件则使用 VS Code 内置的 SCSS 语言模式。

## 命令

- `Qua Native: Format Document`：运行当前编辑器的格式化程序。
- `Qua Native: Validate Open QSS Documents`：同步编译器设置并打开“问题（Problems）”视图。
- `Qua Native: Fix All Asset References`：从当前活动样式表中移除引用无效或缺失包资源的 QSS 图像声明。每条诊断信息处同样提供快速修复（Quick Fix）。
- `Qua Native: Restart Language Server`：重启 QSS 语言服务器。
