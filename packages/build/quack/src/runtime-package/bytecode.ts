import type { AssetInfo, RuntimePackageManifest, RuntimePackageScriptVariantManifest } from '../core/types'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, posix } from 'node:path'
import process from 'node:process'
import ts from 'typescript'
import { manifestAssetKey } from '../assets/asset-keys'
import { compileHermesBytecode, HERMES_AOT_PIN, HermesSdkError } from '../production/hermes-bytecode'
import { buildRunner } from '../production/process'

/**
 * Whether a runtime package carries Hermes bytecode. Without a value, packages that target Native
 * do. `true` forces it, `false` leaves it out, and `sdkDir` forces it with a specific SDK.
 */
export type HermesBytecodeOption = boolean | { sdkDir: string }

type PackageModules = Pick<RuntimePackageManifest, 'metadata' | 'scripts' | 'scenes' | 'plugins' | 'uiSurfaces' | 'storeMigrations'>

interface ModuleEntry {
  assetName?: string
  variants?: Record<string, RuntimePackageScriptVariantManifest>
}

const BYTECODE_VARIANT = `hermes-hbc-${HERMES_AOT_PIN.hbcVersion}`

/** Whether the package or one of its plugins declares Native renderer support. */
export function targetsNative(modules: PackageModules): boolean {
  return [modules, ...modules.plugins || []].some(({ metadata }) =>
    metadata?.nativeRenderer || (metadata?.renderers as { native?: unknown } | undefined)?.native,
  )
}

/** Explains why Native releases cannot load a package, or returns nothing when they can. */
export function describeMissingHermesBytecode(modules: PackageModules & { id: string }): { assetName: string, message: string } | undefined {
  if (!targetsNative(modules))
    return undefined
  const uncovered = [...new Set(moduleEntries(modules).flatMap(({ assetName, variants }) =>
    assetName && !isBytecode(assetName) && !variants?.[BYTECODE_VARIANT] ? [assetName] : [],
  ))]
  if (uncovered.length === 0)
    return undefined
  return {
    assetName: uncovered[0],
    message: `Runtime package "${modules.id}" targets Native but has no Hermes bytecode for ${uncovered.join(', ')}. Default Native releases cannot load it. Build it without hermesAot: false.`,
  }
}

/**
 * Compiles every module the package declares, in every locale, and declares the results in the
 * module entries. Returns the new assets, which must be part of the package before it is signed.
 */
export async function addHermesBytecode(assets: readonly AssetInfo[], modules: PackageModules, option?: HermesBytecodeOption): Promise<AssetInfo[]> {
  if (!(option ?? targetsNative(modules)))
    return []

  const entries = moduleEntries(modules).flatMap(entry => entry.assetName && !isBytecode(entry.assetName)
    ? [{ entry, name: entry.assetName.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/^scripts\//i, '') }]
    : [])
  const scripts = await Promise.all(assets
    .filter(asset => asset.type === 'scripts' && /\.[cm]?js$/i.test(asset.relativePath))
    .map(async (asset) => {
      const locale = asset.locales[0] || 'default'
      return { asset, locale, name: manifestAssetKey(asset, locale), source: toCommonJs(asset.name, asset.content ?? await readFile(asset.path)) }
    }))
  const locales = [...new Set(scripts.map(script => script.locale))]
  const modulesOf = (locale: string) => scripts.filter(script => script.locale === locale).map(({ name, source }) => [name, source] as const)

  const directory = await mkdtemp(join(tmpdir(), 'qua-runtime-hbc-'))
  const env = { ...process.env, ...(typeof option === 'object' ? { QUA_HERMES_AOT_SDK_DIR: option.sdkDir } : {}) }
  const run = buildRunner(process.cwd(), env)
  const compiled: AssetInfo[] = []
  try {
    for (const name of new Set(entries.map(entry => entry.name))) {
      for (const locale of locales) {
        const translated = scripts.find(script => script.name === name && script.locale === locale)
        const script = translated ?? scripts.find(candidate => candidate.name === name && candidate.locale === 'default')
        if (!script)
          continue
        // Modules without a translation fall back to their default version, as they do on Web.
        const sources = new Map([...modulesOf('default'), ...modulesOf(locale)])
        const modules = collectReachableModules(name, sources)
        // An untranslated module needs a version of its own only when it imports a translated one.
        if (!translated && !modulesOf(locale).some(([module]) => modules.has(module)))
          continue

        // Stack traces show this file name, and it must not vary between builds.
        const workDir = join(directory, String(compiled.length))
        await mkdir(workDir)
        const jsSourcePath = join(workDir, toExtension(basename(name), '.js'))
        const hbcOutputPath = join(workDir, 'module.hbc')
        await writeFile(jsSourcePath, bundleModule(name, modules, sources))
        await compileHermesBytecode({ root: process.cwd(), jsSourcePath, hbcOutputPath, env, run })
        const content = new Uint8Array(await readFile(hbcOutputPath))
        const { variants: _variants, mediaMetadata: _mediaMetadata, pipeline: _pipeline, ...base } = script.asset
        const extension = translated ? '.hbc' : `.${locale}.hbc`
        compiled.push({
          ...base,
          name: toExtension(base.name, extension),
          path: toExtension(base.path, extension),
          relativePath: toExtension(base.relativePath, extension),
          locales: translated ? base.locales : [locale],
          size: content.length,
          hash: createHash('sha256').update(content).digest('hex'),
          mimeType: 'application/octet-stream',
          content,
        })
        for (const { entry } of entries.filter(candidate => candidate.name === name))
          entry.variants = { ...entry.variants, [BYTECODE_VARIANT]: { assetName: toExtension(name, '.hbc') } }
      }
    }
  }
  catch (error) {
    if (option === undefined && error instanceof HermesSdkError)
      throw new HermesSdkError(`${error.message}\nThis runtime package targets Native, whose release apps load only bytecode. To build it without, set hermesAot to false.`)
    throw error
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
  return compiled
}

function moduleEntries(modules: PackageModules): ModuleEntry[] {
  return [
    ...modules.scripts || [],
    ...modules.scenes || [],
    ...modules.plugins || [],
    ...modules.uiSurfaces || [],
    ...modules.storeMigrations || [],
  ]
}

function isBytecode(assetName: string): boolean {
  return assetName.toLowerCase().endsWith('.hbc')
}

function toExtension(path: string, extension: string): string {
  return path.replace(/\.[^./\\]+$/, '') + extension
}

function toCommonJs(fileName: string, source: Uint8Array): string {
  return ts.transpileModule(new TextDecoder().decode(source), {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
}

/**
 * Package modules that `entryName` can load. Bytecode files are self-contained, so each
 * one should carry only its own modules. A computed import can reach any module.
 */
function collectReachableModules(entryName: string, cjsSources: ReadonlyMap<string, string>): Set<string> {
  const reachable = new Set([entryName])
  // Sets visit members added during iteration, so this walks the whole graph.
  for (const name of reachable) {
    let computedImport = false
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const specifier = node.arguments[0]
        if (!specifier || !ts.isStringLiteralLike(specifier)) {
          computedImport = true
        }
        else if (specifier.text.startsWith('.')) {
          const path = posix.join(posix.dirname(name), specifier.text)
          const target = [path, `${path}.js`].find(candidate => cjsSources.has(candidate))
          if (target)
            reachable.add(target)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(name, cjsSources.get(name)!, ts.ScriptTarget.ES2022))
    if (computedImport)
      return new Set(cjsSources.keys())
  }
  return reachable
}

/** Joins `modules`, which include `entryName`, into one script that returns the exports of `entryName`. */
function bundleModule(entryName: string, modules: ReadonlySet<string>, cjsSources: ReadonlyMap<string, string>): string {
  const factoryEntries = [...modules]
    .sort()
    .map(name => `${JSON.stringify(name)}: function(exports, require, module) {\n${cjsSources.get(name)}\n}`)
    .join(',\n')
  return `(() => {
  const shared = globalThis.__quaDirectSharedModules || globalThis.__quaNativeSharedModules || Object.create(null);
  const localFactories = {\n${factoryEntries}\n  };
  const cache = Object.create(null);
  const dirnameOf = (p) => {
    const idx = p.lastIndexOf('/');
    return idx >= 0 ? p.slice(0, idx) : '';
  };
  const resolveLocal = (fromDir, spec) => {
    const parts = fromDir ? fromDir.split('/') : [];
    for (const seg of spec.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (parts.length === 0) throw new Error('Runtime package import escapes package root: ' + spec);
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
    const candidate = parts.join('/');
    if (Object.prototype.hasOwnProperty.call(localFactories, candidate)) return candidate;
    if (Object.prototype.hasOwnProperty.call(localFactories, candidate + '.js')) return candidate + '.js';
    return candidate;
  };
  const load = (fromDir, spec) => {
    if (typeof spec !== 'string') throw new Error('Invalid module specifier.');
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      if (Object.prototype.hasOwnProperty.call(shared, spec)) return shared[spec];
      throw new Error('Disallowed external runtime package import: ' + spec);
    }
    const key = resolveLocal(fromDir, spec);
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key].exports;
    const fn = localFactories[key];
    if (typeof fn !== 'function') throw new Error('Missing package-local module: ' + key);
    const mod = { exports: {} };
    cache[key] = mod;
    fn(mod.exports, (next) => load(dirnameOf(key), next), mod);
    return mod.exports;
  };
  const mod = { exports: {} };
  cache[${JSON.stringify(entryName)}] = mod;
  localFactories[${JSON.stringify(entryName)}](mod.exports, (next) => load(dirnameOf(${JSON.stringify(entryName)}), next), mod);
  return mod.exports;
})();\n`
}
