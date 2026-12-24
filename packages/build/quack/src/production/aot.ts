import type { BuildRunner } from './process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { cpus, arch as hostArch, platform as hostPlatform } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface HermesAotSdkPin {
  commit: string
  releaseVersion: string
  hbcVersion: number
  runtimeVersion: string
  sourceArchiveSha256: string
}

export const HERMES_AOT_PIN: HermesAotSdkPin = {
  commit: 'd660d29e6a5cf6b861ccdae196684a9a4dea98af',
  releaseVersion: '1.0.0',
  hbcVersion: 100,
  runtimeVersion: 'hermes-static-d660d29e;hermes-aot-c-api-1;hbc-100',
  sourceArchiveSha256: 'ba26ab2c6ed61fcc5513b7fe34786bb39ad03a62373621ae18143c8239b05244',
}

/**
 * Static Hermes `SHRuntime::units[8]` reserves index `0` as unassigned sentinel,
 * allowing up to `7` (`1..=7`) statically linked `SHUnit`s per process.
 */
export const MAX_HERMES_SH_UNITS = 7

export interface VerifiedHermesAotSdk {
  sdkDir: string
  shermesPath: string
  hermescPath: string
  shermesSha256: string
  hermescSha256: string
  configIncludeDir: string
  internalIncludeDir: string
  publicIncludeDir: string
  runtimeVersion: string
  hbcVersion: number
}

export interface BuildNativeHermesAotOptions {
  root: string
  viteConfig: string
  stageDir: string
  cacheDir?: string
  platform: 'macos' | 'windows' | 'linux' | 'ios' | 'ios-simulator' | 'android'
  rustTarget: string
  macosMinimumSystemVersion?: string
  iosDeploymentTarget?: string
  androidCompileEnv?: Record<string, string | undefined>
  env: NodeJS.ProcessEnv
  run: BuildRunner
  signal?: AbortSignal
  log?: (text: string) => void
  onProgress?: (completed: number, total: number) => void
}

export interface NativeHermesAotBuildArtifact {
  archiveDir: string
  archivePath: string
  manifestSha256: string
  unitCount: number
  cachedUnitCount: number
  dependencies: string[]
  sdkDir: string
  runtimeVersion: string
  hbcVersion: number
}

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')

async function isFile(path: string): Promise<boolean> {
  return await stat(path).then(info => info.isFile()).catch(() => false)
}

export function resolveNativeRustTarget(
  platform: 'macos' | 'windows' | 'linux' | 'ios' | 'ios-simulator' | 'android',
): string {
  const cpu = hostArch() === 'arm64' ? 'aarch64' : 'x86_64'
  switch (platform) {
    case 'macos':
      return `${cpu}-apple-darwin`
    case 'ios':
      return 'aarch64-apple-ios'
    case 'ios-simulator':
      return cpu === 'aarch64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios'
    case 'android':
      return 'aarch64-linux-android'
    case 'windows':
      return 'x86_64-pc-windows-msvc'
    case 'linux':
      return `${cpu}-unknown-linux-gnu`
  }
}

export async function resolveHermesAotSdkDir(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  const explicit = env.QUA_HERMES_AOT_SDK_DIR?.trim()
  if (explicit)
    return resolve(root, explicit)
  let current = resolve(root)
  while (true) {
    const candidate = join(current, '.local/hermes-aot')
    if (await isFile(join(candidate, 'sdk-manifest.json')))
      return candidate
    const parent = dirname(current)
    if (parent === current)
      break
    current = parent
  }
  throw new Error(
    'Missing Static Hermes AOT SDK. Run `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` and set QUA_HERMES_AOT_SDK_DIR (or place it at .local/hermes-aot).',
  )
}

export async function verifyHermesAotSdk(
  root: string,
  rustTarget: string,
  env: NodeJS.ProcessEnv,
): Promise<VerifiedHermesAotSdk> {
  const sdkDir = await resolveHermesAotSdkDir(root, env)
  const manifestPath = join(sdkDir, 'sdk-manifest.json')
  if (!await isFile(manifestPath)) {
    throw new Error(`Static Hermes AOT SDK manifest was not found at ${manifestPath}.`)
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, any>
  if (
    manifest.commit !== HERMES_AOT_PIN.commit
    || manifest.sourceArchiveSha256 !== HERMES_AOT_PIN.sourceArchiveSha256
    || manifest.runtimeVersion !== HERMES_AOT_PIN.runtimeVersion
    || Number(manifest.hbcVersion) !== HERMES_AOT_PIN.hbcVersion
  ) {
    throw new Error(
      `Static Hermes AOT SDK at ${sdkDir} does not match pinned commit ${HERMES_AOT_PIN.commit} (${HERMES_AOT_PIN.runtimeVersion}). Re-run prepare-hermes-aot.py.`,
    )
  }

  const exe = hostPlatform() === 'win32' ? '.exe' : ''
  const shermesPath = join(sdkDir, 'bin', `shermes${exe}`)
  const hermescPath = join(sdkDir, 'bin', `hermesc${exe}`)
  for (const [toolPath, expectedHash, label] of [
    [shermesPath, manifest.shermesSha256, 'shermes'],
    [hermescPath, manifest.hermescSha256, 'hermesc'],
  ] as const) {
    if (!await isFile(toolPath) || sha256(await readFile(toolPath)) !== expectedHash) {
      throw new Error(`Static Hermes ${label} binary failed SHA-256 verification at ${toolPath}.`)
    }
  }

  const targetEntry = manifest.targets?.[rustTarget]
  if (!targetEntry || typeof targetEntry !== 'object') {
    throw new Error(
      `Static Hermes AOT SDK at ${sdkDir} has no staged slice for target ${rustTarget}. Run \`python3 packages/native/sdk/prepare-hermes-aot.py ${sdkDir} --targets ${rustTarget}\`.`,
    )
  }
  for (const [relKey, hashKey] of [
    ['vmArchive', 'vmArchiveSha256'],
    ['jsiArchive', 'jsiArchiveSha256'],
    ['configHeader', 'configHeaderSha256'],
  ] as const) {
    const rel = targetEntry[relKey]
    const filePath = typeof rel === 'string' ? join(sdkDir, rel) : ''
    if (!rel || !await isFile(filePath) || sha256(await readFile(filePath)) !== targetEntry[hashKey]) {
      throw new Error(`Static Hermes target artifact ${relKey} (${rustTarget}) failed SHA-256 verification.`)
    }
  }

  return {
    sdkDir,
    shermesPath,
    hermescPath,
    shermesSha256: manifest.shermesSha256,
    hermescSha256: manifest.hermescSha256,
    configIncludeDir: dirname(join(sdkDir, targetEntry.configHeader)),
    internalIncludeDir: join(sdkDir, 'include/hermes-internal'),
    publicIncludeDir: join(sdkDir, 'include/public'),
    runtimeVersion: HERMES_AOT_PIN.runtimeVersion,
    hbcVersion: HERMES_AOT_PIN.hbcVersion,
  }
}

const AOT_LOADER_PRELUDE_JS = `(() => {
  if (typeof globalThis.TextEncoder !== 'function') {
    globalThis.TextEncoder = class TextEncoder {
      encode(text = '') {
        const str = String(text);
        const bytes = [];
        for (let i = 0; i < str.length; i += 1) {
          let code = str.charCodeAt(i);
          if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
              code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
              i += 1;
            }
          }
          if (code < 0x80) bytes.push(code);
          else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
          else if (code >= 0xd800 && code <= 0xdfff) bytes.push(0xef, 0xbf, 0xbd);
          else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
          else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
        return new Uint8Array(bytes);
      }
    };
  }
  if (typeof globalThis.TextDecoder !== 'function') {
    globalThis.TextDecoder = class TextDecoder {
      decode(input) {
        if (!input) return '';
        const bytes = input instanceof Uint8Array
          ? input
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        let out = '';
        for (let i = 0; i < bytes.length; i += 1) {
          const b0 = bytes[i];
          if (b0 < 0x80) {
            out += String.fromCharCode(b0);
          } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
            out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[++i] & 0x3f));
          } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
            out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
          } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
            const cp = (((b0 & 0x07) << 18) | ((bytes[++i] & 0x3f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f)) - 0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
          } else {
            out += '\\ufffd';
          }
        }
        return out;
      }
    };
  }
  const factories = Object.create(null);
  const cache = Object.create(null);
  let open = true;
  const normalize = (fromId, spec) => {
    if (typeof spec !== 'string' || (!spec.startsWith('./') && !spec.startsWith('../'))) {
      throw new Error('Disallowed external AOT chunk require: ' + String(spec));
    }
    const parts = fromId.split('/');
    parts.pop();
    for (const part of spec.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (parts.length <= 1) throw new Error('AOT chunk require escapes root: ' + spec);
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return parts.join('/');
  };
  Object.defineProperty(globalThis, '__quaAotDefine', {
    value(id, factory) {
      if (!open || Object.prototype.hasOwnProperty.call(factories, id)) {
        throw new Error('AOT chunk registration is closed: ' + String(id));
      }
      factories[id] = factory;
    },
    configurable: true,
    enumerable: false,
    writable: false,
  });
  Object.defineProperty(globalThis, '__quaAotBoot', {
    value(entryId) {
      if (!open) {
        throw new Error('AOT resident bundle has already booted.');
      }
      open = false;
      delete globalThis.__quaAotDefine;
      delete globalThis.__quaAotBoot;
      const load = (id) => {
        if (Object.prototype.hasOwnProperty.call(cache, id)) {
          return cache[id].exports;
        }
        const factory = factories[id];
        if (typeof factory !== 'function') {
          throw new Error('Missing AOT chunk: ' + String(id));
        }
        const mod = { exports: {} };
        cache[id] = mod;
        factory(mod.exports, (spec) => load(normalize(id, spec)), mod);
        return mod.exports;
      };
      return load(entryId);
    },
    configurable: true,
    enumerable: false,
    writable: false,
  });
})();
`

interface TargetCCInvocation {
  compile: (cPath: string, objPath: string) => Promise<void>
  archive: (objPaths: string[], archivePath: string) => Promise<void>
  objExt: string
  archiveName: string
  compilerSignature: string
}

async function resolveTargetCC(
  options: BuildNativeHermesAotOptions,
  sdk: VerifiedHermesAotSdk,
): Promise<TargetCCInvocation> {
  const { platform, rustTarget, run, env } = options
  const includes = [
    `-I${sdk.configIncludeDir}`,
    `-I${sdk.internalIncludeDir}`,
    `-I${sdk.publicIncludeDir}`,
  ]
  const commonFlags = [
    '-c',
    '-w',
    '-O1',
    '-DNDEBUG',
    '-fno-strict-aliasing',
    '-fno-strict-overflow',
    '-fvisibility=hidden',
    ...includes,
  ]

  if (platform === 'macos' || platform === 'ios' || platform === 'ios-simulator') {
    const appleSdk = platform === 'macos' ? 'macosx' : platform === 'ios' ? 'iphoneos' : 'iphonesimulator'
    const arch = rustTarget.startsWith('x86_64-') ? 'x86_64' : 'arm64'
    const minFlag = platform === 'macos'
      ? `-mmacosx-version-min=${options.macosMinimumSystemVersion ?? '11.0'}`
      : platform === 'ios'
        ? `-miphoneos-version-min=${options.iosDeploymentTarget ?? '15.4'}`
        : `-mios-simulator-version-min=${options.iosDeploymentTarget ?? '15.4'}`
    const clangFlags = ['--sdk', appleSdk, 'clang', '-arch', arch, minFlag, ...commonFlags]
    return {
      objExt: '.o',
      archiveName: 'libqua_native_app_aot.a',
      compilerSignature: `apple:${appleSdk}:${arch}:${minFlag}:O1`,
      compile: async (cPath, objPath) => {
        await run('xcrun', [...clangFlags, cPath, '-o', objPath], env)
      },
      archive: async (objPaths, archivePath) => {
        await run('xcrun', ['--sdk', appleSdk, 'libtool', '-static', '-no_warning_for_no_symbols', '-o', archivePath, ...objPaths], env)
      },
    }
  }

  if (platform === 'android') {
    const cc = options.androidCompileEnv?.CC_aarch64_linux_android
    const ar = options.androidCompileEnv?.AR_aarch64_linux_android
    if (!cc || !ar) {
      throw new Error('Android Static Hermes AOT requires CC_aarch64_linux_android and AR_aarch64_linux_android.')
    }
    return {
      objExt: '.o',
      archiveName: 'libqua_native_app_aot.a',
      compilerSignature: `android:${rustTarget}:O1`,
      compile: async (cPath, objPath) => {
        await run(cc, [...commonFlags, '-fPIC', cPath, '-o', objPath], env)
      },
      archive: async (objPaths, archivePath) => {
        await run(ar, ['rcs', archivePath, ...objPaths], env)
      },
    }
  }

  if (platform === 'linux') {
    const cc = env.CC || 'clang'
    const ar = env.AR || 'ar'
    return {
      objExt: '.o',
      archiveName: 'libqua_native_app_aot.a',
      compilerSignature: `linux:${rustTarget}:${cc}:O1`,
      compile: async (cPath, objPath) => {
        await run(cc, [...commonFlags, '-fPIC', cPath, '-o', objPath], env)
      },
      archive: async (objPaths, archivePath) => {
        await run(ar, ['rcs', archivePath, ...objPaths], env)
      },
    }
  }

  // Windows x64 MSVC (`clang-cl` preferred when installed, `cl.exe` fallback)
  const cc = env.CC || 'clang-cl.exe'
  const libTool = env.AR || 'lib.exe'
  const isClangCl = /clang-cl/iu.test(cc)
  return {
    objExt: '.obj',
    archiveName: 'qua_native_app_aot.lib',
    compilerSignature: `windows:${rustTarget}:${cc}:O1`,
    compile: async (cPath, objPath) => {
      const msvcIncludes = [
        `/I${sdk.configIncludeDir}`,
        `/I${sdk.internalIncludeDir}`,
        `/I${sdk.publicIncludeDir}`,
      ]
      const args = isClangCl
        ? ['/nologo', '/c', '/O1', '/MD', '/DNDEBUG', '-fno-strict-aliasing', '-fno-strict-overflow', ...msvcIncludes, cPath, `/Fo${objPath}`]
        : ['/nologo', '/c', '/O1', '/MD', '/DNDEBUG', '/wd4068', '/wd4200', '/wd4201', ...msvcIncludes, cPath, `/Fo${objPath}`]
      await run(cc, args, env)
    },
    archive: async (objPaths, archivePath) => {
      await run(libTool, ['/NOLOGO', `/OUT:${archivePath}`, ...objPaths], env)
    },
  }
}

async function buildChunkedCjsGraph(
  root: string,
  viteConfig: string,
  chunksDir: string,
  graphFile: string,
  run: BuildRunner,
): Promise<void> {
  const require = createRequire(join(root, 'package.json'))
  const vite = pathToFileURL(require.resolve('vite')).href
  const code = `
import { build } from ${JSON.stringify(vite)};
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, isAbsolute } from 'node:path';
const packages = new Set();
const cache = new Map();
async function packageName(id) {
  if (!isAbsolute(id)) return;
  let dir = dirname(id.split('?')[0]);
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
function chunkGroup(id) {
  const clean = id.split('?')[0].replace(/\\\\/g, '/');
  if (clean.endsWith('.qs')) {
    const base = clean.split('/').pop().replace(/[^a-zA-Z0-9_-]/g, '_');
    return 'qs_' + base;
  }
  if (clean.includes('/packages/core/engine/')) return 'qua_engine';
  if (clean.includes('/packages/quaui/')) return 'qua_quaui';
  if (clean.includes('/packages/plugins/')) return 'qua_plugins';
  if (clean.includes('/packages/core/') || clean.includes('/packages/native/') || clean.includes('/packages/render/') || clean.includes('/packages/platform/') || clean.includes('/packages/game/') || clean.includes('/packages/utils/')) return 'qua_core';
  if (clean.includes('/node_modules/')) return 'vendor';
  return undefined;
}
await build({
  root: ${JSON.stringify(root)},
  mode: 'production',
  configFile: ${JSON.stringify(viteConfig)},
  define: { 'import.meta.env.VITE_QUA_EDITOR_PREVIEW': '"0"' },
  build: {
    outDir: ${JSON.stringify(chunksDir)},
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        format: 'cjs',
        codeSplitting: true,
        dynamicImportInCjs: false,
        entryFileNames: 'entry.cjs',
        chunkFileNames: 'chunk-[name]-[hash].cjs',
        manualChunks: chunkGroup,
      },
    },
  },
  plugins: [{
    name: 'qua-production-aot-graph',
    configResolved(resolved) {
      const aotOutput = {
        format: 'cjs',
        codeSplitting: true,
        dynamicImportInCjs: false,
        entryFileNames: 'entry.cjs',
        chunkFileNames: 'chunk-[name]-[hash].cjs',
        manualChunks: chunkGroup,
      };
      if (Array.isArray(resolved.build.rollupOptions.output)) {
        resolved.build.rollupOptions.output = [Object.assign({}, resolved.build.rollupOptions.output[0] || {}, aotOutput)];
      }
    },
    async generateBundle(_options, bundle) {
      const chunkNames = new Set(Object.values(bundle).filter(item => item.type === 'chunk').map(item => item.fileName));
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, info] of Object.entries(chunk.modules)) {
          if (info.renderedLength === 0) continue;
          const name = await packageName(id);
          if (name) packages.add(name);
        }
        for (const imp of [...chunk.imports, ...chunk.dynamicImports]) {
          if (imp.startsWith('@quajs/')) packages.add(imp);
          if (!chunkNames.has(imp)) {
            throw new Error('Unbundled external import in native AOT build: ' + imp + ' (from ' + chunk.fileName + ')');
          }
        }
      }
      await writeFile(${JSON.stringify(graphFile)}, JSON.stringify([...packages].sort()));
    },
  }],
});
`
  await run('node', ['--input-type=module', '-e', code])
}

export async function buildNativeHermesAotArchive(
  options: BuildNativeHermesAotOptions,
): Promise<NativeHermesAotBuildArtifact> {
  const sdk = await verifyHermesAotSdk(options.root, options.rustTarget, options.env)
  const cc = await resolveTargetCC(options, sdk)
  const chunksDir = join(options.stageDir, 'aot-cjs')
  const unitsWorkDir = join(options.stageDir, 'aot-units')
  const archiveDir = join(options.stageDir, 'aot-lib')
  const graphFile = join(options.stageDir, 'aot-graph.json')
  const cacheDir = options.cacheDir ?? resolve(options.root, '.quack-cache/native-aot', options.rustTarget)

  await mkdir(chunksDir, { recursive: true })
  await mkdir(unitsWorkDir, { recursive: true })
  await mkdir(archiveDir, { recursive: true })
  await mkdir(cacheDir, { recursive: true })

  await buildChunkedCjsGraph(options.root, options.viteConfig, chunksDir, graphFile, options.run)
  const dependencies: string[] = JSON.parse(await readFile(graphFile, 'utf8'))

  const chunkFiles = (await readdir(chunksDir)).filter(name => name.endsWith('.cjs')).sort((a, b) => {
    const stableKey = (file: string) => file.replace(/-[\w-]{8}\.cjs$/u, '.cjs')
    return stableKey(a).localeCompare(stableKey(b)) || a.localeCompare(b)
  })
  if (!chunkFiles.includes('entry.cjs')) {
    throw new Error('Native AOT bundler did not emit entry.cjs.')
  }

  const wrappedChunks: Array<{ code: string, bytes: number }> = []
  for (const file of chunkFiles) {
    const body = await readFile(join(chunksDir, file), 'utf8')
    const code = `globalThis.__quaAotDefine(${JSON.stringify(`./${file}`)}, function(exports, require, module) {\n${body}\n});\n`
    wrappedChunks.push({ code, bytes: Buffer.byteLength(code, 'utf8') })
  }

  const bootEpilogue = `(() => {\n  const install = globalThis.__quaInstallResidentAppNamespace;\n  if (typeof install !== 'function') {\n    throw new Error('Missing native AOT resident namespace installer.');\n  }\n  const ns = globalThis.__quaAotBoot('./entry.cjs');\n  install(ns);\n})();\n`

  // Static Hermes `SHRuntime` supports at most `MAX_HERMES_SH_UNITS` (8) linked `SHUnit`s.
  // Partition sorted `.cjs` chunks into <= 8 balanced contiguous shards so parallel C compilation
  // and per-shard SHA-256 object caching scale to arbitrary `.qs` chapter counts without exceeding `SHRuntime::units[8]`.
  const targetShardCount = Math.min(MAX_HERMES_SH_UNITS, Math.max(1, wrappedChunks.length))
  const totalBytes = wrappedChunks.reduce((sum, item) => sum + item.bytes, 0)
  const shardGroups: string[][] = Array.from({ length: targetShardCount }, () => [])
  let currentShard = 0
  let currentShardBytes = 0
  for (let i = 0; i < wrappedChunks.length; i += 1) {
    const item = wrappedChunks[i]!
    const remainingChunks = wrappedChunks.length - i
    const remainingShards = targetShardCount - currentShard
    const idealCap = totalBytes / targetShardCount
    if (
      currentShard < targetShardCount - 1
      && shardGroups[currentShard]!.length > 0
      && remainingChunks >= remainingShards
      && currentShardBytes + item.bytes * 0.5 > idealCap
    ) {
      currentShard += 1
      currentShardBytes = 0
    }
    shardGroups[currentShard]!.push(item.code)
    currentShardBytes += item.bytes
  }
  const nonEmptyShards = shardGroups.filter(group => group.length > 0)
  nonEmptyShards[0]!.unshift(AOT_LOADER_PRELUDE_JS)
  nonEmptyShards[nonEmptyShards.length - 1]!.push(bootEpilogue)
  const unitSources: string[] = nonEmptyShards.map(parts => parts.join('\n'))
  if (unitSources.length > MAX_HERMES_SH_UNITS) {
    throw new Error(`Native AOT shard count (${unitSources.length}) exceeds Static Hermes limit (${MAX_HERMES_SH_UNITS}).`)
  }

  const manifestHasher = createHash('sha256')
  manifestHasher.update(`${sdk.runtimeVersion}\0${options.rustTarget}\0${unitSources.length}\0`)
  for (const src of unitSources) {
    manifestHasher.update(sha256(src))
    manifestHasher.update('\0')
  }
  const manifestSha256 = manifestHasher.digest('hex')

  const objPaths = Array.from<string>({ length: unitSources.length })
  let cachedUnitCount = 0
  let completedUnits = 0

  const jobs = unitSources.map((source, index) => async () => {
    options.signal?.throwIfAborted()
    const unitSymbol = `qua_unit_${index}`
    const shermesFlags = ['-O', '-w', '-Xes6-block-scoping', '-Xasync-generators', '-emit-c', `-exported-unit=${unitSymbol}`]
    const cacheKey = sha256(
      `${sdk.shermesSha256}\0${shermesFlags.join(' ')}\0${cc.compilerSignature}\0${unitSymbol}\0${source}`,
    )
    const cachedObj = join(cacheDir, `${cacheKey}${cc.objExt}`)
    const stagedObj = join(unitsWorkDir, `${unitSymbol}${cc.objExt}`)
    if (await isFile(cachedObj)) {
      await copyFile(cachedObj, stagedObj)
      cachedUnitCount += 1
    }
    else {
      const jsPath = join(unitsWorkDir, `${unitSymbol}.js`)
      const cPath = join(unitsWorkDir, `${unitSymbol}.c`)
      await writeFile(jsPath, source, 'utf8')
      await options.run(
        sdk.shermesPath,
        [...shermesFlags, '-o', cPath, jsPath],
        options.env,
      )
      await cc.compile(cPath, stagedObj)
      await copyFile(stagedObj, cachedObj).catch(() => {})
    }
    objPaths[index] = stagedObj
    completedUnits += 1
    options.onProgress?.(completedUnits, unitSources.length)
  })

  const concurrency = Math.max(1, Math.min(jobs.length, cpus().length))
  let nextJob = 0
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextJob < jobs.length) {
        const index = nextJob
        nextJob += 1
        await jobs[index]!()
      }
    }),
  )

  const externs = unitSources.map((_, index) => `extern SHUnit *sh_export_qua_unit_${index}(void);`).join('\n')
  const tableEntries = unitSources.map((_, index) => `  sh_export_qua_unit_${index},`).join('\n')
  const manifestC = `#include <hermes/VM/static_h.h>
#include <stdint.h>

${externs}

typedef SHUnit *(*QuaShUnitCreator)(void);

const QuaShUnitCreator QUA_AOT_UNITS[] = {
${tableEntries}
};

const uint32_t QUA_AOT_UNIT_COUNT = ${unitSources.length}u;

const QuaShUnitCreator *qua_aot_units_ptr(void) {
  return QUA_AOT_UNITS;
}

uint32_t qua_aot_unit_count(void) {
  return QUA_AOT_UNIT_COUNT;
}

const char *qua_aot_manifest_sha256(void) {
  return "${manifestSha256}";
}
`
  const manifestCPath = join(unitsWorkDir, 'qua_aot_manifest.c')
  const manifestObjPath = join(unitsWorkDir, `qua_aot_manifest${cc.objExt}`)
  await writeFile(manifestCPath, manifestC, 'utf8')
  await cc.compile(manifestCPath, manifestObjPath)

  const archivePath = join(archiveDir, cc.archiveName)
  await cc.archive([...objPaths, manifestObjPath], archivePath)

  return {
    archiveDir,
    archivePath,
    manifestSha256,
    unitCount: unitSources.length,
    cachedUnitCount,
    dependencies,
    sdkDir: sdk.sdkDir,
    runtimeVersion: sdk.runtimeVersion,
    hbcVersion: sdk.hbcVersion,
  }
}

export async function compileHermesBytecode(options: {
  root: string
  jsSourcePath: string
  hbcOutputPath: string
  env: NodeJS.ProcessEnv
  run: BuildRunner
}): Promise<{ hbcVersion: number, sha256: string }> {
  const sdkDir = await resolveHermesAotSdkDir(options.root, options.env)
  const manifestPath = join(sdkDir, 'sdk-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, any>
  if (manifest.commit !== HERMES_AOT_PIN.commit || Number(manifest.hbcVersion) !== HERMES_AOT_PIN.hbcVersion) {
    throw new Error(`Static Hermes SDK at ${sdkDir} does not match pinned commit ${HERMES_AOT_PIN.commit}.`)
  }
  const exe = hostPlatform() === 'win32' ? '.exe' : ''
  const hermescPath = join(sdkDir, 'bin', `hermesc${exe}`)
  if (!await isFile(hermescPath) || sha256(await readFile(hermescPath)) !== manifest.hermescSha256) {
    throw new Error(`Static Hermes hermesc binary failed SHA-256 verification at ${hermescPath}.`)
  }
  await options.run(
    hermescPath,
    ['-O', '-w', '-Xes6-block-scoping', '-Xasync-generators', '-emit-async-break-check', '-emit-binary', '-out', options.hbcOutputPath, options.jsSourcePath],
    options.env,
  )
  const bytes = await readFile(options.hbcOutputPath)
  return {
    hbcVersion: HERMES_AOT_PIN.hbcVersion,
    sha256: sha256(bytes),
  }
}
