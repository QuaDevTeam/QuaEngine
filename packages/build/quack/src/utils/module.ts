import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Import a JavaScript or TypeScript module of the project. `version` tells changed copies of a file apart. */
export async function importProjectModule(path: string, version = ''): Promise<Record<string, unknown>> {
  if (!/\.[cm]?ts$/.test(path))
    return await import(/* @vite-ignore */ `${pathToFileURL(path).href}${version && `?v=${version}`}`)

  const source = await readFile(path, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
    },
    fileName: path,
  }).outputText
  const hash = createHash('sha1').update(source).update(version).digest('hex').slice(0, 8)
  const tempFile = resolve(dirname(path), `.${basename(path, extname(path))}.${hash}.${process.pid}.${randomUUID()}.mjs`)
  await writeFile(tempFile, output, 'utf8')
  try {
    return await import(/* @vite-ignore */ pathToFileURL(tempFile).href)
  }
  finally {
    await rm(tempFile, { force: true }).catch(() => {})
  }
}
