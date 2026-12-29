import { readdir, readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { createSocialImages, pruneSocialImages, socialImagePath } from './social-images.mjs';

const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.dirname(docs);
const output = path.join(docs, '.generated/content');
const github = 'https://github.com/QuaDevTeam/QuaEngine/blob/main/';
const sources = [];

const isEnglishRoute = routePath => /^\/(?:docs\/)?en(?:\/|$)/.test(routePath);
const isEnglishDestination = dest => dest.startsWith('docs/en/') || dest.startsWith('pages/en/');

async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => entry.isDirectory()
    ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  return nested.flat();
}

function add(source, destination, title, description, options = {}) {
  const { archive = false, order, originalLocale } = options;
  sources.push({
    source,
    destination,
    title,
    description,
    archive,
    ...(originalLocale ? { originalLocale } : {}),
    ...(order === undefined ? {} : { order })
  });
}

const packages = [
  ['core/assets', 'assets', 'QuaAssets 资源系统', 'QuaAssets resource runtime', '字节级资源读取、QPK 资源包加载、增量补丁与平台适配器接口。', 'Byte-first asset loading, QPK bundles, patches, and platform storage/fetcher contracts.'],
  ['core/store', 'store', 'Store 状态与持久化', 'Store state and persistence', '响应式状态容器、快照、存档槽元数据与存储后端接口。', 'Reactive state container, snapshots, save slot metadata, and persistence backends.'],
  ['core/pipeline', 'pipeline', 'Pipeline 事件管线', 'Pipeline event bus', '逻辑层与渲染层之间的唯一事件总线、中间件与传输层接口。', 'Single event pipeline, middleware, transports, and wildcard listeners between logic and renderers.'],
  ['game/character', 'character', '角色注册与立绘编排', 'Character profiles and staging', '角色档案注册、说话人样式、立绘位置与表情动作、动画预设与 QuaScript 装饰器参考。', 'Character profile registry, speaker styling, stage transforms, motion presets, and QuaScript decorators.'],
  ['plugins/story-graph', 'story-graph', '故事图与章节选择', 'Story graph and chapters', '章节、场景、路线节点、分支跳转与已读进度插件说明。', 'Chapters, scenes, route nodes, jump resolution, and read-progress tracking plugin.'],
  ['build/script-compiler', 'quascript', 'QuaScript 语法与编译器', 'QuaScript syntax and compiler', 'QuaScript 剧本语法、装饰器解析、嵌入式 TypeScript 与编译选项。', 'QuaScript syntax, decorator parsing, embedded TypeScript, and compiler options.'],
  ['build/quack', 'quack', 'Quack 打包参考', 'Quack bundler reference', '资源打包、平台目标解析、项目生成、嵌入导出与补丁命令说明。', 'QPK asset bundling, target resolvers, project generation, embedded exports, and patching.'],
  ['build/vite-plugin', 'vite', 'Vite 集成', 'Vite integration', '在 Vite 项目中接入 QuaScript 编译与开发期虚拟资源文件系统。', 'Vite plugin for QuaScript compilation and the development virtual asset filesystem.'],
  ['build/create-qua-game', 'create-qua-game', '项目脚手架', 'Project scaffolding CLI', '用模板初始化 QuaEngine 项目的命令行参数与模板说明。', 'CLI scaffolder, options, and starter templates for new QuaEngine projects.'],
  ['build/language-server', 'language-server', 'QuaScript 语言服务', 'QuaScript language server', 'QuaScript 诊断、补全、跳转与插件装饰器元数据的 LSP 实现。', 'LSP diagnostics, completions, navigation, and plugin decorator metadata for QuaScript.'],
  ['build/vscode-quascript', 'vscode', 'VS Code 剧本扩展', 'VS Code QuaScript extension', 'VS Code 中的 QuaScript 语法高亮、语言服务集成与命令配置。', 'Syntax highlighting, language server wiring, and commands for QuaScript in VS Code.'],
  ['platform/assets-web', 'assets-web', 'Web 资源适配器', 'Web asset adapter', '浏览器 Fetch、IndexedDB 缓存、WebCrypto 校验与 Vite Dev VFS 实现。', 'Browser Fetch, IndexedDB storage, WebCrypto hashing, object URLs, and Vite Dev VFS.'],
  ['render/web', 'renderer-web', 'Web 渲染器', 'Web renderer', '框架无关的浏览器 DOM 投影、逻辑舞台适配、WebAudio 与插件子入口。', 'Framework-neutral DOM projection, stage layout scaling, WebAudio, and plugin sub-entries.'],
  ['render/vue', 'renderer-vue', 'Vue 渲染适配器', 'Vue renderer adapter', '基于 Web 渲染器的 Vue 3 组件、只读 Composable 与可选样式入口。', 'Vue 3 components, readonly composables, and optional style entries over @quajs/renderer-web.'],
  ['render/react', 'renderer-react', 'React 渲染适配器', 'React renderer adapter', '基于 useSyncExternalStore 的 React 组件、Context 与只读 Hooks 适配层。', 'React component, context provider, and readonly hooks over @quajs/renderer-web.'],
  ['render/svelte', 'renderer-svelte', 'Svelte 渲染适配器', 'Svelte renderer adapter', '面向 Svelte 项目的 action 与只读 store 渲染适配层。', 'Svelte renderer action and readonly stores over @quajs/renderer-web.'],
  ['render/cocos', 'renderer-cocos', 'Cocos 渲染器与共享 QUI', 'Cocos renderer and shared QUI', 'Cocos Creator 渲染适配层、插件投影与共享 QUI 界面接线。', 'Cocos Creator renderer adapter, plugin projections, and shared QUI surface wiring.'],
  ['platform/cocos-host', 'cocos-host', 'Creator 宿主与媒体能力', 'Cocos Creator host and media', 'CocosHost 契约、Creator 运行时桥接、资源租约与可选媒体能力说明。', 'CocosHost contract, Creator runtime bridge, resource leases, and optional media capabilities.'],
  ['platform/store-cocos', 'store-cocos', 'Cocos 存档持久化', 'Cocos save persistence', '面向 Cocos 宿主环境的事务性存档存储后端与日志回滚机制。', 'Transactional save storage backend and journal rollback for Cocos host runtimes.'],
  ['render/scene', 'renderer-scene', '共享场景投影渲染器', 'Shared scene renderer', '供 Cocos、Godot 与 Unity 共用的平台中立场景投影、控件与插件层。', 'Target-neutral scene projection, controls, and plugin layer shared by Cocos, Godot, and Unity.'],
  ['platform/scene-host', 'scene-host', '共享场景宿主契约', 'Shared scene host contract', '多引擎目标共用的宿主能力描述、节点句柄与媒体桥接接口。', 'Neutral host capability descriptors, node handles, and media bridge contracts across game engines.'],
  ['render/godot', 'renderer-godot', 'Godot 渲染适配器', 'Godot renderer adapter', '基于共享场景渲染器的 Godot 4 适配层与插件子入口。', 'Godot 4 renderer adapter and plugin sub-entries built on @quajs/renderer-scene.'],
  ['platform/godot-host', 'godot-host', 'Godot 宿主与独立项目', 'Godot host and standalone runtime', 'Godot 4 GDExtension / Hermes 宿主桥接、独立项目布局与能力边界。', 'Godot 4 GDExtension/Hermes host bridge, standalone project layout, and capability limits.'],
  ['platform/scene-runtime', 'scene-runtime', '共享场景脚本宿主', 'Shared scene script runtime', '面向场景引擎目标的字节读取、VM 调度与存档持久化共享层。', 'Shared byte loading, VM scheduling, and save persistence for scene-engine hosts.'],
  ['plugins/embedded', 'embedded', '嵌入会话插件', 'Embedded session plugin', '宿主应用启动、取消与回收视觉小说模块的会话参数与结果协议。', 'Session inputs, cancellation, persistence-before-result, and result callbacks for embedded modules.'],
  ['platform/unity-host', 'unity-host', 'Unity 宿主与嵌入包', 'Unity host and UPM package', 'Unity 6.3 LTS 宿主桥接、UPM 包结构与当前验收范围。', 'Unity 6.3 LTS host bridge, UPM package layout, and current verification scope.'],
  ['render/unity', 'renderer-unity', 'Unity 渲染适配器', 'Unity renderer adapter', '面向 Unity 6.3 LTS 的共享场景渲染适配层与子入口说明。', 'Unity 6.3 LTS renderer adapter and sub-entries built on @quajs/renderer-scene.'],
  ['utils/audio-effects', 'audio-effects', '音效步骤与处理器', 'Audio effect steps and processor', '文件音效与实时音效共用的步骤、取值范围、内置音效和 WASM 处理器。', 'Steps, limits, presets and the WASM processor shared by file effects and live effects.'],
  ['native', 'native-stack', 'Native 架构与移动端指南', 'Native runtime and mobile stack', 'Rust + wgpu + Hermes 原生运行时的架构、依赖与移动端接入说明。', 'Rust + wgpu + Hermes native stack architecture, dependencies, and mobile host notes.'],
  ['native/sdk', 'native-sdk', 'Native C ABI 1 开发套件', 'Native C ABI 1 SDK', '将 QuaEngine 原生运行时作为共享库嵌入外部宿主应用的 C ABI 1 接口。', 'C ABI 1 shared-library interface for embedding the native QuaEngine runtime in host apps.'],
  ['native/vscode', 'native-vscode', 'Native UI 编辑扩展', 'Native UI VS Code extension', '在 VS Code 中编辑 QuaUI TSX/QSS 文件的语法支持与调试工具。', 'VS Code extension for authoring QuaUI TSX and QSS files.'],
  ['services/generative', 'generative', '生成式 Runtime QPK 服务（ACP/MCP）', 'Generative ACP/MCP pipeline', '面向生成式 Runtime QPK 的 ACP + MCP 编排、内存验证、零源码 Host SDK 与版本迁移管线。', 'Standardized ACP + MCP orchestration, in-memory verification, zero-source Host SDK, and migration pipeline for generative Runtime QPKs.'],
];

for (const [dir, slug, zhTitle, enTitle, zhDesc, enDesc] of packages) {
  add(`packages/${dir}/README.zh-CN.md`, `docs/reference/${slug}.md`, zhTitle, zhDesc);
  add(`packages/${dir}/README.md`, `docs/en/reference/${slug}.md`, enTitle, enDesc);
}

const featurePlugins = [
  ['achievement', '成就插件', 'Achievement plugin', '成就目录、解锁状态、进度追踪、QuaScript 装饰器与渲染投影接口。', 'Achievement catalog, unlock state, progress tracking, QuaScript decorators, and render projection.'],
  ['animation', '动画插件', 'Animation plugin', '逻辑舞台数值轨道、关键帧时间轴、缓动曲线与 QuaScript 装饰器说明。', 'Logical-stage numeric tracks, keyframe timelines, easing curves, and QuaScript decorators.'],
  ['audio', '音频插件', 'Audio plugin', '背景音乐、语音、音效、环境音、3D 方位与房间声学、实时音效及跨平台投影约定。', 'BGM, voice, SFX, ambient tracks, 3D spatial and room acoustics, live effects, and host projection contracts.'],
  ['background', '背景插件', 'Background plugin', '静图、视频、合成背景、转场动画与 CG 叠加层的配置与装饰器参考。', 'Static image, video, layered backgrounds, transitions, and CG overlays with decorators.'],
  ['backlog', '回看插件', 'Backlog plugin', '对白历史记录、语音重放、来源包追踪与回看列表投影接口。', 'Dialogue history records, voice replay, runtime package provenance, and backlog projections.'],
  ['fonts', '字体插件', 'Fonts plugin', 'QPK 字体按需注册、排版描述符、运行时包字体覆盖恢复与多平台渲染加载说明。', 'QPK font face registration, typography descriptors, runtime-package override stacks, and per-target font loading.'],
  ['gallery', '图库插件', 'Gallery plugin', 'CG / 场景解锁记录、分类筛选、鉴赏模式与持久化存储说明。', 'CG and scene unlock tracking, category filtering, gallery viewer intents, and persistence.'],
  ['inventory', '物品插件', 'Inventory plugin', '物品定义、增减数量、条件判定与 QuaScript 道具装饰器参考。', 'Item definitions, quantity mutations, conditions, and QuaScript inventory decorators.'],
  ['live2d', 'Live2D 模型插件', 'Live2D model plugin', 'Live2D Cubism 模型实例、角色绑定、动作表情、口型同步与跨平台渲染投影接口。', 'Live2D Cubism model instances, character bindings, motions, expressions, lip sync, and renderer projections.'],
  ['settings', '设置插件', 'Settings plugin', '基于 Schema 的开发者与玩家设置作用域、内置基础偏好（语言、文字速度、快进与帧率）及档案持久化桥接。', 'Schema-driven developer and player settings scopes, built-in preferences (locale, text speed, skip mode, frame rate), and profile persistence.'],
  ['spine', 'Spine 骨骼插件', 'Spine skeleton plugin', 'Spine 2D 骨骼实例、角色绑定、多轨道动画混合、换肤与跨平台渲染投影接口。', 'Spine 2D skeleton instances, character bindings, multi-track animation mixing, skins, and renderer projections.'],
  ['sprite', '立绘与 UI 皮肤插件', 'Sprite and UI skin plugin', 'PSD 立绘差分、九宫格 UI 皮肤清单以及 Vite / Quack 构建管线集成。', 'PSD sprite layers, nine-slice UI skin manifests, and Vite/Quack build integration.'],
  ['ui-surface', 'QuaUI 界面插件', 'QuaUI surface plugin', '逻辑层 QuaUI TSX/QSS 界面编译、响应式作用域订阅、跨包 UiSlot 组合与故障隔离边界。', 'Logic-layer QuaUI TSX/QSS surface compilation, reactive scope subscriptions, cross-package UiSlot composition, and fault isolation.'],
];

for (const [feature, zhTitle, enTitle, zhDesc, enDesc] of featurePlugins) {
  add(`packages/plugins/${feature}/README.zh-CN.md`, `docs/plugins/${feature}.md`, zhTitle, zhDesc);
  add(`packages/plugins/${feature}/README.md`, `docs/en/plugins/${feature}.md`, enTitle, enDesc);
}

add('packages/core/engine/docs/global-api.zh-CN.md', 'docs/reference/engine.md', 'Engine 全局 API', '引擎运行时、场景、对话、资源与状态访问接口说明。');
add('packages/core/engine/docs/global-api.md', 'docs/en/reference/engine.md', 'Engine global API', 'Engine runtime, scene, dialogue, asset, and state access helpers.');
add('packages/core/engine/docs/plugin-system.zh-CN.md', 'docs/reference/plugin-system.md', '引擎插件开发', '插件生命周期、依赖关系、管线事件与引擎上下文说明。');
add('packages/core/engine/docs/plugin-system.md', 'docs/en/reference/plugin-system.md', 'Engine plugin system', 'Plugin lifecycle, dependencies, pipeline events, and engine context contracts.');

add('packages/editor/README.md', 'docs/editor/workbench.md', '工作区开发参考', 'Editor 开发、项目与源码保护、预览协议、工具生命周期与验证契约。', { order: 14 });
add('packages/editor/README.en.md', 'docs/en/editor/workbench.md', 'Workbench development reference', 'Editor architecture, source guards, preview integration, tool lifecycle, releases, and validation contracts.', { order: 14 });
for (const [directory, slug, title, englishTitle, description, englishDescription, order] of [
  ['packages/editor/character', 'character', '角色编辑器', 'Character editor', '浏览静态角色与立绘差分，修改源码草稿并核对索引和预览边界。', 'Browse static character and sprite catalogs, apply guarded source drafts, and understand indexing limits.', 6],
  ['packages/editor/animation', 'animation', '动画编辑器', 'Animation editor', '编辑角色数值轨道、关键帧和场景预览，再应用并保存标准动画 JSON。', 'Author numeric character tracks, keyframes, and scene previews, then apply and save standard animation JSON.', 7],
  ['packages/services/plugin-registry', 'registry', 'Registry 服务参考', 'Registry service reference', '插件所有权、自动审查、同步、部署与验证的技术契约。', 'Technical contracts for plugin ownership, review, synchronization, deployment, and validation.', 13]
]) {
  add(`${directory}/README.zh-CN.md`, `docs/editor/${slug}.md`, title, description, { order });
  add(`${directory}/README.md`, `docs/en/editor/${slug}.md`, englishTitle, englishDescription, { order });
}

const translatedDocsMeta = {
  'design/background-composition-animation': [
    '背景合成与动画', 'Background composition and animation',
    '多图层背景合成、轨道插值与播放状态在引擎和渲染器间的投影约定。',
    'Layered background composition, track interpolation, and playback projections across engine and renderers.'
  ],
  'design/background-transitions': [
    '背景过渡与转场着色器', 'Background transitions',
    '背景替换的资源预备握手机制、可复用进退场数值轨道以及自定义 GLSL / WGSL 转场着色器规范。',
    'Asset-prepared background handoff, reusable incoming/outgoing numeric tracks, and custom GLSL/WGSL transition shaders.'
  ],
  'design/cocos-integration-audit': [
    'Cocos 集成审查', 'Cocos integration audit',
    'Cocos Creator 3.8.8 工作区生成、运行时桥接与媒体能力的阶段审查记录。',
    'Integration audit covering Cocos Creator 3.8.8 workspace generation, runtime bridges, and media parity.'
  ],
  'design/dynamic-runtime-qpk': [
    '动态 Runtime QPK', 'Dynamic Runtime QPK architecture',
    '运行期增量内容包的清单结构、信任校验、迁移策略与受保护卸载设计。',
    'Manifest shape, trust verification, state migrations, and guarded unload for runtime QPK packages.'
  ],
  'design/editor-plugins': [
    '编辑器插件契约', 'Editor plugin contributions',
    'QuaEngine Editor 的插件扩展点、沙箱边界、视图注册与清单格式说明。',
    'Extension points, sandbox boundaries, panel registration, and manifest contracts for Editor plugins.'
  ],
  'design/live-audio-effects': [
    '实时音频效果', 'Live audio effects',
    '游戏运行时的可定制音频效果链：参数、存档与各平台处理方式，以及自定义 WASM 步骤的后续计划。',
    'Customizable effect chains during play: parameters, saves, processing per target, and the plan for custom WASM steps.'
  ],
  'design/mobile-rendering-adaptation': [
    '逻辑舞台与屏幕适配', 'Logical stage and screen adaptation',
    '固定比例逻辑舞台、等比黑边缩放、安全区换算与高 DPR 投影的设计说明。',
    'Fixed-aspect logical stage, letterboxed scaling, safe-area conversion, and DPR projection rules.'
  ],
  'design/native-aot-runtime': [
    '原生 AOT 编译与运行时', 'Native AOT compilation and runtime',
    'Native 目标的 Hermes 字节码提前编译、启动校验、运行时限制与动态 QPK 字节码设计。',
    'Ahead-of-time Hermes bytecode, startup checks, runtime limits, and Runtime QPK bytecode for Native builds.'
  ],
  'design/native-text-layout': [
    'Native 文字排版', 'Native text layout and Web parity',
    'Native 渲染器中对白文字换行、字体回退、行高与 Web 排版对齐方案。',
    'Dialogue text wrapping, font fallback, line metrics, and Web layout alignment in the Native renderer.'
  ],
  'design/web-asset-loading': [
    'Web 资源加载流程', 'Web resource loading pipeline',
    '浏览器端 QPK 解析、对象 URL 生命周期、预加载与缓存回收流程说明。',
    'Browser QPK loading, object URL lifetime management, preloading, and cache eviction flow.'
  ],
  'guides/psd-sprite-ui-skin': [
    'PSD 立绘与 UI 皮肤制作', 'PSD sprite and UI skin authoring',
    'PSD/PSB 图层命名约定、九宫格皮肤配置、立绘与皮肤清单生成及 view.plugins.ui 运行时主题投影。',
    'PSD/PSB layer naming conventions, nine-slice skin configuration, manifest generation, and view.plugins.ui runtime theme projection.'
  ],
  'security/web-security': [
    'Web 安全指南', 'Web security guide',
    'Web 部署中的 CSP、SRI、动态运行期模块信任校验与安全响应头配置。',
    'CSP, SRI, runtime module trust checks, and deployment response headers for Web builds.'
  ]
};

for (const folder of ['design', 'guides', 'security']) {
  for (const file of (await files(path.join(docs, folder))).sort()) {
    if (!file.endsWith('.md') || file.endsWith('.zh-CN.md')) continue;
    const name = path.basename(file, '.md');
    const key = `${folder}/${name}`;
    const meta = translatedDocsMeta[key];
    if (!meta) throw new Error(`Missing bilingual metadata for ${key}`);
    const [zhTitle, enTitle, zhDesc, enDesc] = meta;
    add(`docs/${folder}/${name}.zh-CN.md`, `docs/${folder}/${name}.md`, zhTitle, zhDesc);
    add(`docs/${folder}/${name}.md`, `docs/en/${folder}/${name}.md`, enTitle, enDesc);
  }
}

const reviewMeta = {
  'editor-lit-regression-2026-09-22': [
    'Editor Lit 回归排查（2026-09-22）', 'Editor Lit regression (2026-09-22)',
    '2026-09-22 编辑器 Lit 组件渲染回归的复现与修复记录。',
    'Historical record of the 2026-09-22 Editor Lit rendering regression and fix.',
    'zh'
  ],
  'native-hover-flicker-2026-09-22': [
    'Native 主菜单 hover 闪烁排查（2026-09-22）', 'Native main menu hover flicker (2026-09-22)',
    '2026-09-22 Native 主菜单悬停闪烁的原因定位与防复发记录。',
    'Historical record investigating Native main-menu hover flicker and regression guards (2026-09-22).',
    'zh'
  ],
  'native-image-memory-budget-2026-09-22': [
    'Native 图像预热内存预算（2026-09-22）', 'Native image prewarming memory policy (2026-09-22)',
    '2026-09-22 Native 图像预热内存上限与纹理驱逐策略的验证记录。',
    'Historical validation record for Native image prewarming memory budgets and texture eviction (2026-09-22).',
    'en'
  ],
  'native-image-prewarming-2026-09-21': [
    'Native 图像预热验证（2026-09-21）', 'Native image prewarming validation (2026-09-21)',
    '2026-09-21 Native 场景切换前纹理预解码与预热延迟的测量记录。',
    'Historical measurement record for Native pre-scene texture decoding and prewarming latency (2026-09-21).',
    'en'
  ],
  'native-jsc-migration-2026-09-21': [
    'Native JavaScriptCore 迁移验证（2026-09-21）', 'Native JavaScriptCore migration validation (2026-09-21)',
    '2026-09-21 Native 脚本宿主从 QuickJS 迁移到 JavaScriptCore 的验证结论。',
    'Historical validation record for migrating the Native script host from QuickJS to JavaScriptCore (2026-09-21).',
    'en'
  ],
  'native-loading-scene-2026-09-22': [
    'Native 加载场景验证（2026-09-22）', 'Native loading scene validation (2026-09-22)',
    '2026-09-22 Native 业务场景进入前加载过渡界面的测试记录。',
    'Historical test record for the Native pre-scene loading transition screen (2026-09-22).',
    'en'
  ],
  'native-quickjs-performance-2026-09-07': [
    'Native QuickJS 执行优化（2026-09-07）', 'Native QuickJS execution optimization (2026-09-07)',
    '2026-09-07 早期 QuickJS 阶段的执行开销分析与优化记录（已迁移至 JSC）。',
    'Historical analysis of early QuickJS execution overhead before the JavaScriptCore migration (2026-09-07).',
    'zh'
  ],
  'native-renderer-audit-2026-09-05': [
    'Native / Web 渲染审计（2026-09-05）', 'Native and Web renderer audit (2026-09-05)',
    '2026-09-05 至 09-07 Native 与 Web 渲染管线差异的早期基线审计。',
    'Historical baseline audit comparing Native and Web rendering pipelines (2026-09-05, updated 09-07).',
    'zh'
  ],
  'native-renderer-mobile-performance-2026-11-21': [
    'Native 移动端性能与就绪度评估（2026-11-21）', 'Native renderer mobile performance review (2026-11-21)',
    '2026-11-21 Native 渲染器在移动端负载、帧时与平台接入就绪度上的评估记录。',
    'Historical review of Native renderer mobile load, frame budgets, and platform readiness (2026-11-21).',
    'en'
  ],
  'native-sprite-animation-2026-09-07': [
    'Native 立绘与动画实现记录（2026-09-07）', 'Native sprite, animation, and border-image notes (2026-09-07)',
    '2026-09-07 Native 渲染器立绘、动画轨道与 border-image 九宫格实现记录。',
    'Historical implementation notes for Native sprites, animation tracks, and border-image slicing (2026-09-07).',
    'zh'
  ],
  'native-startup-presentation-2026-09-22': [
    'Native 启动与切换画面记录（2026-09-22）', 'Native startup and transition presentation (2026-09-22)',
    '2026-09-22 Native 启动首帧准备完成再上屏与切屏防闪烁的验证记录。',
    'Historical record verifying ready-before-present startup frames and transition stability on Native (2026-09-22).',
    'zh'
  ],
  'native-ui-authoring': [
    'Native UI 编写能力审查', 'Native UI authoring review',
    '早期 Native UI TSX/QSS 编写工作流与能力边界的审查记录。',
    'Historical review of early Native UI TSX/QSS authoring workflows and boundaries.',
    'zh'
  ],
  'native-web-render-parity': [
    'Native / Web 渲染一致性检查', 'Native and Web render parity check',
    'Native 与 Web 渲染结果逐项比对的历史一致性检查记录。',
    'Historical parity comparison checking rendered output between Native and Web targets.',
    'zh'
  ],
  'shared-demo-ui-2026-09-22': [
    'Demo Web / Native 共享界面评审（2026-09-22）', 'Demo shared Web and Native UI review (2026-09-22)',
    '2026-09-22 Demo 在 Web 与 Native 间共用界面结构的验收评审记录。',
    'Historical review validating shared UI structure between Web and Native in the demo (2026-09-22).',
    'en'
  ]
};

for (const file of (await files(path.join(docs, 'reviews'))).sort()) {
  if (!file.endsWith('.md')) continue;
  const name = path.basename(file, '.md');
  const meta = reviewMeta[name];
  if (!meta) throw new Error(`Missing review metadata for ${name}`);
  const [zhTitle, enTitle, zhDesc, enDesc, originalLocale] = meta;
  const rel = path.relative(root, file);
  add(rel, `docs/reviews/${name}.md`, zhTitle, zhDesc, { archive: true, originalLocale });
  add(rel, `docs/en/reviews/${name}.md`, enTitle, enDesc, { archive: true, originalLocale });
}

for (const file of await files(path.join(docs, 'content'))) {
  if (!file.endsWith('.md')) continue;
  add(path.relative(root, file), path.relative(path.join(docs, 'content'), file));
}

const route = destination => '/' + destination.replace(/\.md$/, '').replace(/\/index$/, '').replace(/^pages\/?/, '').replace(/\/$/, '');
const canonicalSourceKey = sourcePath => sourcePath.replace(/\.(?:zh-CN|en)\.md$/, '.md');

const zhRoutes = new Map();
const enRoutes = new Map();
for (const entry of sources) {
  const r = route(entry.destination);
  const targetMap = isEnglishDestination(entry.destination) ? enRoutes : zhRoutes;
  targetMap.set(entry.source, r);
  targetMap.set(canonicalSourceKey(entry.source), r);
}

function rewriteLinks(content, source, locale) {
  const primary = locale === 'en' ? enRoutes : zhRoutes;
  const fallback = locale === 'en' ? zhRoutes : enRoutes;
  // Keep code fences byte-for-byte; only authored prose links need relocation.
  return content.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g).map((part, index) => {
    if (index % 2) return part;
    return part.replace(/(!?\[[^\]\n]*\]\()([^\s)]+)([^)]*\))/g, (all, prefix, target, suffix) => {
      if (/^(?:[a-z]+:|\/|#)/i.test(target)) return all;
      const [pathname, hash] = target.split('#');
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(source), pathname));
      const key = canonicalSourceKey(resolved);
      const mapped = primary.get(resolved) ?? primary.get(key) ?? fallback.get(resolved) ?? fallback.get(key);
      const url = mapped ?? github + resolved;
      return prefix + url + (hash ? '#' + hash : '') + suffix;
    });
  }).join('');
}

await rm(output, { recursive: true, force: true });
const socialImages = [];
const referencedImages = [];
for (const source of sources) {
  const english = isEnglishDestination(source.destination);
  let body = await readFile(path.join(root, source.source), 'utf8');
  if (source.title) {
    body = body.replace(/^# [^\n]*\n/, '');
    // Package README language links are for GitHub; docs owns its locale selector.
    body = body.replace(/^(?:\*\*English\*\* · \[简体中文\]\([^\n]+\)|\[English\]\([^\n]+\) · \*\*简体中文\*\*)\s*$/m, '');
    if (source.archive) {
      const notice = english
        ? (source.originalLocale === 'zh'
          ? '> Historical verification record. Current support status is tracked in [Project status](/docs/en/project/status), and runtime notes live in [Native bytecode runtime](/docs/en/design/native-aot-runtime). The archived report below is kept in its original Chinese.\n\n'
          : '> Historical verification record. Current support status is tracked in [Project status](/docs/en/project/status), and runtime notes live in [Native bytecode runtime](/docs/en/design/native-aot-runtime).\n\n')
        : (source.originalLocale === 'en'
          ? '> 本页为历史验证记录，不代表当前全部平台能力。最新状态见[项目进展](/docs/project/status)，运行时说明见[原生字节码运行时](/docs/design/native-aot-runtime)。下方正文保留当时的英文原始记录。\n\n'
          : '> 本页为历史验证记录，不代表当前全部平台能力。最新状态见[项目进展](/docs/project/status)，运行时说明见[原生字节码运行时](/docs/design/native-aot-runtime)。\n\n');
      body = `${notice}${body}`;
    }
    body = `---\ntitle: ${JSON.stringify(source.title)}\ndescription: ${JSON.stringify(source.description)}\n${source.order === undefined ? '' : `order: ${source.order}\n`}source: ${source.source}\n---\n\n${body}`;
  } else {
    body = body.replace(/^---\n/, `---\nsource: ${source.source}\n`);
  }
  const { data } = matter(body);
  if (!data.image) {
    const entry = { title: data.title, description: data.description, route: route(source.destination) };
    if (!entry.title || !entry.description) throw new Error(`Missing social metadata in ${source.source}`);
    const image = socialImagePath(entry);
    socialImages.push({ ...entry, image });
    referencedImages.push(image);
    body = body.replace(/^---\n/, `---\nimage: ${image}\nimageWidth: 1200\nimageHeight: 630\nimageType: image/png\nimageAlt: ${JSON.stringify(`${entry.title} · QuaEngine ${isEnglishRoute(entry.route) ? 'Creator handbook' : '创作者手册'}`)}\n`);
  }
  if (data.image) referencedImages.push(data.image);
  // Carry the authored locale into custom Markdown projection helpers as well
  // as svedocs metadata. The wrapper also declares the language without JS.
  if (english) {
    const frontmatterEnd = body.indexOf('\n---\n', 4) + 5;
    body = body.slice(0, frontmatterEnd) + '\n<div lang="en">\n\n' + body.slice(frontmatterEnd) + '\n</div>\n';
  }
  body = rewriteLinks(body, source.source, english ? 'en' : 'zh');
  const target = path.join(output, source.destination);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, body);
}
await createSocialImages(socialImages);
await pruneSocialImages(referencedImages);
await writeFile(path.join(docs, '.generated/social-images.json'), JSON.stringify(socialImages, null, 2) + '\n');
await mkdir(path.join(docs, 'static/brand'), { recursive: true });
const brandAssets = [
  'quaengine-icon.png', 'quaengine-icon.svg', 'quaengine-favicon.svg', 'quaengine-favicon.png', 'avatar-96.webp',
  'quaengine-banner.png', 'quaengine-social.png', 'seaside-platform-900.webp', 'quaeditor-icon.png',
  'quadevteam-icon.png', 'quadevteam-logo.png', 'mascot.webp'
];
for (const name of brandAssets) {
  await cp(path.join(root, 'assets/brand', name), path.join(docs, 'static/brand', name));
}
await writeFile(path.join(docs, '.generated/sources.json'), JSON.stringify(sources.map(item => ({ ...item, route: route(item.destination) })), null, 2) + '\n');
console.log(`Prepared ${sources.length} documentation pages and ${brandAssets.length} brand assets.`);
