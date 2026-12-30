# Qua Native Authoring

该扩展为 `.qss` 文件中的 QuaUI 样式表提供语言支持，基于共享 QSS 编译器实现诊断提示、代码补全、悬停信息与格式化。`.tsx` 组件由 TypeScript 处理，Rust 代码由 rust-analyzer 处理，`.qss.scss` 文件则使用 VS Code 内置的 SCSS 语言模式。

在 VS Code 的扩展面板中搜索 [`quajs.qua-native-authoring`](https://marketplace.visualstudio.com/items?itemName=quajs.qua-native-authoring)，或运行 `code --install-extension quajs.qua-native-authoring`。

## 命令

- `Qua Native: Format Document`：运行当前编辑器的格式化程序。
- `Qua Native: Validate Open QSS Documents`：同步编译器设置并打开“问题（Problems）”视图。
- `Qua Native: Fix All Asset References`：从当前活动样式表中移除引用无效或缺失包资源的 QSS 图像声明。每条诊断信息处同样提供快速修复（Quick Fix）。
- `Qua Native: Restart Language Server`：重启 QSS 语言服务器。

## 配置项

- `quaNative.lint.strictComponents`（默认 `true`）：当 QSS 选择器引用已注册 QuaUI 内置元素集合之外的组件名时发出警告。
- `quaNative.lint.allowPreviewFeatures`（默认 `false`）：允许使用已规划但当前 `native-wgpu` UI surface 能力尚未支持的 QSS 属性。
- `quaNative.lint.maxSelectorDepth`（默认 `3`，范围 `1–8`）：允许的最大选择器组合层级深度（按后代/子代组合符分段），超出时报告错误诊断。
- `quaNative.format.indentSize`（默认 `2`，范围 `2–8`）：格式化 `.qss` 文档时每级缩进使用的空格数。
- `quaNative.format.insertFinalNewline`（默认 `true`）：格式化 `.qss` 文档时在文件末尾保留换行符。

## 打包

```bash
pnpm --filter qua-native-authoring vscode:package
```

维护者用 [GitHub Actions](https://github.com/QuaDevTeam/QuaEngine/actions/workflows/vscode-publish.yml) 通过 OIDC 把 GitHub Release 中已核验的 VSIX 发布到 Visual Studio Marketplace。
