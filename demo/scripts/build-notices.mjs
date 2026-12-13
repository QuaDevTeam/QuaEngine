import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Quack collects assets/data on every target. Vite links the same text in index.html.
const root = new URL('../', import.meta.url)
const asset = 'assets/data/NOTICE.txt'
const output = new URL(asset, root)
const inputs = ['../LICENSE', '../assets/fonts/OFL.txt']
async function readText(url) {
  return (await readFile(url, 'utf8')).replaceAll('\r\n', '\n')
}

const sections = await Promise.all(inputs.map(path => readText(new URL(path, import.meta.url))))
const expected = `${sections.map(text => text.trimEnd()).join('\n\n\n')}\n`
if (process.argv.includes('--check')) {
  if (await readText(output) !== expected)
    throw new Error('Outdated Demo notices. Run pnpm --dir demo notices:build')

  const { loadQuaProjectConfig } = await import('@quajs/quack')
  const project = await loadQuaProjectConfig({ cwd: fileURLToPath(root) })
  if (!project.targets.native?.build?.startupAssets?.includes(asset))
    throw new Error('Native startup assets must include the Demo and font notices')
  const html = await readText(new URL('index.html', root))
  if (!html.includes(`rel="license" href="/${asset}"`))
    throw new Error('The Demo Web page must link to its license notice')
}
else {
  await mkdir(new URL('.', output), { recursive: true })
  await writeFile(output, expected)
}
