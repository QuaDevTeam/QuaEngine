import type { BuildRunner } from './process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Use the project's Vite and config. The emitted graph records actual runtime imports.
 * `commonJsFile` replaces the project's output with one self-contained CommonJS file of that name.
 * With `development`, that file stays readable and gets a source map, and an editor can preview it.
 */
export async function buildProductionVite(root: string, config: string | undefined, outDir: string | undefined, graphFile: string, run: BuildRunner, commonJsFile?: string, development = false): Promise<void> {
  const require = createRequire(join(root, 'package.json'))
  const vite = pathToFileURL(require.resolve('vite')).href
  const code = `
import { build, parseAst } from ${JSON.stringify(vite)};
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, isAbsolute } from 'node:path';
const commonJsFile = ${JSON.stringify(commonJsFile)};
const packages = new Set();
const cache = new Map();
async function packageName(id) {
  const cleanId = id.replace(/^\\0+/, '').split(/[?#]/, 1)[0];
  if (!isAbsolute(cleanId)) return;
  let dir = dirname(cleanId);
  const visited = [];
  let name;
  while (dir !== dirname(dir)) {
    if (cache.has(dir)) { name = cache.get(dir); break; }
    visited.push(dir);
    try { name = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).name; break; } catch {}
    dir = dirname(dir);
  }
  for (const path of visited) cache.set(path, name);
  return name;
}
// Hermes cannot parse import(). Vite inlines the ones it can resolve, so the rest are computed
// and have nothing to load inside an app that is one file.
function rejectDynamicImports(code) {
  if (!/\\bimport\\s*\\(/.test(code)) return code;
  const starts = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ImportExpression') starts.push(node.start);
    for (const child of Object.values(node)) visit(child);
  };
  visit(parseAst(code));
  if (!starts.length) return code;
  for (const start of starts.sort((a, b) => b - a))
    code = code.slice(0, start) + '__quaUnavailableImport' + code.slice(start + 'import'.length);
  return code + '\\nfunction __quaUnavailableImport(id){return Promise.reject(new Error("Cannot import "+id+" in a packaged Native app."))}\\n';
}
await build({ root: ${JSON.stringify(root)}, mode: 'production', configFile: ${JSON.stringify(config)},
  define: ${development ? '{}' : `{ 'import.meta.env.VITE_QUA_EDITOR_PREVIEW': '"0"' }`},
  build: { ${outDir ? `outDir: ${JSON.stringify(outDir)},` : ''} sourcemap: ${development ? '\'hidden\'' : 'false'}, ...(commonJsFile && { emptyOutDir: true, minify: ${!development} }) },
  plugins: [{ name: 'qua-production-graph',
    configResolved(config) {
      if (commonJsFile) config.build.rolldownOptions.output = { format: 'cjs', codeSplitting: false, entryFileNames: commonJsFile };
    },
    async generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, info] of Object.entries(chunk.modules)) {
          if (info.renderedLength === 0) continue;
          const name = await packageName(id); if (name) packages.add(name);
        }
        for (const id of [...chunk.imports, ...chunk.dynamicImports]) {
          if (commonJsFile && !(id in bundle)) throw new Error('Unbundled import in the native app: ' + id);
          if (id.startsWith('@quajs/')) packages.add(id);
        }
        if (commonJsFile) chunk.code = rejectDynamicImports(chunk.code);
      }
      await writeFile(${JSON.stringify(graphFile)}, JSON.stringify([...packages].sort()));
    }
  }]
});`
  await run('node', ['--input-type=module', '-e', code])
}
