# @quajs/renderer-cocos

面向 QuaEngine 的 Cocos 节点、媒体句柄与共享 QUI 投影实现。游戏状态归属 engine/store/插件；渲染器输入意图通过 `@quajs/pipeline` 传递。`cc` 由 Creator 通过宿主注入，本渲染器包不打包 Cocos SDK。

## 生成项目集成

在 `qua.project.yaml` 中配置 `targets.cocos.build.entry`，并在游戏源码项目中运行 `quack project build --target cocos --all`。Quack 的 `cocos-core-resolver` 是唯一的目标启动注入点：它会打包公开的 `dist` 入口，输出保留模块图与校验通过的 `target-bundle-manifest.json`，随后生成独立的 Creator 场景与启动组件。请勿将 Cocos/Web/Native 目标核心加入普通插件列表，也不要在生成的启动壳中重复声明启动引导。

业务入口需导出 `bootstrap(services)`，参数包含 `host`、`assets`、资源 `adapter`、`store`、`project`、`runtimeModuleLoader`、`trustPolicy` 以及调试用的 `review`。当前生成器会消费返回的 `engine`、`features`、`surfaceKeys`、`surfaceKeyPrefixes`、`characterBoxSize`、`renderDialogue`、`renderChoices`、`getDiagnostics` 与异步 `destroy`；媒体调试 QA 还可返回 `mediaReview`。`UiSurfacePlugin` 与 Runtime QPK 的界面无需 `surfaceKeys` 即可绘制；该字段用于列出其他 QUI 覆盖层，并关闭内置 UI 面板。完整可运行示例请参考 [Demo 入口](../../../demo/src/targets/cocos/main.ts) 及其 [Vite 配置](../../../demo/vite.cocos.config.ts)。渲染器的创建与销毁由解析器负责，引擎与 UI 会话生命周期由业务入口持有。

## 公开入口

| 入口                                                                                                                                            | 职责                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 根入口                                                                                                                                          | `QuaCocosRendererController`、渲染器操作、投影、插件契约与视觉小说预设                  |
| `./qui`                                                                                                                                         | 面向共享预编译 TSX/QSS 界面的 `createQuiCocosRendererPlugin({ surfaceKeys, features })` |
| `./plugins/core`                                                                                                                                | `defineCocosRendererPlugin` 与基于管线的插件接入                                        |
| `./plugins/input`、`background`、`sprite`、`character`、`effects`、`fonts`、`dialogue`、`choices`、`audio`、`scene`、`embed`、`live2d`、`spine` | 可选的叙事与动态 2D/嵌入投影功能，均位于 `./plugins/` 下                                |
| `./plugins/ui`、`settings`、`backlog`、`gallery`、`achievement`、`save-preview`                                                                 | 可选的产品与功能投影，均位于 `./plugins/` 下                                            |
| `./plugins/preset`                                                                                                                              | 视觉小说投影组合                                                                        |

QUI 读取引擎持有并已解析的 UI 界面（surface），负责绘制文本、图片、控件、裁剪区和滚动内容，并通过管线发送控件意图。悬停状态、滚动偏移、节点与清理句柄均属于临时状态；存档槽、设置、章节解锁、回看以及成就/图库状态仍由各自插件持有。通用功能面板与共享产品 QUI 是不同的组合方式，Demo 解析器会选用共享 QUI 并排除重复的通用面板。

## 宿主与媒体边界

变换、动画轨道与命中测试均使用逻辑舞台单位，直至由宿主映射到屏幕像素。固定比例舞台通过黑边适配容器，不改变创作坐标；舞台区域外的点击会被拒绝。

资源解析会保留来自投影、立绘/UI 元数据、回看语音与功能资源的逻辑 ID 及 QPK 资源包来源信息。生成的项目通过 Quack 混合输出导入媒体资源，并将结构化内容保留在 QPK 资源包中。生成的运行时仅加载构建期静态产物，不会在运行期动态导入任意 JS 或渲染器插件。背景、角色与头像会在多次渲染之间保留节点，只有可能影响它们的资源变更才会触发重新加载；自定义视觉需遵循的规则见[场景渲染器](../scene/README.zh-CN.md)。

Creator 3.8.8 具体运行时支持情况见 [`@quajs/cocos-host`](../../platform/cocos-host/README.zh-CN.md)。音频增益、EQ、定位/倍速以及原生视频依赖可选的宿主能力；3D/HRTF 空间定位在 WebAudio（`PannerNode`）与 macOS（`quajs_audio_hrtf`）上可用，而房间声学与实时音效不受支持，输出一次告警后按干声/原声播放。通用宿主可能会告警、空操作或回退到预设封面图（poster）；这些回退行为不代表具备同等的媒体能力。全屏静音 SDR H.264 与数值型图像时间轴检查不能证明对任意视频合成、非静音音画同步、HDR 或骨骼/粒子动画的支持。SDK Web 视频位于 Canvas 下层，不包含在纯 GPU 截图范围内。

## 验证

```bash
pnpm --filter @quajs/renderer-cocos test -- --run
pnpm --filter @quajs/renderer-cocos typecheck
pnpm --filter @quajs/renderer-cocos build
```

模拟宿主/Creator 测试夹具用于验证契约；实际预览与 macOS 运行请使用 [Demo 构建、交互、生命周期与媒体验证命令](../../../demo/README.md)。三目标对比报告对比的是生产 Web、Creator Web 与 Cocos macOS，而非 Rust/wgpu Native 渲染器。记录结果时应附带实际产物哈希，并区分原生输入绑定/GPU 读回与操作系统指针自动化或主观听感。
