# 在 Godot 上运行 QuaEngine

使用与 Web 相同的引擎、QuaScript、QPK 资源包和产品 UI，生成原生 Godot 4.7 项目。Hermes 在 Rust GDExtension 中执行平台无关的 JavaScript，Godot 负责绘制共享场景渲染器的投影输出。运行时既不依赖浏览器，也不依赖 Node。

建议先阅读 [Godot 项目指南](../../../docs/content/docs/platforms/godot.md)（中文）。该目标与 wgpu Native 运行时相互独立。共享投影与宿主契约位于 [renderer-scene](../../render/scene/README.zh-CN.md) 和 [scene-host](../scene-host/README.zh-CN.md)，薄适配层位于 [renderer-godot](../../render/godot/README.zh-CN.md)。

## 构建示例项目

先安装 Godot 4.7+、Rust/Cargo 以及 C 编译器。除非在配置中设置 `build.jsEngine: quickjs`，否则还需要构建一次 Hermes SDK，参见[选择 JavaScript 引擎](../../../docs/content/docs/platforms/godot.md#选择-javascript-引擎)。视频转码需要带 libtheora/libvorbis 支持的 FFmpeg（macOS 下可执行 `brew install ffmpeg-full`）。构建工作区包后运行：

```sh
pnpm exec turbo run build --filter=demo^...
pnpm --dir demo build:godot
pnpm --dir demo run:godot
pnpm --dir demo edit:godot
pnpm --dir demo test:godot:native
pnpm --dir demo test:godot:audio
pnpm --dir demo test:godot:dynamic2d
pnpm --dir demo test:godot:embedding
pnpm --dir demo test:godot:package
```

`run:godot` 用于直接启动游戏，`edit:godot` 用于打开编辑器。直接打开 `project.godot` 进入的是编辑器而非游戏本体。在示例项目之外，可通过 `godot --path <generated-directory>` 运行主场景。macOS 下 Godot 可执行文件通常位于 `/Applications/Godot.app/Contents/MacOS/Godot`，启动脚本和原生测试支持通过 `GODOT_BIN` 覆盖该路径。示例构建脚本会自动识别已安装的 Homebrew `ffmpeg-full`，无需修改 shell 配置。

在 Godot 中打开 `demo/dist/godot/workspace/project.godot`。该目录可整体迁移，内含当前宿主平台的 GDExtension、打包后的 JS、QPK 资源包及 Rust 源码。如需导出应用程序，请安装对应版本的 Godot 导出模板。在 Windows/Linux 上运行生成器会构建对应平台的动态库与描述文件，这些平台仍需单独完成运行时验收测试。

## 配置项目

```yaml
targets:
  web: {enabled: false} # 多目标项目请保留现有的 Web 配置。
  godot:
    enabled: true
    projectDir: dist/godot/workspace
    layout: landscape
    build:
      entry: src/targets/godot/main.ts
      viteConfig: vite.godot.config.ts
      profile: debug
    assetTarget:
      name: godot
      platform: godot
      staticOnly: true
      pipeline:
        video: {format: ogv, rewriteExtension: false}
```

在项目目录中执行 `quack project build --target godot --all`。Godot 的 Vite 配置只需编译 QuaScript 和 QUI/QSS，不要引入其他目标的启动引导代码，并应消费各包的公开 dist 入口。

业务入口需导出 `async bootstrap(services)`。`services` 包含 `host`、`assets`、`adapter`、持久化 `store`、规范化后的 `project`、`layout`、静态信任策略以及一律拒绝加载的运行时模块加载器。该函数需返回已初始化的 `engine` 和 `destroy()`。可选的 `surfaceKeys`、`surfaceKeyPrefixes`、`features`、`renderDialogue`、`renderChoices` 与 `characterBoxSize` 可用于复用产品级 QUI 界面或自定义投影；`UiSurfacePlugin` 与 Runtime QPK 的界面无需这些字段即可绘制。完整入口示例见 `demo/src/targets/scene/main.ts`。解析器负责启动渲染器并处理管线的 `app/quit` 意图。

`@quajs/renderer-godot` 暴露可选的 `plugins/*` 和 `qui` 入口，共享插件通过 `context.scene` 运作。引擎/store 与管线仍是回放、分支、存读档和输入的唯一权威来源，原生节点仅持有临时投影资源。现有 QuaScript 装饰器可直接工作，无需 Godot 专属语法。

QUI 下拉选择器会打开带主题样式的选项列表，支持指针点选、方向键导航及 Escape 取消。指针移出舞台或窗口失焦时会自动清除悬停状态。宿主会上报鼠标左、中、右键、双向滚轮、修饰键和触摸，因此上下文菜单、`onWheel` 和拖动均可使用。选项可在临时节点元数据中提供 `choiceStyles.normal/hover`。字体针对紧凑型 CJK 界面采用带 hinting 的超采样光栅化，并保留设定的行盒尺寸。

引擎的帧率设置会直接驱动 Godot 的帧率上限。两种 JavaScript 引擎在每帧超过 4 ms 预算后会在 Promise 微任务之间让出执行权；单个同步任务仍会完整运行至结束。即便在 debug 构建下，引擎也会开启优化，同时保留原生调试符号与检查。角色节点和纹理在无关的对话或 UI 更新期间会被复用，淡入淡出仅调整不透明度而不会重新解码立绘。调试快照同时记录帧间隔与脚本耗时，便于将静态帧率、剧情加载卡顿与显示限频分开评估。

## 宿主能力与已知差异

| 领域       | 行为                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 布局       | 共享逻辑舞台、固定宽高比适配、黑边留白（letterboxing）、逻辑坐标命中测试                                                                                                                                                                          |
| 图像与字体 | PNG/WebP/JPEG 字节流、QuaLix（`.qlx`）静态与动画纹理、TTF/OTF 字体、CJK 行高修正                                                                                                                                                                  |
| 视频       | 来自 QPK 资源包的 Theora/Ogg；临时解码文件；支持循环、静音、倍速与跳转                                                                                                                                                                            |
| 音频       | WAV/MP3/Ogg Vorbis；总线、增益、淡入淡出、自动化控制、原生循环、倍速、暂停/跳转；所有格式都支持带房间的空间定位与实时音效                                                                                                                         |
| UI         | 共享 QUI/QSS、`<Embed>` 宿主插槽（在 `host.gd` 中通过 `register_embed(key, target)` / `unregister_embed(key)` 注册，`Callable` 工厂或 `Node`，按 `src -> nodeId -> type` 查找，支持运行时原地重挂载）、打字机对话、选项、菜单/设置/回看/画廊/成就 |
| 动态 2D    | 可选的 Live2D（`presentLive2D`）与 Spine（`presentSpine`）场景宿主能力，由对应的 GDExtension/宿主适配器提供支持                                                                                                                                   |
| 截图捕获   | PNG/JPEG/WebP、裁剪与降采样输出、存档预览管线                                                                                                                                                                                                     |
| 存储       | 按项目隔离的原子用户文件写入、强类型存档数据、事务回滚                                                                                                                                                                                            |
| 信任校验   | 精确静态 QPK 哈希校验、受限资源路径、拒绝动态 Runtime QPK                                                                                                                                                                                         |

与 Web 端尚存的差异：参数化音频均衡器（EQ）、非普通混合模式（non-normal blending）与图像投影阴影（drop-shadow）。没有注册相应字形的粗体与斜体由宿主加粗或倾斜。不支持的图像效果会输出一次告警；音频 EQ 能力声明为 `false`。QSS `filter` 会作用于 UI 节点及其子节点，但模糊总在最后执行，因此写在 `blur()` 之后且会截断颜色的滤镜可能略有差异。旋转后的方框与图片由着色器在边缘一个像素内淡出，无需 MSAA 即可保持平滑；位于模糊节点内部的内容只由模糊本身柔化。原生采样模糊与字体光栅化结果与 CSS/浏览器渲染并非像素级一致。该目标明确不支持动态 Runtime QPK。

生成产物属于可重建的一次性输出。生成器会拒绝写入包含手写源码的工程目录，并仅在构建成功后替换带有生成标记的输出目录。发布的 `@quajs/godot-host` npm 包在 `dist/runtime` 下内置了自包含的 Rust 桥接与依赖 crate 源码（含 `Cargo.lock`），生成时会复制到 `addons/quaengine/runtime`（使用 `hermes` 时仅附带当前构建平台的 Hermes 库切片），因此在源码单仓之外也能独立编译。Rust 构建缓存位于源项目的 `node_modules/.cache/qua-godot-runtime`，游戏文件与玩家存档完全不依赖源码仓库。

## 验证与测试证据

`test:godot:native` 会拉起真实的 Godot 渲染器，并验证从生成的 QPK 字节流中提取的媒体测试样本。JSON/PNG 验证产物保存在 `demo/.generated/godot-native-smoke`，它独立于 TypeScript 契约测试与操作系统级产品交互验证。`test:godot:audio` 在无窗口的引擎中检查房间与实时音效。`test:godot:dynamic2d` 与 `test:godot:embedding` 分别在 Godot 中验证 Live2D/Spine 宿主投影以及 `<Embed>` 插槽查找与原地重挂载。

同一套测试样本还会校验 CJK 字体度量、Promise 链的让出与完成行为，以及仅在测试时关闭垂直同步（VSync）下 30/60/120 FPS 的实际绘制帧数。正常游玩仍受显示器刷新率与 VSync 上限约束。调试快照会包含当前 VSync 模式与屏幕刷新率。实际剧情的性能应与这套小型测试样本分开测量。

在 macOS 上进行编辑器自动化交互时，可通过 `edit:godot --accessibility always` 暴露编辑器的“Run Project”控件；正常运行游戏不需要该参数。进行性能取证时务必记录是否启用了该标志：在已测 macOS 宿主上，即使关闭 VSync，强制开启无障碍模式也会使静态剧情帧率从 60 FPS 降至 48 FPS。请将常规启动的基准测试分开记录，不要为了掩盖这部分开销而在生成项目或启动脚本中禁用无障碍支持。

`test:godot:package` 会将构建产物复制到仓库外部（不含编辑器缓存），校验保留的目标根依赖、启动无头运行时并验证对被刻意篡改的 QPK 资源包的拦截行为。该测试使用临时存档目录，并在 `demo/.generated/godot-package-smoke` 下记录哈希与日志。

Debug 构建接受 `-- --qua-review-dir=<absolute directory>` 参数，供受限的快照/截图/输入测试客户端 `demo/scripts/godot-review.mjs` 使用。在 release 构建或未显式传入该参数时该能力保持禁用，且不暴露任何任意代码求值接口。
