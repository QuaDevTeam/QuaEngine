import { defineConfig } from 'svedocs/config';
import { quaCodeBlocks, quaCodeThemes } from './src/lib/markdown/qua-code.ts';
import { quaTables } from './src/lib/markdown/qua-tables.ts';

export default defineConfig({
  site: {
    name: 'QuaEngine',
    title: 'QuaEngine — TypeScript 视觉小说引擎',
    description: '用 QuaScript 写下对白，用 TypeScript 连接世界。面向视觉小说创作者的开源引擎、编辑器与完整文档。',
    url: process.env.DOCS_SITE_URL ?? 'https://quaengine.com'
  },
  content: { root: '.generated/content' },
  build: { mode: 'static' },
  markdown: { rehypePlugins: [quaCodeBlocks, quaTables] },
  theme: {
    defaultMode: 'system',
    pageTransition: true,
    palette: { accent: '#ba5676', neutral: '#65585d' },
    fonts: { sans: 'Nunito Variable, ui-rounded, "PingFang SC", "Microsoft YaHei", sans-serif', mono: '"SFMono-Regular", Consolas, monospace', display: 'Nunito Variable, ui-rounded, "PingFang SC", sans-serif' },
    radius: '16px',
    codeTheme: quaCodeThemes,
    code: { copyButton: true, lineNumbers: false, wrap: false },
    brand: { label: 'QuaEngine', href: '/', mark: false, logo: '/brand/quaengine-icon.png' },
    nav: [
      { label: '文档', labelKey: 'qua.nav.docs', href: '/docs' },
      { label: '创作工具', labelKey: 'qua.nav.editor', href: '/docs/editor' },
      { label: '下载编辑器', labelKey: 'qua.nav.download', href: '/docs/editor/downloads' },
      { label: '参考手册', labelKey: 'qua.nav.reference', href: '/docs/reference' },
      { label: '项目进展', labelKey: 'qua.nav.status', href: '/docs/project/status' }
    ],
    social: [{ label: 'GitHub', href: 'https://github.com/QuaDevTeam/QuaEngine', external: true }],
    footer: { text: 'Made with care, by QuaDevTeam.' }
  },
  i18n: { defaultLocale: 'zh', locales: [{ code: 'zh', label: '简体中文', hreflang: 'zh-CN' }, { code: 'en', label: 'English', hreflang: 'en', ogLocale: 'en_US' }], messages: { en: {
    'qua.nav.docs': 'Docs', 'qua.nav.editor': 'Editor', 'qua.nav.download': 'Download',
    'qua.nav.reference': 'Reference', 'qua.nav.status': 'Progress',
    'qua.brand.home': 'QuaEngine home', 'qua.source': 'GitHub source',
    'qua.handbook': 'Creator handbook', 'qua.firstStory': 'Start with your first line',
    'qua.editSource': 'View / edit this page on GitHub',
    'qua.footer.tagline': 'Every good story deserves to be seen.',
    'qua.footer.docs': 'Read the docs', 'qua.footer.download': 'Download Editor', 'qua.footer.brand': 'Brand assets',
    'qua.footer.contribute': 'Contribute', 'qua.footer.license': 'Licensing',
    'qua.error.search': 'Try searching docs, APIs, or guides',
    'qua.error.explore': 'Keep exploring',
    'qua.error.link.firstStory.title': 'Write your first scene',
    'qua.error.link.firstStory.detail': 'Start with dialogue and learn QuaScript',
    'qua.error.link.editor.title': 'Open the editor workspace',
    'qua.error.link.editor.detail': 'Scripts, characters, and staging',
    'qua.error.link.reference.title': 'Browse the reference',
    'qua.error.link.reference.detail': 'APIs, configuration, and package docs',
    'home.primaryAction': 'Start writing'
  }, zh: {
    'qua.nav.docs': '文档', 'qua.nav.editor': '创作工具', 'qua.nav.download': '下载编辑器', 'qua.nav.reference': '参考手册', 'qua.nav.status': '项目进展',
    'qua.brand.home': 'QuaEngine 首页', 'qua.source': 'GitHub 源码',
    'qua.handbook': '创作者手册', 'qua.firstStory': '从第一句对白开始',
    'qua.editSource': '在 GitHub 查看或修改源文件',
    'qua.footer.tagline': '每个好故事，都值得被看见。',
    'qua.footer.docs': '阅读文档', 'qua.footer.download': '下载编辑器', 'qua.footer.brand': '品牌素材',
    'qua.footer.contribute': '参与共建', 'qua.footer.license': '开源许可',
    'qua.error.search': '试试搜索文档、API 或指南',
    'qua.error.explore': '继续探索',
    'qua.error.link.firstStory.title': '写下第一幕',
    'qua.error.link.firstStory.detail': '从对白开始，认识 QuaScript',
    'qua.error.link.editor.title': '打开创作工具箱',
    'qua.error.link.editor.detail': '剧本、角色与演出编排',
    'qua.error.link.reference.title': '查阅参考手册',
    'qua.error.link.reference.detail': '接口、配置与各包文档',
    'search.placeholder': '搜索文档、API、指南…',
    'home.primaryAction': '开始创作',
    'nav.documentation': '文档导航',
    'nav.primary': '主导航', 'nav.docs': '文档', 'nav.footer': '页脚', 'nav.social': '社区',
    'nav.mobile.open': '打开导航', 'nav.mobile.close': '关闭导航', 'nav.skipToContent': '跳到正文',
    'scope.group': '文档范围', 'scope.locale': '语言', 'scope.localeOptions': '选择语言', 'scope.langShort': '语言',
    'search.trigger': '搜索', 'search.dialog': '搜索文档', 'search.close': '关闭搜索', 'search.query': '搜索关键词',
    'search.results': '搜索结果', 'search.loading': '正在搜索…', 'search.loadingIndex': '正在载入搜索索引…',
    'search.indexError': '搜索索引加载失败，请重试。', 'search.empty': '没有找到相关内容，试试其他关键词。',
    'search.failed': '搜索失败，请重试。', 'search.requestError': '搜索返回错误 {status}。',
    'toc.label': '本页目录', 'heading.anchor': '复制本节链接',
    'article.kind.doc': '文档', 'article.kind.page': '页面', 'article.breadcrumb': '当前位置',
    'article.updated': '更新于 {date}', 'article.edit': '改进本页', 'article.previous': '上一页', 'article.next': '下一页',
    'code.copy': '复制代码', 'code.copied': '已复制', 'code.copyDiff': '复制差异',
    'tools.label': '阅读工具', 'tools.backToTop': '返回顶部',
    'theme.switch': '切换为{mode}主题', 'theme.light': '浅色', 'theme.dark': '深色',
    'error.notFound.title': '这一页，还没有写下', 'error.notFound.description': '可能是地址有误，也可能故事已经搬到了别处。回到文档继续寻找吧。',
    'error.generic.title': '页面暂时无法打开', 'error.generic.description': '请刷新重试，或通过导航继续阅读。',
    'error.status': '错误 {status}', 'error.home': '返回首页', 'error.docs': '阅读文档',
    'render.label': '显示异常', 'render.title': '这部分内容暂时无法显示', 'render.message': '你可以重试，或继续阅读其他内容。',
    'render.details': '错误详情', 'render.tryAgain': '重试', 'render.reload': '刷新页面', 'render.docsHome': '文档首页'
  } } },
  search: { enabled: true, provider: 'local', scope: 'current' },
  ai: false,
  seo: {
    // prepare-content renders branded, per-page PNGs and supplies image frontmatter.
    ogImage: false,
    sitemap: true,
    robots: true,
    defaultAuthor: 'QuaDevTeam',
    defaultAuthorUrl: 'https://github.com/QuaDevTeam',
    defaultAuthorType: 'Organization',
    head: {
      meta: [{ name: 'theme-color', content: '#fffaf6' }],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'Organization',
        '@id': new URL('/#organization', process.env.DOCS_SITE_URL ?? 'https://quaengine.com').href,
        name: 'QuaDevTeam',
        url: 'https://github.com/QuaDevTeam',
        logo: new URL('/brand/quadevteam-icon.png', process.env.DOCS_SITE_URL ?? 'https://quaengine.com').href,
        sameAs: ['https://github.com/QuaDevTeam/QuaEngine']
      }]
    }
  },
  checks: { assets: true, externalLinks: false, translations: true }
});
