interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

function classList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return [];
}

// Keep the table's native column layout; its single wrapper owns overflow,
// framing, and keyboard focusability across both svedocs HTML and mdsvex passes.
export function quaTables() {
  return (tree: unknown) => {
    function visit(node: Node, language = 'zh-CN') {
      const locale = typeof node.properties?.lang === 'string' ? node.properties.lang : language;
      const ariaLabel = locale === 'en' ? 'Table' : '表格';
      if (node.properties?.['data-qua-table']) return;
      node.children = node.children?.map(child => {
        if (child.type === 'element' && child.tagName === 'div') {
          const classes = classList(child.properties?.className);
          if (classes.includes('sd-table-scroll') && child.children?.some(grand => grand.type === 'element' && grand.tagName === 'table')) {
            const merged = classes.includes('qua-table-scroll') ? classes : [...classes, 'qua-table-scroll'];
            child.properties = {
              ...child.properties,
              className: merged,
              'data-qua-table': 'true',
              tabIndex: 0,
              role: 'region',
              'aria-label': ariaLabel
            };
            return child;
          }
        }
        if (child.type === 'element' && child.tagName === 'table') {
          return {
            type: 'element',
            tagName: 'div',
            properties: {
              className: ['sd-table-scroll', 'qua-table-scroll'],
              'data-qua-table': 'true',
              tabIndex: 0,
              role: 'region',
              'aria-label': ariaLabel
            },
            children: [child]
          };
        }
        visit(child, locale);
        return child;
      });
    }
    visit(tree as Node);
  };
}
