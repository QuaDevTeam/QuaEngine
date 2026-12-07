import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quaCodeBlocks } from '../src/lib/markdown/qua-code.ts';
import { quaTables } from '../src/lib/markdown/qua-tables.ts';

const text = node => node.value ?? (node.children ?? []).map(text).join('');
const descendants = node => [node, ...(node.children ?? []).flatMap(descendants)];
async function render(source, language) {
  const code = { type: 'element', tagName: 'code', properties: { className: [`language-${language}`] }, children: [{ type: 'text', value: source }] };
  const pre = { type: 'element', tagName: 'pre', children: [code] };
  await quaCodeBlocks()({ type: 'root', children: [pre] });
  return { pre, code };
}

for (const alias of ['qs', 'quascript']) {
  test(`${alias}: native syntax and embedded TypeScript keep source and dual-theme colors`, async () => {
    const source = [
      '<script lang="ts">',
      'export interface Scope { playerName: string }',
      '</script>', '', '// 一封信', '@Wait(300)',
      '小葵: 你好，${scope.playerName}。',
      '- 一起出发 -> scene:letter',
      '信上写着 <img src=x onerror="alert(1)">。', ''
    ].join('\n');
    const { pre, code } = await render(source, alias);
    assert.equal(pre.properties['data-copy'], source);
    assert.equal(code.children.map(text).join('\n'), source.replace(/\n$/, ''));
    const tokens = descendants(code).filter(node => node.properties?.style);
    const styleOf = word => tokens.find(node => text(node).trim() === word)?.properties.style;
    for (const word of ['export', 'Wait', '300', '小葵', 'scope', '一起出发', '->', 'scene:letter']) {
      assert.match(styleOf(word), /--shiki-light:.*--shiki-dark:/, word);
    }
    assert.notEqual(styleOf('export'), styleOf('scope'));
    assert.notEqual(styleOf('Wait'), styleOf('300'));
    assert.notEqual(styleOf('一起出发'), styleOf('->'));
    assert.ok(descendants(code).every(node => !['img', 'script'].includes(node.tagName)), 'Code remains inert text');
  });
}

test('Unknown DSL stays plain text and uses the accessible icon copy control', async () => {
  const source = '<Panel> ${literal} </Panel>\n';
  const { pre, code } = await render(source, 'qui');
  assert.equal(text(code), source);
  assert.equal(pre.properties['data-copy'], source);
  const button = descendants(pre).find(node => node.tagName === 'button');
  assert.equal(button.properties['aria-label'], '复制代码');
  assert.equal(text(button), '');
  assert.ok(button.children.some(node => node.tagName === 'svg'));
});

test('Empty QuaScript and existing svedocs highlighting remain valid', async () => {
  const { pre } = await render('', 'qs');
  assert.equal(pre.properties['data-copy'], '');
  const enhanced = { type: 'element', tagName: 'pre', properties: { dataEnhanced: 'true' }, children: [{ type: 'element', tagName: 'code', children: [{ type: 'text', value: 'const x = 1;' }] }] };
  const original = structuredClone(enhanced);
  await quaCodeBlocks()({ type: 'root', children: [enhanced] });
  assert.deepEqual(enhanced, original);
});


test('English content keeps localized copy labels through the Markdown language boundary', async () => {
  const pre = { type: 'element', tagName: 'pre', children: [{ type: 'element', tagName: 'code', properties: { className: ['language-qs'] }, children: [{ type: 'text', value: 'Aoi: Hello.\n' }] }] };
  const root = { type: 'root', children: [{ type: 'element', tagName: 'div', properties: { lang: 'en' }, children: [pre] }] };
  await quaCodeBlocks()(root);
  const button = descendants(pre).find(node => node.tagName === 'button');
  assert.equal(button.properties['aria-label'], 'Copy code');
  assert.equal(pre.properties['data-copy'], 'Aoi: Hello.\n');
});

test('svedocs 0.4 raw QuaScript blocks are re-highlighted and keep Svelte-safe braces', async () => {
  const raw = {
    type: 'raw',
    value: '<pre class="shiki sd-code" data-language="qs" data-copy="小葵: 你好，&#123;name&#125;。\n- 出发 -&gt; next" data-enhanced="true"><div class="sd-code-header"><span class="sd-code-language" data-language="qs">QS</span><button type="button" class="sd-code-copy" aria-label="复制代码"></button></div><code><span class="line">plain</span></code></pre>'
  };
  await quaCodeBlocks()({ type: 'root', children: [raw] });
  assert.match(raw.value, /data-qua-dsl="true"/);
  assert.match(raw.value, />QuaScript<\/span>/);
  assert.match(raw.value, /--shiki-light:.*--shiki-dark:/);
  assert.ok(!raw.value.includes('{name}'), 'Curly braces remain escaped for Svelte');
  assert.ok(raw.value.includes('&#123;') && raw.value.includes('&#125;'));
});

test('quaTables keeps a single keyboard-scrollable wrapper before or after svedocs table wrapping', () => {
  const bareTable = { type: 'element', tagName: 'table', children: [] };
  const htmlTree = { type: 'root', children: [bareTable] };
  quaTables()(htmlTree);
  assert.equal(htmlTree.children.length, 1);
  const wrapped = htmlTree.children[0];
  assert.equal(wrapped.tagName, 'div');
  assert.deepEqual(wrapped.properties.className, ['sd-table-scroll', 'qua-table-scroll']);
  assert.equal(wrapped.properties.tabIndex, 0);
  assert.equal(wrapped.properties.role, 'region');
  assert.equal(wrapped.properties['aria-label'], '表格');
  assert.equal(wrapped.children.length, 1);
  assert.equal(wrapped.children[0].tagName, 'table');

  const preWrapped = {
    type: 'element',
    tagName: 'div',
    properties: { className: ['sd-table-scroll'] },
    children: [{ type: 'element', tagName: 'table', children: [] }]
  };
  const mdsvexTree = {
    type: 'root',
    children: [{ type: 'element', tagName: 'div', properties: { lang: 'en' }, children: [preWrapped] }]
  };
  quaTables()(mdsvexTree);
  const enhanced = mdsvexTree.children[0].children[0];
  assert.equal(enhanced.tagName, 'div');
  assert.deepEqual(enhanced.properties.className, ['sd-table-scroll', 'qua-table-scroll']);
  assert.equal(enhanced.properties.tabIndex, 0);
  assert.equal(enhanced.properties.role, 'region');
  assert.equal(enhanced.properties['aria-label'], 'Table');
  assert.equal(enhanced.children.length, 1);
  assert.equal(enhanced.children[0].tagName, 'table');
});
