# 原生对话排版与 Web 一致性

调研与实现基线日期：2026-09-07。对照基准为显式加载主题样式后的 `@quajs/renderer-web/plugins/dialogue` 实际 DOM 渲染结果。浏览器文本引擎承担两项关联工作：字形塑形（shaping）和 CSS 盒模型排版。仅算对字形步进宽度，并不足以得到正确的段落排版或面板尺寸。

## 参考规则

Web 插件将每个富文本块渲染为 `display: block`，将每个 span 渲染为 `display: inline-block`。这些 span 在父行中表现为原子盒，当单个 span 超宽时会在其内部独立换行，而非连续的行内文本流（inline text run）。在比对截图或评估替代排版库时，必须记住这一区别。

| 属性 | 要求行为 |
| --- | --- |
| `fontSize: 24` / `'24px'` | 24 个逻辑舞台单位 |
| `fontSize: '150%'` / `'1.5em'` | 基于父级计算后的字号进行解析 |
| `lineHeight: 1.5` / `'1.5'` | 保留为无单位倍率，按每个后代元素自身的字号重新计算 |
| `lineHeight: '150%'` / `'1.5em'` | 在声明该属性的元素上解析为绝对长度，后代元素继承该绝对长度 |
| `lineHeight: 'normal'` | 使用所选 QPK 字体图集的 ascent、descent 和 line gap 度量值 |
| 混合字号 / 字体族 | `inline-block` 按其最后一个文档流内行（in-flow line）的基线对齐；每一行都计入所在块的字体支柱（strut） |
| 空 `inline-block` | 没有文档流内的行或文本基线；以其底边参与父行盒（line box）的对齐 |
| `pre-wrap` | 保留空格和显式换行；允许软换行以及行尾空格悬挂 |
| 逐字显示（Reveal） | 使用完整源文本进行塑形与排版，仅绘制已揭示的完整源字簇（cluster） |

CSS 行高并不是最小字号，半行距（half-leading）可以为负值：`baseline = ascent + (lineHeight - ascent + descent) / 2`（其中原生字体的 `descent` 以负值存储）。行高为 0 是合法的，字形墨迹允许溢出其行盒。面板尺寸依据行盒计算，而非字形墨迹外接框。

TypeScript 原生序列化器会保留文档、块和 span 层级的排版样式，并将数值类型的 **Web** 行高转换为 CSS 数值字符串。原生 JSON/Rust 中的数值度量仍表示逻辑长度：原生 JSON 中的 `lineHeight: 36` 表示 36 个逻辑单位，而 `lineHeight: "1.5"` 表示倍率。`px`、`em`、`%` 以及无单位/`normal` 行高都会在 JSON 边界进行校验；不支持的 CSS 表达式或单位会给出诊断信息，这里并非无限制的完整 CSS 解析器。正字号上限与有界相对计算乘积仍属于原生资源约束，相对行高计算在达到上限时会做饱和截断。

## 排版流程与职责归属

1. 读取引擎维护的对话投影并解析计算样式：默认值 → 文档 → 块 → span。说话人样式覆盖应用在文档样式之后，与 Web 插件保持一致。
2. 在渲染器绘制数据中保留完整的 UTF-8 源文本与已揭示前缀。根据 QPK 字体字节预热每个块的支柱（strut）以及完整文本段对应的字体族/物理字号图集桶，绝不假设已揭示子串已包含全部所需字形。
3. 选择字体图集，完成文本塑形与测量、Unicode 断行解析，再以共享基线放置原子 span 盒。`normal` 行高在此阶段确定字体后再解析。高度测量与字形绘制调用同一套排版算法。
4. 解析说话人高度、正文偏移与正文高度，从最小高度起撑开底部锚定的对话面板。说话人区域使用完整可用文本宽度（包含预留头像列）。将选项放置在测量完成的面板上方。
5. 保留超出较短或零高度行盒的字形墨迹（`overflow: visible`）；祖先节点和舞台裁剪区域（scissor）仍会裁剪绘制。逻辑单位仅在 WGPU 边界换算为物理像素一次，字体图集桶选择使用同一物理缩放比例，并通过瞬态 GPU 资源完成裁剪与字形绘制。

`NativeRenderBackend::measure_text_height` 是一个可选的无状态测量钩子。在可用字体就绪之前，构建器沿用有界的历史估算值。宿主上传字体后，`NativeRenderer::reflow_text` 会基于调用方仍持有的借用投影重建预备渲染图，包括汇总信息、渲染 pass 和指针校正。重排期间会保留预备帧的视频资源绑定，防止刚发布的媒体帧改动已经同步好的资源计划。只要重排改变了渲染图，即使其他纹理未发生上传，应用也会重新提交。媒体规划与引擎事件不会被重放，也不会保留任何视图副本作为额外的游戏状态权威来源。

后续帧在正常构建阶段即可直接基于常驻字体图集完成测量；资源包卸载时继续通过既有资源生命周期钩子释放字体。测量钩子本身不拉取字体，也不挂载散装资源。

### 对话富文本与 QuaUI 界面行内文本流的区别

原生渲染器中的两条文本排版路径职责不同，不应混用：

- **对话 `RichTextDocumentProjection`**：对齐 `@quajs/renderer-web/plugins/dialogue`，每个 span 作为独立的原子 `inline-block` 盒参与行基线对齐，并通过 `NativeRenderBackend::measure_text_height` 完成高度测量与面板重排。
- **QuaUI UI 界面的混合样式 `<Text>` / `<Span>` 与行内链接**：按连续的行内文本流（continuous inline runs）而非原子 `inline-block` 盒排版，由 QuaUI 共享断行器在 `projection/ui/surface/runs.rs` 中通过 `TextMeasurer::line` / `NativeRenderBackend::measure_text_line` 获取各片段宽度与基线度量后跨片段连续换行。

## 排版库评估

| 方案 | 可用能力 | 集成影响 |
| --- | --- | --- |
| 现有 Rustybuzz + Unicode 库 + 原生字体图集 | OpenType 塑形、字形字簇、显式资源包字体加载、现有 WGPU 渲染与资源清理 | 本阶段继续保留；CSS 继承、块支柱和面板重排逻辑围绕其外围实现 |
| Parley | 富文本段落排版、塑形、断行、行内盒以及适合渲染的排版结果 | 可作为段落排版适配器的候选；仍需自行补齐 CSS 计算值、Web `inline-block` 实际尺寸与基线规则、QPK 字体注册及确定性卸载 |
| COSMIC Text | 塑形、字体发现/回退、排版、可选光栅化及文本编辑抽象 | 可作为原生 UI 文本与编辑功能的共享候选；需避免隐式系统字体发现与重复的图集/缓存所有权；它不是 CSS 盒模型引擎 |
| 嵌入浏览器 / DOM | 完整的 CSS 实现 | 会引入另一套独立的渲染与运行时栈，超出当前 WGPU 原生渲染器架构 |

单纯替换塑形器并不能解决块样式丢失、CSS 数值行高转换或预测量阶段面板尺寸决策的问题。后续应保持清晰的接口边界：输入为带计算样式与资源包字体句柄的段落，输出为字形段（glyph runs）、源字簇、行度量与边界框。替换现有实现前，应将该适配器与当前排版实现及浏览器基线夹具进行对照验证。

## 验证与后续工作

富文本一致性审计会断言页面处于带 HTML DOCTYPE 的标准模式（怪异模式会改变支柱和空行行为），并让 Chrome 独立计算面板自适应高度与底部锚定，不再把原生估算边界注入浏览器。双方使用完全相同的 QPK 字体字节，通过着色字形的位置同时校验纵向流式布局与局部基线。由于 Web 渲染器不会默认安装视觉 CSS，测试会显式提供共享的面板排版与内边距样式。该审计属于排版与流式布局门禁，不证明所有浏览器装饰效果或操作系统可见窗口呈现都完全一致；测试报告会记录渲染器实际的呈现状态。

单元测试覆盖相对单位继承、异常度量值、`normal` 行高、空 `inline-block` 基线、字体加载触发的面板收缩/扩张、选项命中测试、资源计划稳定性以及完整源文本逐字显示。除这些定向测试外，仍需保留完整的原生 Demo 端到端测试。

尚未覆盖的排版工作需要明确对待：

- 段落级的 UAX #9 双向文本解析以及逐行视觉重排。当前的行内局部塑形和首段处理不足以实现完整的 RTL 与跨 span 双向文本一致性，换行过程中需要保留段落上下文。
- 按文字系统/语言分段（itemization）以及按字簇粒度的**跨字体族**回退，包括使用所选回退/字重字体的度量值；当前 `normal` 和支柱度量仍取自所选主字体族图集。整段回退不能等同于完整的字体回退；Emoji 和彩色字形也需要专门的表达方式。
- 完整的 CSS 空白符处理（制表符、段换行归一化及末尾换行边界情况）、语言敏感断行/连字符、两端对齐与溢出行为。Unicode 断行点只是基础，不等于完整的 CSS Text 算法。
- 注音（Ruby）、竖排文本、span/块级变换、装饰线几何计算以及更完善的字体合成。后续若调整换行实现，必须保持字簇标识稳定。
- 浏览器的 `normal` 行高依赖具体字体与平台。对比基准建立在相同字体字节与已测平台度量之上，固定的倍率常数无法保证在所有浏览器上都完全一致。

## 参考资料

- [CSS 2.2 §10.8：行高、支柱、继承与 inline-block 基线](https://www.w3.org/TR/CSS22/visudet.html#line-height)
- [CSS Text Level 3：空白符处理与断行](https://www.w3.org/TR/css-text-3/)
- [CSS Inline Layout Level 3：字体度量、行间距与行高贡献](https://www.w3.org/TR/css-inline-3/) —— 工作草案细节需以浏览器实测为准
- [Unicode UAX #9：段落双向文本与行重排](https://www.unicode.org/reports/tr9/)
- [Unicode UAX #14：断行算法](https://www.unicode.org/reports/tr14/)
- [Unicode UAX #29：字素边界](https://www.unicode.org/reports/tr29/)
- [HarfBuzz：字簇处理指南](https://harfbuzz.github.io/working-with-harfbuzz-clusters.html)
- [Parley API 与概览](https://docs.rs/parley/latest/parley/)
- [COSMIC Text API 与概览](https://docs.rs/cosmic-text/latest/cosmic_text/)

下载的调研快照作为本地可复现佐证存放在 `packages/native/target/text-layout-research/`；源代码与本决策记录才是仓库中长期维护的产物。
