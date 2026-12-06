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

async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => entry.isDirectory()
    ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  return nested.flat();
}
function add(source, destination, title, description, archive = false, order) {
  sources.push({ source, destination, title, description, archive, ...(order === undefined ? {} : { order }) });
}
const packages = [
  ['core/assets', 'assets', 'QuaAssets 资源系统'], ['core/store', 'store', 'Store 状态与持久化'],
  ['core/pipeline', 'pipeline', 'Pipeline 事件管线'], ['plugins/story-graph', 'story-graph', '故事图与章节选择'],
  ['build/script-compiler', 'quascript', 'QuaScript 语法与编译器'], ['build/quack', 'quack', 'Quack 打包参考'],
  ['build/vite-plugin', 'vite', 'Vite 集成'], ['build/create-qua-game', 'create-qua-game', '项目脚手架'],
  ['build/language-server', 'language-server', 'QuaScript 语言服务'], ['build/vscode-quascript', 'vscode', 'VS Code 剧本扩展'],
  ['platform/assets-web', 'assets-web', 'Web 资源适配器'],
  ['render/web', 'renderer-web', 'Web 渲染器'], ['render/vue', 'renderer-vue', 'Vue 渲染适配器'],
  ['render/react', 'renderer-react', 'React 渲染适配器'], ['render/svelte', 'renderer-svelte', 'Svelte 渲染适配器'],
  ['render/cocos', 'renderer-cocos', 'Cocos 渲染器与共享 QUI'],
  ['platform/cocos-host', 'cocos-host', 'Creator 宿主与媒体能力'],
  ['platform/store-cocos', 'store-cocos', 'Cocos 存档持久化'],
  ['render/scene', 'renderer-scene', 'Cocos/Godot 共享场景投影'],
  ['platform/scene-host', 'scene-host', '共享场景宿主契约'],
  ['render/godot', 'renderer-godot', 'Godot 渲染适配器'],
  ['platform/godot-host', 'godot-host', 'Godot 宿主与独立项目'],
  ['platform/scene-runtime', 'scene-runtime', '共享场景脚本宿主'],
  ['plugins/embedded', 'embedded', '嵌入会话插件'],
  ['platform/unity-host', 'unity-host', 'Unity 宿主与嵌入包'],
  ['render/unity', 'renderer-unity', 'Unity 渲染适配器'],
  ['native', 'native-stack', 'Native 架构与移动端指南'],
  ['native/sdk', 'native-sdk', 'Native C ABI 1 SDK'],
  ['native/vscode', 'native-vscode', 'Native UI 编辑扩展'],
];
for (const [dir, slug, title] of packages) add(`packages/${dir}/README.md`, `docs/reference/${slug}.md`, title, `${title}的安装方式、公开接口、使用示例与当前约束。`);
for (const feature of ['achievement', 'animation', 'audio', 'background', 'backlog', 'fonts', 'gallery', 'inventory', 'settings', 'sprite']) {
  const names = { achievement: '成就', animation: '动画', audio: '音频', background: '背景', backlog: '回看', fonts: '字体', gallery: '图库', inventory: '物品', settings: '设置', sprite: '立绘与 UI 皮肤' };
  add(`packages/plugins/${feature}/README.md`, `docs/plugins/${feature}.md`, `${names[feature]}插件`, `${names[feature]}插件的配置、TypeScript API、QuaScript 装饰器和渲染契约。`);
}
add('packages/core/engine/docs/global-api.md', 'docs/reference/engine.md', 'Engine 全局 API', '引擎运行时、场景、对话、资源与状态访问接口。');
add('packages/core/engine/docs/plugin-system.md', 'docs/reference/plugin-system.md', '引擎插件开发', '插件生命周期、依赖关系、管线事件和引擎上下文。');
add('packages/editor/README.md', 'docs/editor/workbench.md', '工作区开发参考', 'Editor 开发、项目与源码保护、预览协议、工具生命周期和验证契约。', false, 14);
add('packages/editor/README.en.md', 'docs/en/editor/workbench.md', 'Workbench development reference', 'Editor architecture, source guards, preview integration, tool lifecycle, releases, and validation contracts.', false, 14);
for (const [directory, slug, title, englishTitle, description, englishDescription, order] of [
  ['packages/editor/character', 'character', '角色编辑器', 'Character editor', '浏览静态角色与立绘差分，修改源码草稿并核对索引和预览边界。', 'Browse static character and sprite catalogs, apply guarded source drafts, and understand indexing limits.', 6],
  ['packages/editor/animation', 'animation', '动画编辑器', 'Animation editor', '编辑角色数值轨道、关键帧和场景预览，再应用并保存标准动画 JSON。', 'Author numeric character tracks, keyframes, and scene previews, then apply and save standard animation JSON.', 7],
  ['packages/services/plugin-registry', 'registry', 'Registry 服务参考', 'Registry service reference', '插件所有权、自动审查、同步、部署与验证的技术契约。', 'Technical contracts for plugin ownership, review, synchronization, deployment, and validation.', 13]
]) {
  add(`${directory}/README.zh-CN.md`, `docs/editor/${slug}.md`, title, description, false, order);
  add(`${directory}/README.md`, `docs/en/editor/${slug}.md`, englishTitle, englishDescription, false, order);
}
const designTitles = { 'mobile-rendering-adaptation': '逻辑舞台与屏幕适配', 'web-asset-loading': 'Web 资源加载流程', 'editor-plugins': '编辑器插件契约', 'background-composition-animation': '背景合成与动画', 'background-transitions': '背景转场', 'cocos-integration-audit': 'Cocos 集成审查', 'dynamic-runtime-qpk': '动态 Runtime QPK', 'native-text-layout': 'Native 文字排版', 'native-jsc-runtime': 'JavaScriptCore 运行时' };
for (const folder of ['design', 'reviews', 'security', 'guides']) {
  for (const file of (await files(path.join(docs, folder))).sort()) {
    if (!file.endsWith('.md')) continue;
    const name = path.basename(file, '.md');
    const content = await readFile(file, 'utf8');
    const originalTitle = content.match(/^# (.+)/m)?.[1] ?? name;
    add(path.relative(root, file), `docs/${folder}/${name}.md`, designTitles[name] ?? originalTitle,
      folder === 'reviews' ? `历史验证记录：${originalTitle}。请结合日期、环境和证据限制阅读。` : `${designTitles[name] ?? originalTitle}的实现设计、使用约定与验证要求。`, folder === 'reviews');
  }
}
for (const file of await files(path.join(docs, 'content'))) {
  if (!file.endsWith('.md')) continue;
  add(path.relative(root, file), path.relative(path.join(docs, 'content'), file));
}
const route = destination => '/' + destination.replace(/\.md$/, '').replace(/\/index$/, '').replace(/^pages\/?/, '').replace(/\/$/, '');
const routes = new Map(sources.map(source => [source.source, route(source.destination)]));

function rewriteLinks(content, source) {
  // Keep code fences byte-for-byte; only authored prose links need relocation.
  return content.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g).map((part, index) => {
    if (index % 2) return part;
    return part.replace(/(!?\[[^\]\n]*\]\()([^\s)]+)([^)]*\))/g, (all, prefix, target, suffix) => {
      if (/^(?:[a-z]+:|\/|#)/i.test(target)) return all;
      const [pathname, hash] = target.split('#');
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(source), pathname));
      const mapped = routes.get(resolved);
      const url = mapped ?? github + resolved;
      return prefix + url + (hash ? '#' + hash : '') + suffix;
    });
  }).join('');
}

await rm(output, { recursive: true, force: true });
const socialImages = [];
const referencedImages = [];
for (const source of sources) {
  let body = await readFile(path.join(root, source.source), 'utf8');
  if (source.title) {
    body = body.replace(/^# [^\n]*\n/, '');
    // Package README language links are for GitHub; docs owns its locale selector.
    body = body.replace(/^(?:\*\*English\*\* · \[简体中文\]\([^\n]+\)|\[English\]\([^\n]+\) · \*\*简体中文\*\*)\s*$/m, '');
    if (source.archive) body = `> 本页保留当时的验证结论，不代表当前完整平台能力。当前状态见[项目进展](/docs/project/status)，运行时说明见[JavaScriptCore](/docs/design/native-jsc-runtime)。\n\n${body}`;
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
    body = body.replace(/^---\n/, `---\nimage: ${image}\nimageWidth: 1200\nimageHeight: 630\nimageType: image/png\nimageAlt: ${JSON.stringify(`${entry.title} · QuaEngine ${entry.route.startsWith('/docs/en') ? 'Creator handbook' : '创作者手册'}`)}\n`);
  }
  if (data.image) referencedImages.push(data.image);
  // Carry the authored locale into custom Markdown projection helpers as well
  // as svedocs metadata. The wrapper also declares the language without JS.
  if (source.destination.startsWith('docs/en/')) {
    const frontmatterEnd = body.indexOf('\n---\n', 4) + 5;
    body = body.slice(0, frontmatterEnd) + '\n<div lang="en">\n\n' + body.slice(frontmatterEnd) + '\n</div>\n';
  }
  body = rewriteLinks(body, source.source);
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
console.log(`Prepared ${sources.length} documentation pages and 8 brand assets.`);
