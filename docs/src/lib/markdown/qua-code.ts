import { createHighlighter, type LanguageRegistration } from 'shiki';
import quaScriptGrammar from '../../../../packages/build/vscode-quascript/syntaxes/quascript.tmLanguage.json' with { type: 'json' };

export const quaCodeThemes = { light: 'github-light', dark: 'github-dark' } as const;

// Build-time only, shared across pages. Reuse the editor's grammar and its TS
// embedding rather than classifying the entire narrative language as TypeScript.
let highlighter: ReturnType<typeof createHighlighter> | undefined;
function getHighlighter() {
  return highlighter ??= createHighlighter({
    themes: Object.values(quaCodeThemes),
    langs: ['typescript', { ...quaScriptGrammar, name: 'quascript', aliases: ['qs'] } as LanguageRegistration]
  });
}

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&#123;/g, '{')
    .replace(/&#125;/g, '}')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeSvelteHtml(value: string): string {
  return value.replaceAll('{', '&#123;').replaceAll('}', '&#125;');
}

function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replaceAll('"', '&quot;');
}

function renderHastNode(node: Node): string {
  if (node.type === 'text') return escapeHtmlText(node.value ?? '');
  if (node.type !== 'element' || !node.tagName) return '';
  const attrs = Object.entries(node.properties ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== false)
    .map(([key, value]) => {
      const attrName = key === 'className' ? 'class' : key;
      const attrValue = Array.isArray(value) ? value.join(' ') : String(value);
      return ` ${attrName}="${escapeHtmlAttr(attrValue)}"`;
    })
    .join('');
  const inner = (node.children ?? []).map(renderHastNode).join('');
  return `<${node.tagName}${attrs}>${inner}</${node.tagName}>`;
}

async function highlightQuaScript(raw: string): Promise<{ preStyle?: string; lines: Node[] }> {
  const hast = (await getHighlighter()).codeToHast(raw.replace(/\n$/, ''), {
    lang: 'quascript',
    themes: quaCodeThemes,
    defaultColor: false
  });
  const highlighted = hast.children.find(child => child.type === 'element' && child.tagName === 'pre') as Node | undefined;
  const highlightedCode = highlighted?.children?.find(child => child.tagName === 'code');
  if (!highlightedCode) throw new Error('QuaScript highlighter did not produce a code block');
  // Match svedocs' line structure so blank lines and token whitespace
  // survive its flex-based line styles without doubling line breaks.
  const lines: Node[] = (highlightedCode.children ?? [])
    .filter(child => child.tagName === 'span')
    .map((line, index) => ({
      ...line,
      properties: { className: ['line'], 'data-line': index + 1 },
      children: [{ type: 'element', tagName: 'span', properties: { className: ['sd-line-content'] }, children: line.children }]
    }));
  const preStyle = typeof highlighted?.properties?.style === 'string' ? highlighted.properties.style : undefined;
  return { preStyle, lines };
}

function updateLanguageLabel(node: Node, label: string): void {
  const className = node.properties?.className;
  const classes = Array.isArray(className) ? className : typeof className === 'string' ? className.split(/\s+/) : [];
  if (classes.includes('sd-code-language')) {
    node.children = [{ type: 'text', value: label }];
    return;
  }
  for (const child of node.children ?? []) updateLanguageLabel(child, label);
}

export function quaCodeBlocks() {
  return async (tree: unknown) => {
    async function visit(node: Node, language = 'zh-CN') {
      const locale = typeof node.properties?.lang === 'string' ? node.properties.lang : language;
      const copyLabel = locale === 'en' ? 'Copy code' : '复制代码';

      // svedocs 0.4+ renders fenced code blocks during remark as raw HTML strings
      // inside mdsvex (with `{`/`}` escaped for Svelte). Re-highlight QuaScript blocks
      // using the VS Code TextMate grammar while preserving svedocs' controls.
      if (node.type === 'raw' && typeof node.value === 'string' && !node.value.includes('data-qua-dsl="true"')) {
        const langMatch = /<pre\b[^>]*\bdata-language="(qs|quascript)"/i.exec(node.value);
        if (langMatch) {
          const copyMatch = /\bdata-copy="([^"]*)"/.exec(node.value);
          if (copyMatch) {
            const raw = unescapeHtml(copyMatch[1]);
            const { preStyle, lines } = await highlightQuaScript(raw);
            const codeHtml = escapeSvelteHtml(lines.map(renderHastNode).join(''));
            let updated = node.value;
            updated = updated.replace(/<pre([^>]*)>/, (_all, attrs: string) => {
              let nextAttrs = attrs;
              if (preStyle) {
                nextAttrs = /\sstyle="[^"]*"/.test(nextAttrs)
                  ? nextAttrs.replace(/\sstyle="[^"]*"/, ` style="${escapeHtmlAttr(preStyle)}"`)
                  : `${nextAttrs} style="${escapeHtmlAttr(preStyle)}"`;
              }
              if (!/\bdata-qua-dsl=/.test(nextAttrs)) nextAttrs += ' data-qua-dsl="true"';
              return `<pre${nextAttrs}>`;
            });
            updated = updated.replace(
              /(<span\b[^>]*class="[^"]*\bsd-code-language\b[^"]*"[^>]*>)[^<]*(<\/span>)/,
              '$1QuaScript$2'
            );
            updated = updated.replace(
              /(<code\b[^>]*>)[\s\S]*?(<\/code>)/,
              `$1${codeHtml}$2`
            );
            node.value = updated;
          }
          return;
        }
      }

      if (node.type === 'element' && node.tagName === 'pre') {
        const code = node.children?.find(child => child.tagName === 'code');
        if (!code || node.properties?.['data-qua-dsl'] || node.properties?.dataQuaDsl) return;
        const alreadyEnhanced = Boolean(node.properties?.['data-enhanced'] || node.properties?.dataEnhanced);
        const classes = String(code.properties?.className ?? '');
        const lang = String(
          node.properties?.['data-language'] ??
          node.properties?.dataLanguage ??
          code.properties?.['data-language'] ??
          code.properties?.dataLanguage ??
          /language-([\w-]+)/.exec(classes)?.[1] ??
          'text'
        );
        const isQuaScript = lang === 'qs' || lang === 'quascript';
        if (alreadyEnhanced && !isQuaScript) return;

        const text = (part: Node): string => part.value ?? (part.children ?? []).map(text).join('');
        const raw = typeof node.properties?.['data-copy'] === 'string'
          ? node.properties['data-copy']
          : typeof node.properties?.dataCopy === 'string'
            ? node.properties.dataCopy
            : text(code);

        if (isQuaScript) {
          const { preStyle, lines } = await highlightQuaScript(raw);
          code.children = lines;
          if (alreadyEnhanced) {
            node.properties = {
              ...node.properties,
              ...(preStyle ? { style: preStyle } : {}),
              'data-qua-dsl': 'true'
            };
            updateLanguageLabel(node, 'QuaScript');
            return;
          }
          const metadata = Object.fromEntries(Object.entries(code.properties ?? {}).filter(([key]) => /^data[-A-Z]/.test(key)));
          node.properties = {
            ...metadata,
            ...node.properties,
            ...(preStyle ? { style: preStyle } : {}),
            className: ['sd-code', 'shiki'],
            'data-language': lang,
            'data-copy': raw,
            'data-enhanced': 'true',
            'data-qua-dsl': 'true'
          };
        } else {
          const metadata = Object.fromEntries(Object.entries(code.properties ?? {}).filter(([key]) => /^data[-A-Z]/.test(key)));
          node.properties = {
            ...metadata,
            ...node.properties,
            className: ['sd-code'],
            'data-language': lang,
            'data-copy': raw,
            'data-enhanced': 'true',
            'data-qua-dsl': 'true'
          };
        }

        // Fallback highlighting put pre-level decoration on code; remove that
        // duplicate frame while retaining the original text and language.
        code.properties = { className: [`language-${lang}`] };
        node.children = [
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['sd-code-header'] },
            children: [
              {
                type: 'element',
                tagName: 'span',
                properties: { className: ['sd-code-language'], 'data-language': lang },
                children: [{ type: 'text', value: isQuaScript ? 'QuaScript' : lang.toUpperCase() }]
              },
              {
                type: 'element',
                tagName: 'button',
                properties: { type: 'button', className: ['sd-code-copy'], 'data-sd-copy': '', 'aria-label': copyLabel, title: copyLabel },
                children: [
                  {
                    type: 'element',
                    tagName: 'svg',
                    properties: { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
                    children: [{ type: 'element', tagName: 'path', properties: { d: 'M9 5h9v14H9zM6 8v12h10' } }]
                  }
                ]
              }
            ]
          },
          code
        ];
        return;
      }
      await Promise.all(node.children?.map(child => visit(child, locale)) ?? []);
    }
    await visit(tree as Node);
  };
}
