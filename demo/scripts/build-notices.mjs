import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Quack collects assets/data on every target. Vite links the same text in index.html.
const directory = new URL('../assets/data/', import.meta.url)
const output = new URL('NOTICE.txt', directory)
const inputs = ['../LICENSE', '../assets/fonts/OFL.txt']
async function readText(url) {
  return (await readFile(url, 'utf8')).replaceAll('\r\n', '\n')
}

const sections = await Promise.all(inputs.map(path => readText(new URL(path, import.meta.url))))
const expected = `${sections.map(text => text.trimEnd()).join('\n\n\n')}\n`
if (process.argv.includes('--check')) {
  if (await readText(output) !== expected)
    throw new Error('Outdated Demo notices. Run pnpm --dir demo notices:build')
}
else {
  await mkdir(directory, { recursive: true })
  await writeFile(output, expected)
}
