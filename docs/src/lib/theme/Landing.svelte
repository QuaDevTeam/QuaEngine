<script lang="ts">
  import { ArrowRight, ArrowUpRight, BookOpen, Braces, Download, GitBranch, Layers, Monitor, Sparkles, Terminal, PencilLine, Package, Check, Copy } from '@lucide/svelte';
  import { resolveLocalizedHref } from 'svedocs/theme/headless';
  import type { SvedocsThemeContext } from 'svedocs/theme/types';
  let { context }: { context: SvedocsThemeContext } = $props();
  let example = $state(0);
  let copied = $state(false);
  let copyError = $state(false);
  const isEn = $derived(context.localeCode === 'en');
  const sourceCommand = 'git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git';

  const copy = $derived(isEn ? {
    heroLine1: 'Where stories',
    heroLine2: 'happen',
    heroPeriod: '.',
    heroIntro1: 'An idea, a line of dialogue, a world of your own.',
    heroIntro2Prefix: 'Turn the story in your head into a playable visual novel with ',
    heroIntro2Suffix: '.',
    readDocs: 'Read the docs',
    downloadEditor: 'Download Editor',
    copyLabel: 'Copy source clone command',
    copiedLabel: 'Source clone command copied',
    copyError: 'Select the command above and copy it manually.',
    copyDone: 'Command copied. Paste it in your terminal to get started.',
    sceneAlt: 'A girl with a ribbon in her hair holds a scriptbook on a seaside platform beneath cherry blossoms at dusk.',
    featuresEyebrow: 'MADE FOR YOUR IMAGINATION',
    featuresTitle: 'Focus on the story, leave the plumbing to us',
    howItWorks: 'See how it works',
    storyEyebrow: 'A FEW LINES. A NEW BEGINNING.',
    storyTitle1: 'Start with',
    storyTitle2: 'a single line.',
    storyDesc1: 'QuaScript keeps scripts readable like a screenplay.',
    storyDesc2: 'Write dialogue, add choices, and layer in backgrounds and music.',
    storyCta: 'Write your first scene',
    storyMiniNote: 'Small choices can branch far ahead.',
    examplesAria: 'QuaScript examples',
    dialogueTag: 'Scene preview',
    toolsEyebrow: 'YOUR CREATIVE WORKSPACE',
    toolsTitle1: 'From draft to next scene,',
    toolsTitle2: 'in one workspace.',
    toolsDesc: 'Manage projects, stage characters and timelines, edit QuaScript, and preview Web and Native builds side by side.',
    toolsCta: 'Get QuaEngine Editor',
    readingEyebrow: 'FIND YOUR NEXT CHAPTER',
    readingTitle: 'Pick up where you want to start.',
    closing1: 'There are plenty of stories out there already.',
    closing2: 'Just not yours yet.',
    closingCta: 'Write the first page',
    examples: [
      { label: 'Write dialogue', title: 'Every story begins with a meeting.', lines: ['// opening.qs', '', 'The afternoon breeze turns an unfinished page.', 'Aoi: There you are.', 'Aoi: What kind of story shall we write today?'], dialogue: 'What kind of story shall we write today?' },
      { label: 'Add choices', title: 'Every choice leaves an echo.', lines: ['// choices.qs', '', 'Aoi: Where should we go next?', '', '- Walk down to the shore -> seaside', '- Stay at the bookshop -> bookshop'], dialogue: 'Where should we go next?' },
      { label: 'Stage the scene', title: 'Give the moment room to breathe.', lines: ['// atmosphere.qs · background & audio plugins', '', "@SetBackground('backgrounds/sunset.png')", "@PlayBGM('evening.ogg', { loop: true })", 'Sunset settles slowly across the town.'], dialogue: 'Sunset settles slowly across the town.' }
    ],
    features: [
      { icon: PencilLine, number: '01', title: 'Write games like scripts', text: 'Dialogue, branches, and staging cues stay clean in QuaScript. Drop into TypeScript whenever logic gets complex.', href: '/docs/authoring/quascript', label: 'Learn QuaScript', tone: 'pink' },
      { icon: Layers, number: '02', title: 'One story, multiple targets', text: 'Web, Cocos, Godot, Unity, and Native share the same engine state. Pick the renderer each release needs without rewriting the script.', href: '/docs/platforms', label: 'Compare targets', tone: 'mint' },
      { icon: Sparkles, number: '03', title: 'Authoring tools in one place', text: 'Standalone Electron editor, character and timeline panels, live preview, and Novel Writer draft review working together.', href: '/docs/editor', label: 'Open the editor guide', tone: 'lilac' }
    ],
    tools: [
      ['Script & code', 'Monaco language service · Statement properties'],
      ['Characters & staging', 'Character catalog · Animation timeline · Voice Studio'],
      ['Preview & debugging', 'Web / Native preview · Source seeking · Store inspector'],
      ['Writing companion', 'Built-in Novel Writer · Project context · Draft review']
    ],
    paths: [
      { icon: BookOpen, title: 'New here?', text: 'Scaffold a project in seconds and run your first playable line.', href: '/docs/getting-started', label: 'Quick start' },
      { icon: Braces, title: 'Ready to write?', text: 'Characters, branching, audio, and story graphs.', href: '/docs/authoring', label: 'Authoring guide' },
      { icon: Package, title: 'Extending the engine?', text: 'Plugins, QPK bundles, and full API reference.', href: '/docs/reference', label: 'Reference' }
    ]
  } : {
    heroLine1: '让故事，',
    heroLine2: '在这里发生',
    heroPeriod: '。',
    heroIntro1: '一点灵感，一段对白，一个属于你的世界。',
    heroIntro2Prefix: '用 ',
    heroIntro2Suffix: '，把心里的故事变成可以相遇的视觉小说。',
    readDocs: '翻开文档',
    downloadEditor: '下载编辑器',
    copyLabel: '复制源码命令',
    copiedLabel: '已复制源码命令',
    copyError: '请选中上方命令手动复制。',
    copyDone: '命令已复制，去终端开始吧。',
    sceneAlt: '樱色黄昏，系着发带的女孩抱着剧本，站在开花的樱树下望向海面。',
    featuresEyebrow: 'MADE FOR YOUR IMAGINATION',
    featuresTitle: '专注于故事，其余交给我们',
    howItWorks: '看看它如何工作',
    storyEyebrow: 'A FEW LINES. A NEW BEGINNING.',
    storyTitle1: '不如，',
    storyTitle2: '从一句「你好」开始。',
    storyDesc1: 'QuaScript 让剧本保持剧本的样子。',
    storyDesc2: '写下对白，放入选项，再为这一刻添上背景与音乐。',
    storyCta: '一起写下第一幕',
    storyMiniNote: '小小的选择，也可以通向很远的地方。',
    examplesAria: 'QuaScript 示例',
    dialogueTag: '故事的一角',
    toolsEyebrow: 'YOUR CREATIVE WORKSPACE',
    toolsTitle1: '从灵感到下一幕，',
    toolsTitle2: '在同一个工作区。',
    toolsDesc: '在独立编辑器中管理项目、编排角色与动画、编辑 QuaScript，并排预览 Web 与 Native 效果。',
    toolsCta: '获取 QuaEngine Editor',
    readingEyebrow: 'FIND YOUR NEXT CHAPTER',
    readingTitle: '从你感兴趣的地方，翻开下一页。',
    closing1: '世界已经有很多故事了。',
    closing2: '但还没有你的这一个。',
    closingCta: '现在，就写下第一页',
    examples: [
      { label: '写下对白', title: '故事，始于一次相遇。', lines: ['// opening.qs', '', '午后的风，翻过还没写完的一页。', '小葵: 终于等到你啦。', '小葵: 今天，我们来写一个怎样的故事？'], dialogue: '今天，我们来写一个怎样的故事？' },
      { label: '做出选择', title: '每个选择，都有回声。', lines: ['// choices.qs', '', '小葵: 接下来，要去哪里呢？', '', '- 去海边听风 -> seaside', '- 在书店停留 -> bookshop'], dialogue: '接下来，要去哪里呢？' },
      { label: '编排演出', title: '让字句，拥有温度。', lines: ['// atmosphere.qs · 启用背景与音频插件', '', "@SetBackground('backgrounds/sunset.png')", "@PlayBGM('evening.ogg', { loop: true })", '整座小城，慢慢染上了晚霞。'], dialogue: '整座小城，慢慢染上了晚霞。' }
    ],
    features: [
      { icon: PencilLine, number: '01', title: '像写故事一样写游戏', text: '对白、分支和演出指令留在 QuaScript 里，保持纸面节奏；复杂逻辑交给 TypeScript。', href: '/docs/authoring/quascript', label: '认识 QuaScript', tone: 'pink' },
      { icon: Layers, number: '02', title: '你的故事，不止一种舞台', text: 'Web、Cocos、Godot、Unity 与 Native 共享同一套引擎状态，按目标平台选用渲染器即可。', href: '/docs/platforms', label: '探索渲染平台', tone: 'mint' },
      { icon: Sparkles, number: '03', title: '把创作工具放在一起', text: '独立编辑器、角色与动画面板、实时预览，加上内置的 Novel Writer 草稿辅助。', href: '/docs/editor', label: '打开创作工作区', tone: 'lilac' }
    ],
    tools: [
      ['剧本与代码', 'Monaco 语言服务 · 语句属性编辑'],
      ['角色与演出', '角色面板 · 动画时间轴 · 配音导演台'],
      ['预览与调试', 'Web / Native 预览 · 源码定位 · 存储检查'],
      ['创作伙伴', '内置 Novel Writer · 项目上下文 · 草稿审核']
    ],
    paths: [
      { icon: BookOpen, title: '第一次见面？', text: '几步创建第一个项目，跑通你的第一段可玩对白。', href: '/docs/getting-started', label: '快速开始' },
      { icon: Braces, title: '带着灵感来写作', text: '角色、分支、音画与故事图。', href: '/docs/authoring', label: '创作指南' },
      { icon: Package, title: '想把引擎再拓展一点', text: '插件、QPK 与各包参考文档。', href: '/docs/reference', label: '参考手册' }
    ]
  });

  const href = (path: string) => resolveLocalizedHref(path, context);
  async function copyCommand() {
    try { await navigator.clipboard.writeText(sourceCommand); copied = true; copyError = false; }
    catch { copyError = true; }
  }
</script>

<div class="qua-landing">
  <section class="qua-hero" aria-labelledby="hero-title">
    <div class="hero-copy">
      <h1 id="hero-title">{copy.heroLine1}<br /><span>{copy.heroLine2}</span><span class="title-period">{copy.heroPeriod}</span><span class="title-sparkle" aria-hidden="true">✦</span></h1>
      <p class="hero-intro">{copy.heroIntro1}<br />{copy.heroIntro2Prefix}<strong>QuaEngine</strong>{copy.heroIntro2Suffix}</p>
      <div class="hero-actions"><a class="qua-button primary" href={href('/docs/getting-started')}>{context.t('home.primaryAction')} <ArrowRight size={18} /></a><a class="qua-button secondary" href={href('/docs/editor/downloads')}><Download size={17} /> {copy.downloadEditor}</a><a class="qua-button secondary" href={href('/docs')}><BookOpen size={17} /> {copy.readDocs}</a></div>
      <div class="install-command"><Terminal size={15} /><code>{sourceCommand}</code><button onclick={copyCommand} aria-label={copied ? copy.copiedLabel : copy.copyLabel}>{#if copied}<Check size={15} />{:else}<Copy size={15} />{/if}</button></div>
      <span class="copy-feedback" aria-live="polite">{copyError ? copy.copyError : copied ? copy.copyDone : ''}</span>
    </div>
    <div class="hero-art">
      <img src="/brand/seaside-platform-900.webp" alt={copy.sceneAlt} width="900" height="600" fetchpriority="high" />
    </div>
  </section>

  <div class="platform-ribbon"><span>A LITTLE ENGINE. A WORLD OF STORIES.</span><div><span>TypeScript</span><span>QuaScript</span><span class="ribbon-star" aria-hidden="true">✦</span><span>Web</span><span>Cocos</span><span>Godot</span><span>Unity</span><span>Native</span></div></div>

  <section class="features-section" aria-labelledby="features-title">
    <div class="section-heading"><div><p class="eyebrow">{copy.featuresEyebrow}</p><h2 id="features-title">{copy.featuresTitle}&nbsp;<span aria-hidden="true">✧</span></h2></div><a class="text-link" href={href('/docs/getting-started/concepts')}>{copy.howItWorks} <ArrowUpRight size={16} /></a></div>
    <div class="feature-grid">{#each copy.features as feature}<a href={href(feature.href)} class="feature-card {feature.tone}"><div class="feature-top"><span class="feature-icon"><feature.icon size={24} strokeWidth={1.6} /></span><span class="feature-number">{feature.number}</span></div><h3>{feature.title}</h3><p>{feature.text}</p><span class="feature-link">{feature.label}<ArrowRight size={16} /></span></a>{/each}</div>
  </section>

  <section class="story-section" aria-labelledby="story-title">
    <div class="story-description"><p class="eyebrow">{copy.storyEyebrow}</p><h2 id="story-title">{copy.storyTitle1}<br />{copy.storyTitle2}</h2><p>{copy.storyDesc1}<br />{copy.storyDesc2}</p><a class="text-link" href={href('/docs/getting-started/first-story')}>{copy.storyCta} <ArrowRight size={17} /></a><div class="story-mini-note"><GitBranch size={18} /> {copy.storyMiniNote}</div></div>
    <div class="example-workbench"><div class="workbench-bar"><div class="window-dots" aria-hidden="true"><i></i><i></i><i></i></div><span>your-first-story</span><Braces size={15} /></div><div class="example-tabs" aria-label={copy.examplesAria}>{#each copy.examples as item, i}<button aria-pressed={example === i} onclick={() => example = i}>{item.label}</button>{/each}</div><div class="example-code" aria-live="polite"><p class="code-caption">{copy.examples[example].title}</p><pre><code>{#each copy.examples[example].lines as line, i}<span class:comment={line.startsWith('//')} class:decorator={line.startsWith('@')} class:choice={line.startsWith('-')}><em aria-hidden="true">{i + 1}</em>{line || ' '}</span>{/each}</code></pre></div><div class="example-dialogue"><img src="/brand/avatar-96.webp" alt="" width="44" height="44" loading="lazy" /><div><span>{copy.dialogueTag}</span><p>{copy.examples[example].dialogue}</p></div><span class="dialogue-next" aria-hidden="true">✦</span></div></div>
  </section>

  <section class="tool-section" aria-labelledby="tools-title"><div class="tool-heading"><Monitor size={22} /><p class="eyebrow">{copy.toolsEyebrow}</p></div><div class="tool-content"><div><h2 id="tools-title">{copy.toolsTitle1}<br />{copy.toolsTitle2}</h2><p>{copy.toolsDesc}</p><a class="qua-button secondary" href={href('/docs/editor/downloads')}>{copy.toolsCta} <ArrowUpRight size={17} /></a></div><div class="tool-list">{#each copy.tools as item, i}<div><span>0{i + 1}</span><div><h3>{item[0]}</h3><p>{item[1]}</p></div><ArrowUpRight size={16} /></div>{/each}</div></div></section>

  <section class="reading-section" aria-labelledby="reading-title"><div class="section-heading"><div><p class="eyebrow">{copy.readingEyebrow}</p><h2 id="reading-title">{copy.readingTitle}</h2></div><span class="reading-flower" aria-hidden="true">✿</span></div><div class="reading-grid">{#each copy.paths as path}<a href={href(path.href)}><path.icon size={22} strokeWidth={1.6} /><h3>{path.title}</h3><p>{path.text}</p><span>{path.label}<ArrowRight size={16} /></span></a>{/each}</div></section>

  <section class="closing-note"><span aria-hidden="true">✦</span><p>{copy.closing1}<br /><strong>{copy.closing2}</strong></p><a href={href('/docs/getting-started')}>{copy.closingCta} <ArrowRight size={17} /></a></section>
</div>
