#!/usr/bin/env node
import type { BundleFormat, QuackConfig, QuackPlugin } from '../core/types'

import { existsSync, writeSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AUDIO_EFFECT_PRESETS } from '@quajs/audio-effects'
import { createQuaScriptLocaleSkeleton, syncQuaScriptLocale } from '@quajs/script-compiler'
import { Command } from 'commander'
import { stringify as stringifyYaml } from 'yaml'
import { AUDIO_EFFECTS_CONFIG_FILE, loadAudioEffectsConfig, processAudioEffects, processAudioFile, resolveAudioEffect } from '../audio/process'
import { QPKBundler } from '../bundlers/qpk-bundler'
import { ZipBundler } from '../bundlers/zip-bundler'
import { QuackBundler } from '../core/bundler'
import { buildLocalePack } from '../i18n/locale-pack'
import { assertQuackPluginSpecifiersTargetIsolation } from '../isolation/target-plugin-isolation'
import { buildQuaProjectProduction } from '../production/build'
import { doctorQuaProjectConfig, findQuaProjectConfigFile, loadQuaProjectConfig, syncQuaProjectCocos } from '../project'
import { buildQuaProjectCocosWorkspace } from '../project/cocos'
import { buildQuaProjectGodotWorkspace } from '../project/godot'
import { buildQuaProjectUnityWorkspace } from '../project/unity'
import { readKeyFile, signQpkFile, verifyQpkFile } from '../security/signature'
import { getErrorMessage, getErrorStack } from '../utils/error'
import { importProjectModule } from '../utils/module'
import { PatchGenerator } from '../workspace/patch-generator'
import { VersionManager } from '../workspace/versioning'
import { WorkspaceManager } from '../workspace/workspace'

const program = new Command()

const VERSION = '0.1.0'

program
  .name('quack')
  .description('QuaEngine Asset Bundler - Package game assets with localization support')
  .version(VERSION)

// Bundle command
program
  .command('bundle')
  .description('Bundle assets from source directory')
  .argument('[source]', 'Source directory containing assets', '.')
  .option('-o, --output <path>', 'Output file path')
  .option('-f, --format <format>', 'Output format (zip|qpk|auto)', 'auto')
  .option('-c, --config <path>', 'Configuration file path')
  .option('--compression-level <level>', 'Compression level (0-9)', '6')
  .option('--no-compress', 'Disable compression')
  .option('--no-encrypt', 'Disable encryption (QPK only)')
  .option('--encryption-key <key>', 'Custom encryption key')
  .option('--sign-key <path>', 'PKCS8 PEM or JWK private key for signing runtime QPK output')
  .option('--sign-key-id <id>', 'Key identifier to write into runtime package signature metadata')
  .option('--plugin <specifier...>', 'Load Quack plugin modules by package name or file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (source, options, command) => {
    try {
      const config = await loadConfig(source, options, command)
      const bundler = new QuackBundler(config)

      console.log(`🚀 Bundling assets from: ${config.source}`)
      console.log(`📦 Output: ${config.output} (${config.format})`)

      const stats = await bundler.bundle()

      console.log('✅ Bundle created successfully!')
      console.log(`📊 ${stats.totalFiles} files, ${formatBytes(stats.totalSize)}, ${stats.processingTime}ms`)
    }
    catch (error) {
      console.error('❌ Bundle creation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Extract command
program
  .command('extract')
  .description('Extract bundle to directory')
  .argument('<bundle>', 'Bundle file to extract')
  .argument('[output]', 'Output directory', '.')
  .option('-v, --verbose', 'Verbose output')
  .action(async (bundlePath, outputDir, options) => {
    try {
      const resolvedBundle = resolve(bundlePath)
      const resolvedOutput = resolve(outputDir)

      if (!existsSync(resolvedBundle)) {
        throw new Error(`Bundle not found: ${resolvedBundle}`)
      }

      console.log(`📦 Extracting: ${resolvedBundle}`)
      console.log(`📁 Output: ${resolvedOutput}`)

      if (bundlePath.endsWith('.qpk')) {
        const qpkBundler = new QPKBundler()
        await qpkBundler.extractBundle(resolvedBundle, resolvedOutput)
      }
      else {
        const zipBundler = new ZipBundler()
        await zipBundler.extractBundle(resolvedBundle, resolvedOutput)
      }

      console.log('✅ Bundle extracted successfully!')
    }
    catch (error) {
      console.error('❌ Extraction failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// List command
program
  .command('list')
  .description('List contents of bundle')
  .argument('<bundle>', 'Bundle file to inspect')
  .option('-v, --verbose', 'Verbose output')
  .action(async (bundlePath, options) => {
    try {
      const resolvedBundle = resolve(bundlePath)

      if (!existsSync(resolvedBundle)) {
        throw new Error(`Bundle not found: ${resolvedBundle}`)
      }

      console.log(`📦 Listing contents: ${resolvedBundle}`)

      let contents: string[]
      if (bundlePath.endsWith('.qpk')) {
        const qpkBundler = new QPKBundler()
        contents = await qpkBundler.listContents(resolvedBundle)
      }
      else {
        const zipBundler = new ZipBundler()
        contents = await zipBundler.listContents(resolvedBundle)
      }

      console.log(`\n📋 Found ${contents.length} entries:`)
      for (const entry of contents.sort()) {
        console.log(`  ${entry}`)
      }
    }
    catch (error) {
      console.error('❌ List failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Verify command
program
  .command('verify')
  .description('Verify bundle integrity')
  .argument('<bundle>', 'Bundle file to verify')
  .option('--public-key <path>', 'SPKI PEM or JWK public key for runtime QPK signature verification')
  .option('--require-signature', 'Require runtime QPK signature metadata')
  .option('--key-id <id>', 'Expected runtime QPK signature keyId')
  .option('-v, --verbose', 'Verbose output')
  .action(async (bundlePath, options) => {
    try {
      const resolvedBundle = resolve(bundlePath)

      if (!existsSync(resolvedBundle)) {
        throw new Error(`Bundle not found: ${resolvedBundle}`)
      }

      console.log(`🔍 Verifying: ${resolvedBundle}`)

      let result: { valid: boolean, errors: string[] }
      if (bundlePath.endsWith('.qpk')) {
        result = await verifyQpkFile(resolvedBundle, {
          expectedKeyId: options.keyId,
          publicKey: options.publicKey ? await readKeyFile(resolve(options.publicKey)) : undefined,
          requireSignature: options.requireSignature,
        })
      }
      else {
        const zipBundler = new ZipBundler()
        result = await zipBundler.verifyBundle(resolvedBundle)
      }

      if (result.valid) {
        console.log('✅ Bundle is valid')
      }
      else {
        console.log('❌ Bundle verification failed:')
        for (const error of result.errors) {
          console.log(`  - ${error}`)
        }
        process.exit(1)
      }
    }
    catch (error) {
      console.error('❌ Verification failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Sign command
program
  .command('sign')
  .description('Sign a runtime QPK bundle')
  .argument('<qpk>', 'QPK file to sign in place')
  .requiredOption('--key <path>', 'PKCS8 PEM or JWK private key')
  .requiredOption('--key-id <id>', 'Signature key identifier')
  .option('-v, --verbose', 'Verbose output')
  .action(async (qpkPath, options) => {
    try {
      const resolvedQpk = resolve(qpkPath)
      if (!existsSync(resolvedQpk)) {
        throw new Error(`QPK not found: ${resolvedQpk}`)
      }

      const manifest = await signQpkFile(resolvedQpk, {
        keyId: options.keyId,
        privateKey: await readKeyFile(resolve(options.key)),
      })

      console.log(`✅ QPK signed: ${resolvedQpk}`)
      console.log(`🔐 Package: ${manifest.runtimePackage?.id}`)
      console.log(`🔑 Key ID: ${manifest.runtimePackage?.signature?.keyId}`)
    }
    catch (error) {
      console.error('❌ Signing failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Init command - create sample config
program
  .command('init')
  .description('Initialize Quack configuration file')
  .option('-f, --force', 'Overwrite existing configuration')
  .action(async (options) => {
    try {
      const configPath = resolve('quack.config.js')

      if (existsSync(configPath) && !options.force) {
        console.log('❌ Configuration file already exists. Use --force to overwrite.')
        process.exit(1)
      }

      const sampleConfig = `import { defineConfig } from '@quajs/quack'
import { AssetPipelinePlugin, ImageOptimizationPlugin, BundleAnalyzerPlugin, AESEncryptionPlugin } from '@quajs/quack/plugins'

export default defineConfig({
  source: './assets',
  output: './dist',
  format: 'auto', // 'zip' in development, 'qpk' in production
  assetTargets: [
    {
      name: 'default-webp-aac-webm',
      suffix: 'default-webp-aac-webm',
      browserCondition: 'image/webp',
      pipeline: {
        // Defaults: images/characters -> webp, audio -> aac, video -> webm.
        images: { quality: 84 },
        characters: { quality: 84 },
        audio: { bitrate: '128k' },
        video: { crf: 32 },
        fonts: { format: 'woff2' }
      }
    },
    {
      name: 'safari-jxl',
      suffix: 'safari-jxl',
      browserCondition: 'image/jxl',
      pipeline: {
        images: { format: 'jxl', quality: 90 },
        characters: { format: 'jxl', quality: 90 },
        audio: { bitrate: '128k' },
        video: { crf: 32 },
        fonts: { format: 'woff2' }
      }
    }
  ],
  compression: {
    level: 6,
    algorithm: 'lzma'
  },
  encryption: {
    enabled: process.env.NODE_ENV === 'production',
    algorithm: 'xor', // or 'custom' with plugin
    // key: process.env.QUACK_ENCRYPTION_KEY, // Automatic from environment
    // For custom encryption:
    // algorithm: 'custom',
    // plugin: new AESEncryptionPlugin(process.env.QUACK_ENCRYPTION_KEY)
  },
  plugins: [
    new AssetPipelinePlugin({
      tools: {
        // JPEG XL needs an external encoder such as cjxl.
        jxl: { binary: 'cjxl' },
        // Audio/video defaults are ffmpeg; set explicit paths in CI if needed.
        audio: { binary: 'ffmpeg' },
        video: { binary: 'ffmpeg' },
        // Font subsetting defaults to pyftsubset from fonttools.
        fonts: { binary: 'pyftsubset' }
      }
    }),
    new ImageOptimizationPlugin({
      quality: 85,
      progressive: true,
      stripMetadata: true,
      pngquant: {
        enabled: false, // Set true when pngquant is installed locally.
        quality: [65, 90],
        speed: 3
      }
    }),
    new BundleAnalyzerPlugin()
  ],
  ignore: [
    '**/*.tmp',
    '**/.*',
    'node_modules/**'
  ]
})
`

      await writeFile(configPath, sampleConfig, 'utf8')
      console.log('✅ Configuration file created: quack.config.js')
    }
    catch (error) {
      console.log('❌ Failed to create configuration:', getErrorMessage(error))
      process.exit(1)
    }
  })

// Create patch command
program
  .command('patch')
  .description('Create patch bundle between two versions')
  .option('--from <version>', 'Source version number', Number.parseInt)
  .option('--to <version>', 'Target version number', Number.parseInt)
  .option('--from-build <build>', 'Source build number')
  .option('--to-build <build>', 'Target build number')
  .option('-o, --output <path>', 'Output patch file path')
  .option('-f, --format <format>', 'Patch format (zip|qpk)', 'zip')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      if (!options.from || !options.to) {
        console.error('❌ Both --from and --to version numbers are required')
        process.exit(1)
      }

      const patchGenerator = new PatchGenerator()
      const versionManager = new VersionManager()

      // Get build logs
      let fromBuildLog, toBuildLog

      if (options.fromBuild) {
        fromBuildLog = await versionManager.getBuildLog(options.fromBuild)
      }
      else {
        fromBuildLog = await versionManager.getBuildLogByVersion(options.from)
      }

      if (options.toBuild) {
        toBuildLog = await versionManager.getBuildLog(options.toBuild)
      }
      else {
        toBuildLog = await versionManager.getBuildLogByVersion(options.to)
      }

      if (!fromBuildLog) {
        console.error(`❌ Build log not found for version ${options.from}`)
        process.exit(1)
      }

      if (!toBuildLog) {
        console.error(`❌ Build log not found for version ${options.to}`)
        process.exit(1)
      }

      // Generate output path if not provided
      const outputPath = options.output || `patch-${options.from}-to-${options.to}.${options.format}`

      console.log(`🔧 Creating patch from version ${options.from} to ${options.to}`)
      console.log(`📦 Output: ${outputPath}`)

      await patchGenerator.generatePatch({
        fromVersion: options.from,
        toVersion: options.to,
        fromBuildLog,
        toBuildLog,
        output: resolve(outputPath),
        format: options.format as BundleFormat,
      })

      console.log('✅ Patch created successfully!')
    }
    catch (error) {
      console.error('❌ Patch creation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Version info command
program
  .command('version-info')
  .description('Show version and build information')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const versionManager = new VersionManager()
      const index = await versionManager.getBundleIndex()

      if (!index) {
        console.log('📦 No bundles found')
        return
      }

      console.log('📦 Bundle Version Information')
      console.log(`Current Version: ${index.currentVersion}`)
      console.log(`Current Build: ${index.currentBuild}`)

      if (index.latestBundle) {
        console.log(`\n📋 Latest Bundle:`)
        console.log(`  File: ${index.latestBundle.filename}`)
        console.log(`  Version: ${index.latestBundle.version}`)
        console.log(`  Build: ${index.latestBundle.buildNumber}`)
        console.log(`  Created: ${new Date(index.latestBundle.created).toLocaleString()}`)
        console.log(`  Size: ${formatBytes(index.latestBundle.size)}`)
      }

      if (options.verbose && index.previousBuilds.length > 0) {
        console.log(`\n📜 Previous Builds:`)
        for (const build of index.previousBuilds.slice(0, 5)) {
          console.log(`  v${build.version} (${build.buildNumber}) - ${formatBytes(build.size)} - ${new Date(build.created).toLocaleString()}`)
        }
      }

      if (index.availablePatches.length > 0) {
        console.log(`\n🔧 Available Patches: ${index.availablePatches.length}`)
        if (options.verbose) {
          for (const patch of index.availablePatches.slice(0, 5)) {
            console.log(`  ${patch.filename} (v${patch.fromVersion} → v${patch.toVersion}) - ${patch.changeCount} changes`)
          }
        }
      }
    }
    catch (error) {
      console.error('❌ Failed to show version info:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// List builds command
program
  .command('builds')
  .description('List all build logs')
  .option('-v, --verbose', 'Verbose output')
  .option('--limit <number>', 'Limit number of builds shown', '10')
  .action(async (options) => {
    try {
      const versionManager = new VersionManager()
      const index = await versionManager.getBundleIndex()

      if (!index) {
        console.log('📦 No builds found')
        return
      }

      const limit = Number.parseInt(options.limit)
      const allBuilds = [
        ...(index.latestBundle ? [index.latestBundle] : []),
        ...index.previousBuilds,
      ].slice(0, limit)

      console.log(`📜 Build History (showing ${allBuilds.length} builds)`)
      console.log('')

      for (const build of allBuilds) {
        console.log(`📦 Version ${build.version} (${build.buildNumber})`)
        console.log(`   File: ${build.filename}`)
        console.log(`   Created: ${new Date(build.created).toLocaleString()}`)
        console.log(`   Size: ${formatBytes(build.size)}`)
        if (options.verbose) {
          console.log(`   Hash: ${build.hash}`)
        }
        console.log('')
      }
    }
    catch (error) {
      console.error('❌ Failed to list builds:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// List patches command
program
  .command('patches')
  .description('List available patches')
  .option('--from <version>', 'Filter by source version', Number.parseInt)
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const patchGenerator = new PatchGenerator()
      const patches = await patchGenerator.listAvailablePatches(options.from)

      if (patches.length === 0) {
        if (options.from) {
          console.log(`🔧 No patches found from version ${options.from}`)
        }
        else {
          console.log('🔧 No patches available')
        }
        return
      }

      console.log(`🔧 Available Patches (${patches.length} found)`)
      console.log('')

      for (const patch of patches) {
        console.log(`📦 ${patch.filename}`)
        console.log(`   From: v${patch.fromVersion} → v${patch.toVersion}`)
        console.log(`   Changes: ${patch.changeCount}`)
        console.log(`   Created: ${new Date(patch.created).toLocaleString()}`)
        console.log(`   Size: ${formatBytes(patch.size)}`)
        if (options.verbose) {
          console.log(`   Patch Version: ${patch.patchVersion}`)
        }
        console.log('')
      }
    }
    catch (error) {
      console.error('❌ Failed to list patches:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Validate patch command
program
  .command('validate-patch')
  .description('Validate patch file')
  .argument('<patch>', 'Patch file to validate')
  .option('--target-version <version>', 'Target version to validate against', Number.parseInt)
  .option('-v, --verbose', 'Verbose output')
  .action(async (patchPath, options) => {
    try {
      const resolvedPatch = resolve(patchPath)

      if (!existsSync(resolvedPatch)) {
        throw new Error(`Patch file not found: ${resolvedPatch}`)
      }

      console.log(`🔍 Validating patch: ${resolvedPatch}`)

      const patchGenerator = new PatchGenerator()
      const validation = await patchGenerator.validatePatch(resolvedPatch, options.targetVersion)

      if (validation.valid) {
        console.log('✅ Patch validation successful!')
        console.log('')
        console.log('📋 Changes this patch will make:')
        console.log(`   Add ${validation.changes.willAdd.length} files`)
        console.log(`   Modify ${validation.changes.willModify.length} files`)
        console.log(`   Delete ${validation.changes.willDelete.length} files`)

        if (options.verbose) {
          if (validation.changes.willAdd.length > 0) {
            console.log('\n➕ Files to be added:')
            validation.changes.willAdd.forEach(file => console.log(`   ${file}`))
          }
          if (validation.changes.willModify.length > 0) {
            console.log('\n📝 Files to be modified:')
            validation.changes.willModify.forEach(file => console.log(`   ${file}`))
          }
          if (validation.changes.willDelete.length > 0) {
            console.log('\n🗑️  Files to be deleted:')
            validation.changes.willDelete.forEach(file => console.log(`   ${file}`))
          }
        }
      }
      else {
        console.log('❌ Patch validation failed!')
        console.log('')
        console.log('🚫 Errors found:')
        validation.errors.forEach(error => console.log(`   ${error}`))
        process.exit(1)
      }
    }
    catch (error) {
      console.error('❌ Patch validation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

const i18n = program
  .command('i18n')
  .description('QuaScript localization helpers')

i18n
  .command('sync')
  .description('Synchronize a locale .qs overlay with its base .qs file')
  .argument('<base>', 'Base QuaScript file')
  .argument('<locale>', 'Locale QuaScript overlay file')
  .option('-o, --output <path>', 'Output path. Defaults to overwriting the locale file.')
  .option('--state <path>', 'Sync state JSON path. Defaults to <output>.sync.json.')
  .option('--skeleton <locale>', 'Create a new locale skeleton when the locale file does not exist')
  .option('-v, --verbose', 'Verbose output')
  .action(async (basePath, localePath, options) => {
    try {
      const resolvedBase = resolve(basePath)
      const resolvedLocale = resolve(localePath)
      const outputPath = resolve(options.output || localePath)
      const statePath = resolve(options.state || `${outputPath}.sync.json`)
      const baseSource = await readFile(resolvedBase, 'utf8')
      if (!existsSync(resolvedLocale) && !options.skeleton) {
        throw new Error(`Locale file does not exist: ${resolvedLocale}. Pass --skeleton <locale> to create one.`)
      }
      const localeSource = existsSync(resolvedLocale)
        ? await readFile(resolvedLocale, 'utf8')
        : createQuaScriptLocaleSkeleton(baseSource, options.skeleton)
      const previousState = existsSync(statePath)
        ? JSON.parse(await readFile(statePath, 'utf8'))
        : undefined
      const result = syncQuaScriptLocale(baseSource, localeSource, { previousState })

      await mkdir(dirname(outputPath), { recursive: true })
      await writeFile(outputPath, result.source, 'utf8')
      await mkdir(dirname(statePath), { recursive: true })
      await writeFile(statePath, JSON.stringify(result.state, null, 2), 'utf8')

      const counts = result.units.reduce<Record<string, number>>((acc, unit) => {
        acc[unit.status] = (acc[unit.status] || 0) + 1
        return acc
      }, {})
      console.log(`✅ Synced locale overlay: ${outputPath}`)
      console.log(`🧭 Sync state: ${statePath}`)
      console.log(`📊 matched=${counts.matched || 0}, needs-review=${counts['needs-review'] || 0}, todo=${counts.todo || 0}, conflict=${counts.conflict || 0}, obsolete=${result.obsolete.length}`)
      if (options.verbose) {
        for (const unit of result.units) {
          console.log(`  ${unit.status.padEnd(12)} ${unit.base.kind} ${unit.base.character || unit.base.target || unit.base.id}`)
        }
      }
    }
    catch (error) {
      console.error('❌ i18n sync failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

i18n
  .command('pack')
  .description('Build a deferred locale QPK Runtime Package')
  .argument('<source>', 'Source directory containing localized assets')
  .requiredOption('--locale <locale>', 'Locale to package, for example zh-CN')
  .requiredOption('--base <path>', 'Base QPK or manifest.json used for diffing and script ids')
  .requiredOption('--target <target...>', 'Locale pack target, formatted as runtimePackage:id or bundle:id')
  .requiredOption('-o, --output <path>', 'Output QPK file')
  .option('--base-source <dir>', 'Base source directory. Required for localized .qs overlays.')
  .option('--package-id <id>', 'Runtime package id. Defaults to <targetId>.locale.<locale>.')
  .option('--version <version>', 'Runtime package version')
  .option('--priority <priority>', 'Runtime package priority')
  .option('--compression-level <level>', 'QPK compression level (0 disables compression)', '0')
  .option('--signature <value>', 'Runtime package signature value')
  .option('-v, --verbose', 'Verbose output')
  .action(async (source, options) => {
    try {
      const compressionLevel = Number.parseInt(options.compressionLevel, 10)
      const result = await buildLocalePack({
        source: resolve(source),
        base: resolve(options.base),
        baseSource: options.baseSource ? resolve(options.baseSource) : undefined,
        locale: options.locale,
        targets: parseLocalePackTargets(options.target),
        output: resolve(options.output),
        packageId: options.packageId,
        version: options.version,
        priority: options.priority === undefined ? undefined : Number.parseInt(options.priority, 10),
        compression: {
          algorithm: compressionLevel > 0 ? 'lzma' : 'none',
          level: compressionLevel,
        },
        signature: options.signature ? { value: options.signature } : undefined,
      })

      console.log(`✅ Locale pack created: ${result.output}`)
      console.log(`🌍 Locale: ${result.manifest.runtimePackage?.localePack?.locale}`)
      console.log(`📦 Package: ${result.manifest.runtimePackage?.id}`)
      console.log(`📊 ${result.assets.length} localized files, ${formatBytes(result.assets.reduce((sum, asset) => sum + asset.size, 0))}`)
    }
    catch (error) {
      console.error('❌ i18n pack failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

const audio = program
  .command('audio')
  .description('Render effects into raw sound files before they become assets')

audio
  .command('process')
  .description(`Process the files listed in ${AUDIO_EFFECTS_CONFIG_FILE}, or one file with --effect`)
  .argument('[input]', 'One raw file')
  .argument('[output]', 'Result for that file')
  .option('-e, --effect <name>', 'Effect for a single file: a built-in one or one from the configuration')
  .option('-c, --config <path>', 'Audio effects configuration', AUDIO_EFFECTS_CONFIG_FILE)
  .option('-f, --force', 'Replace asset files that this command did not write')
  .option('--ffmpeg <path>', 'ffmpeg binary', 'ffmpeg')
  .option('--result-file <path>', 'Write the processed, unchanged and stale files as JSON')
  .option('-v, --verbose', 'Verbose output')
  .action(async (input, output, options) => {
    try {
      if (input) {
        if (!output || !options.effect)
          throw new Error('A single file needs an output path and --effect <name>.')
        const effect = resolveAudioEffect(options.effect, (await loadGameAudioEffects(options.config))?.effects)
        await processAudioFile(input, output, effect, { ffmpegBinary: options.ffmpeg, baseDir: dirname(resolve(options.config)) })
        console.log(`✅ ${output}`)
        return
      }
      const result = await processAudioEffects({ config: options.config, force: options.force, ffmpegBinary: options.ffmpeg })
      if (options.resultFile)
        await writeFile(options.resultFile, `${JSON.stringify(result)}\n`)
      console.log(`✅ ${result.written.length} files processed, ${result.unchanged.length} unchanged`)
      if (options.verbose)
        result.written.forEach(file => console.log(`  ${file}`))
      if (result.stale.length)
        console.warn(`⚠️ No rule produces these earlier results any more: ${result.stale.join(', ')}`)
    }
    catch (error) {
      console.error('❌ Audio processing failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

audio
  .command('effects')
  .description('List the effects, or print one as YAML to adapt it')
  .argument('[name]', 'Effect to print')
  .option('-c, --config <path>', 'Audio effects configuration', AUDIO_EFFECTS_CONFIG_FILE)
  .option('--result-file <path>', 'Write all effects and the file rules as JSON')
  .action(async (name, options) => {
    try {
      const config = await loadGameAudioEffects(options.config)
      const custom = config?.effects ?? {}
      if (options.resultFile) {
        const effects = Object.entries({ ...AUDIO_EFFECT_PRESETS, ...custom })
          .map(([id, effect]) => ({ name: id, builtIn: !Object.hasOwn(custom, id), steps: effect.steps.map(step => step.type) }))
        await writeFile(options.resultFile, `${JSON.stringify({ effects, config: config && { source: config.source, output: config.output, format: config.format, files: config.files } })}\n`)
        return
      }
      if (name) {
        console.log(stringifyYaml({ effects: { [name]: resolveAudioEffect(name, custom) } }).trimEnd())
        return
      }
      for (const [id, effect] of Object.entries({ ...AUDIO_EFFECT_PRESETS, ...custom }))
        console.log(`${id.padEnd(14)} ${effect.steps.map(step => step.type).join(' → ')}`)
    }
    catch (error) {
      console.error('❌ Cannot read audio effects:', getErrorMessage(error))
      process.exit(1)
    }
  })

/** The built-in effects work without a configuration; a new, still empty file counts as none. */
async function loadGameAudioEffects(config: string) {
  return existsSync(config) && (await readFile(config, 'utf8')).trim() ? await loadAudioEffectsConfig(config) : undefined
}

// ==== WORKSPACE COMMANDS ====

// Workspace init command
program
  .command('workspace:init')
  .description('Initialize a new workspace configuration')
  .option('-f, --force', 'Overwrite existing configuration')
  .option('-n, --name <name>', 'Workspace name')
  .action(async (options) => {
    try {
      const configPath = resolve('quack.workspace.ts')

      if (existsSync(configPath) && !options.force) {
        console.log('❌ Workspace configuration already exists. Use --force to overwrite.')
        process.exit(1)
      }

      const workspaceName = options.name || 'MyGameAssets'
      const sampleConfig = WorkspaceManager.createSampleConfig()
      sampleConfig.name = workspaceName

      const configContent = `import { defineConfig } from '@quajs/quack'

export default defineConfig({
  workspace: ${JSON.stringify(sampleConfig, null, 2).replace(/"([^"]+)":/g, '$1:')}
})
`

      await writeFile(configPath, configContent, 'utf8')
      console.log(`✅ Workspace configuration created: ${configPath}`)
      console.log(`📁 Workspace name: ${workspaceName}`)
      console.log(`📦 Bundles defined: ${sampleConfig.bundles.length}`)
    }
    catch (error) {
      console.error('❌ Failed to create workspace configuration:', getErrorMessage(error))
      process.exit(1)
    }
  })

// Workspace bundle command
program
  .command('workspace:bundle')
  .description('Build one or more bundles in workspace')
  .option('-b, --bundle <name>', 'Build specific bundle')
  .option('-a, --all', 'Build all bundles')
  .option('-c, --config <path>', 'Workspace configuration file path')
  .option('--project-config <path>', 'Qua project configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const workspaceManager = new WorkspaceManager()
      const workspaceConfig = await workspaceManager.loadConfig(options.config, {
        projectConfig: options.projectConfig,
      })

      if (!options.bundle && !options.all) {
        console.error('❌ Specify --bundle <name> or --all to build bundles')
        process.exit(1)
      }

      let bundlesToBuild = workspaceConfig.bundles
      if (options.bundle) {
        const bundle = workspaceManager.getBundleDefinition(options.bundle)
        if (!bundle) {
          console.error(`❌ Bundle "${options.bundle}" not found`)
          process.exit(1)
        }
        bundlesToBuild = [bundle]
      }

      // Build bundles in dependency order
      const buildOrder = workspaceManager.getBundlesBuildOrder()
      const selectedBundles = buildOrder.filter(b => bundlesToBuild.includes(b))

      console.log(`🚀 Building ${selectedBundles.length} bundles in workspace "${workspaceConfig.name}"`)

      const outputDir = resolve(workspaceConfig.output || 'dist')
      const versionManager = new VersionManager(outputDir, true)
      await versionManager.initializeWorkspaceIndex(workspaceConfig.name, workspaceConfig.version || '1.0.0')

      const bundler = new QuackBundler({
        source: workspaceManager.getWorkspaceRoot(),
        output: outputDir,
        workspace: workspaceConfig,
        projectConfig: options.projectConfig,
        verbose: options.verbose,
      })

      for (const bundle of selectedBundles) {
        console.log(`\n📦 Building bundle: ${bundle.displayName || bundle.name}`)

        const stats = await bundler.bundleWorkspaceBundle(bundle, workspaceConfig, {
          verbose: options.verbose,
        })

        console.log(`✅ Bundle "${bundle.name}" created successfully!`)
        console.log(`📊 ${stats.totalFiles} files, ${formatBytes(stats.totalSize)}, ${stats.processingTime}ms`)
      }
    }
    catch (error) {
      console.error('❌ Workspace bundle creation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Workspace patch command
program
  .command('workspace:patch')
  .description('Create patch for specific bundle in workspace')
  .requiredOption('-b, --bundle <name>', 'Bundle name to patch')
  .option('--from <version>', 'Source version number', Number.parseInt)
  .option('--to <version>', 'Target version number', Number.parseInt)
  .option('--from-build <build>', 'Source build number')
  .option('--to-build <build>', 'Target build number')
  .option('-o, --output <path>', 'Output patch file path')
  .option('-f, --format <format>', 'Patch format (zip|qpk)', 'zip')
  .option('-c, --config <path>', 'Workspace configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      if (!options.from || !options.to) {
        console.error('❌ Both --from and --to version numbers are required')
        process.exit(1)
      }

      const workspaceManager = new WorkspaceManager()
      const workspaceConfig = await workspaceManager.loadConfig(options.config)

      const bundle = workspaceManager.getBundleDefinition(options.bundle)
      if (!bundle) {
        console.error(`❌ Bundle "${options.bundle}" not found in workspace`)
        process.exit(1)
      }

      const patchGenerator = new PatchGenerator(resolve(workspaceConfig.output || 'dist'), true) // workspace mode
      const { fromBuildLog, toBuildLog } = await patchGenerator.getWorkspaceBundleBuildLogs(
        options.bundle,
        options.from,
        options.to,
      )

      if (!fromBuildLog) {
        console.error(`❌ Build log not found for bundle "${options.bundle}" version ${options.from}`)
        process.exit(1)
      }

      if (!toBuildLog) {
        console.error(`❌ Build log not found for bundle "${options.bundle}" version ${options.to}`)
        process.exit(1)
      }

      // Generate output path if not provided
      const outputPath = options.output || `${options.bundle}-patch-${options.from}-to-${options.to}.${options.format}`

      console.log(`🔧 Creating workspace patch for bundle "${options.bundle}" from version ${options.from} to ${options.to}`)
      console.log(`📦 Output: ${outputPath}`)

      await patchGenerator.generateWorkspaceBundlePatch({
        bundleName: options.bundle,
        fromVersion: options.from,
        toVersion: options.to,
        fromBuildLog,
        toBuildLog,
        output: resolve(outputPath),
        format: options.format as BundleFormat,
        workspaceIndex: null as any, // Will be loaded by the generator
      })

      console.log('✅ Workspace patch created successfully!')
    }
    catch (error) {
      console.error('❌ Workspace patch creation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Workspace status command
program
  .command('workspace:status')
  .description('Show workspace status and bundle information')
  .option('-c, --config <path>', 'Workspace configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const workspaceManager = new WorkspaceManager()
      const workspaceConfig = await workspaceManager.loadConfig(options.config)
      const versionManager = new VersionManager(resolve(workspaceConfig.output || 'dist'), true)
      const workspaceIndex = await versionManager.getWorkspaceIndex()

      console.log(`📁 Workspace: ${workspaceConfig.name} (v${workspaceConfig.version})`)
      console.log(`📍 Root: ${workspaceManager.getWorkspaceRoot()}`)
      console.log(`📦 Bundles: ${workspaceConfig.bundles.length}`)

      if (workspaceIndex) {
        console.log(`🏗️  Current Version: ${workspaceIndex.currentVersion}`)
        console.log(`🔧 Global Patches: ${workspaceIndex.globalPatches.length}`)
      }

      console.log(`\n📋 Bundle Overview:`)
      for (const bundle of workspaceConfig.bundles) {
        const bundleInfo = workspaceIndex?.bundles[bundle.name]
        const status = bundleInfo ? `v${bundleInfo.currentVersion}` : 'Not built'

        console.log(`  📦 ${bundle.displayName || bundle.name}`)
        console.log(`     Source: ${bundle.source}`)
        console.log(`     Priority: ${bundle.priority}, Trigger: ${bundle.loadTrigger}`)
        console.log(`     Status: ${status}`)

        if (options.verbose && bundleInfo) {
          console.log(`     Latest: ${bundleInfo.latestBundle?.filename || 'None'}`)
          console.log(`     Patches: ${bundleInfo.availablePatches.length}`)
        }
        console.log('')
      }
    }
    catch (error) {
      console.error('❌ Failed to show workspace status:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

// Workspace patches command
program
  .command('workspace:patches')
  .description('List all patches in workspace')
  .option('-b, --bundle <name>', 'Filter by bundle name')
  .option('-c, --config <path>', 'Workspace configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      let workspaceOutputDir: string | undefined
      try {
        const workspaceManager = new WorkspaceManager()
        const workspaceConfig = await workspaceManager.loadConfig(options.config)
        workspaceOutputDir = resolve(workspaceConfig.output || 'dist')
      }
      catch (error) {
        if (options.config) {
          throw error
        }
      }
      const patchGenerator = new PatchGenerator(workspaceOutputDir, true)
      const patches = await patchGenerator.listWorkspacePatches()

      let filteredBundlePatches = patches.bundlePatches
      if (options.bundle) {
        if (patches.bundlePatches[options.bundle]) {
          filteredBundlePatches = { [options.bundle]: patches.bundlePatches[options.bundle] }
        }
        else {
          filteredBundlePatches = {}
        }
      }

      console.log('🔧 Workspace Patches')
      console.log('')

      // Show bundle-specific patches
      for (const [bundleName, bundlePatches] of Object.entries(filteredBundlePatches)) {
        if (bundlePatches.length > 0) {
          console.log(`📦 Bundle: ${bundleName} (${bundlePatches.length} patches)`)
          for (const patch of bundlePatches) {
            console.log(`   ${patch.filename}`)
            console.log(`     v${patch.fromVersion} → v${patch.toVersion} (${patch.changeCount} changes)`)
            console.log(`     Created: ${new Date(patch.created).toLocaleString()}`)
            console.log(`     Size: ${formatBytes(patch.size)}`)
            console.log('')
          }
        }
      }

      // Show global patches
      if (patches.globalPatches.length > 0) {
        console.log(`🌍 Global Patches (${patches.globalPatches.length} patches)`)
        for (const patch of patches.globalPatches) {
          console.log(`   ${patch.filename}`)
          console.log(`     v${patch.fromVersion} → v${patch.toVersion} (${patch.changeCount} changes)`)
          console.log(`     Affects: ${patch.affectedBundles.join(', ')}`)
          console.log(`     Created: ${new Date(patch.created).toLocaleString()}`)
          console.log(`     Size: ${formatBytes(patch.size)}`)
          console.log('')
        }
      }

      if (Object.keys(filteredBundlePatches).length === 0 && patches.globalPatches.length === 0) {
        console.log('No patches found')
      }
    }
    catch (error) {
      console.error('❌ Failed to list workspace patches:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

const project = program
  .command('project')
  .description('QuaEngine project manifest helpers')

project
  .command('validate')
  .description('Validate qua.project.yaml, qua.project.yml, or qua.project.json')
  .option('-c, --config <path>', 'Qua project configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const { config } = await loadProjectConfigForCli({ config: options.config })
      console.log(`✅ Qua project config is valid: ${config.name} (${config.bundleId})`)
      if (options.verbose) {
        console.log(JSON.stringify(config, null, 2))
      }
    }
    catch (error) {
      console.error('❌ Qua project config validation failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

project
  .command('doctor')
  .description('Diagnose Qua project manifest targets, icons, and generated platform readiness')
  .option('-c, --config <path>', 'Qua project configuration file path')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const { config, projectRoot } = await loadProjectConfigForCli({
        config: options.config,
        validateAssets: false,
      })
      const result = await doctorQuaProjectConfig(config, { cwd: projectRoot })
      console.log(`Qua project doctor: ${config.name} (${config.bundleId})`)
      for (const issue of result.issues) {
        console.log(`${formatDoctorSeverity(issue.severity)} [${issue.target}] ${issue.message}`)
        if (options.verbose && issue.filePath) {
          console.log(`  file: ${issue.filePath}`)
        }
      }
      if (!result.ok) {
        console.error('❌ Qua project doctor found errors.')
        process.exit(1)
      }
      const warningCount = result.issues.filter(issue => issue.severity === 'warning').length
      console.log(warningCount > 0
        ? `⚠️ Qua project doctor completed with ${warningCount} warning(s).`
        : '✅ Qua project doctor passed.')
    }
    catch (error) {
      console.error('❌ Qua project doctor failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

project
  .command('sync')
  .description('Sync generated project files for target platforms')
  .option('-c, --config <path>', 'Qua project configuration file path')
  .option('-t, --target <target>', 'Target platform to sync (web|cocos|all)', 'all')
  .option('--platform <platform>', 'Specific Cocos platform to sync')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      const { config, projectRoot } = await loadProjectConfigForCli({ config: options.config })
      if (options.target === 'web') {
        console.log('✅ Web project files are generated by the Vite plugin during build.')
        return
      }
      if (options.target !== 'all' && options.target !== 'cocos') {
        throw new Error(`Unsupported project sync target "${options.target}". Expected web, cocos, or all.`)
      }
      const result = await syncQuaProjectCocos(config, { cwd: projectRoot, platform: options.platform })
      console.log(`✅ Synced ${result.files.length} Cocos project file(s).`)
      for (const file of result.files) {
        console.log(`  ${file}`)
      }
    }
    catch (error) {
      console.error('❌ Qua project sync failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

project
  .command('build')
  .description('Build project targets from the Qua project manifest')
  .option('-c, --config <path>', 'Qua project configuration file path')
  .option('--workspace-config <path>', 'Quack workspace configuration file path')
  .option('-t, --target <target>', 'Target platform to build (web, native, cocos, godot, unity)', 'cocos')
  .option('--embedded', 'Export an embeddable module with the versioned host protocol')
  .option('--output <path>', 'Owned embedded module output directory')
  .option('--platform <platform>', 'Cocos platform or native distribution (macos, windows, linux, ios, ios-simulator, android)')
  .option('--result-file <path>', 'Write the production result as JSON')
  .option('--progress-fd <fd>', 'Stream structured production progress to inherited descriptor 3')
  .option('-b, --bundle <name>', 'Build specific workspace bundle')
  .option('-a, --all', 'Build all workspace bundles')
  .option('-v, --verbose', 'Verbose output')
  .action(async (options) => {
    try {
      if (options.embedded) {
        if (options.bundle || options.platform || options.progressFd)
          throw new Error('Embedded export builds the complete active target for the current host; use --all.')
        const { buildQuaProjectEmbeddedModule } = await import('../project/embedded')
        const { projectRoot } = await loadProjectConfigForCli({ config: options.config })
        const controller = new AbortController()
        const abort = () => controller.abort()
        process.once('SIGTERM', abort)
        process.once('SIGINT', abort)
        try {
          const result = await buildQuaProjectEmbeddedModule({ cwd: projectRoot, target: options.target, configPath: options.config, workspaceConfig: options.workspaceConfig, outputDir: options.output, signal: controller.signal, onLog: options.verbose ? text => process.stdout.write(text) : undefined })
          if (options.resultFile)
            await writeFile(resolve(options.resultFile), JSON.stringify(result))
          console.log(`Embedded module: ${result.artifact}`)
        }
        finally {
          process.removeListener('SIGTERM', abort)
          process.removeListener('SIGINT', abort)
        }
        return
      }
      if (options.output)
        throw new Error('--output is supported with --embedded.')
      if (options.target === 'web' || options.target === 'native') {
        if (options.progressFd !== undefined && options.progressFd !== '3')
          throw new Error('Production progress must use inherited descriptor 3.')
        if (options.platform && (options.target !== 'native' || !['macos', 'windows', 'linux', 'ios', 'ios-simulator', 'android'].includes(options.platform)))
          throw new Error('Native packaging supports macos, windows, linux, ios, ios-simulator and android.')
        const { projectRoot } = await loadProjectConfigForCli({ config: options.config })
        const controller = new AbortController()
        const abort = () => controller.abort()
        process.once('SIGTERM', abort)
        process.once('SIGINT', abort)
        try {
          const result = await buildQuaProjectProduction({ cwd: projectRoot, configPath: options.config, target: options.target, platform: options.platform, signal: controller.signal, onLog: text => process.stdout.write(text), onProgress: options.progressFd ? event => writeSync(3, `${JSON.stringify(event)}\n`) : undefined })
          if (options.resultFile) {
            const { writeFile } = await import('node:fs/promises')
            await writeFile(resolve(options.resultFile), JSON.stringify(result))
          }
          console.log(`Production artifact: ${result.artifact}`)
        }
        finally {
          process.removeListener('SIGTERM', abort)
          process.removeListener('SIGINT', abort)
        }
        return
      }
      if (options.target === 'godot' || options.target === 'unity') {
        if (options.bundle || options.platform || options.progressFd)
          throw new Error(`${options.target} generation builds the complete project for the current desktop host. Use --all.`)
        const { projectRoot } = await loadProjectConfigForCli({ config: options.config })
        const controller = new AbortController()
        const abort = () => controller.abort()
        process.once('SIGTERM', abort)
        process.once('SIGINT', abort)
        try {
          const build = options.target === 'unity' ? buildQuaProjectUnityWorkspace : buildQuaProjectGodotWorkspace
          const result = await build({ cwd: projectRoot, configPath: options.config, workspaceConfig: options.workspaceConfig, signal: controller.signal, onLog: options.verbose ? text => process.stdout.write(text) : undefined })
          console.log(`${options.target} workspace: ${result.artifact}`)
          if (options.resultFile)
            await writeFile(resolve(options.resultFile), JSON.stringify(result))
        }
        finally {
          process.removeListener('SIGTERM', abort)
          process.removeListener('SIGINT', abort)
        }
        return
      }
      if (options.target !== 'cocos') {
        throw new Error(`Unsupported project build target "${options.target}". Use Vite for Web builds.`)
      }
      if (options.bundle)
        throw new Error('A Cocos workspace requires the complete workspace bundle graph. Use --all.')
      if (options.platform)
        throw new Error('Cocos workspace generation emits every configured platform. Build the chosen platform with Creator configPath.')
      if (options.progressFd)
        throw new Error('Structured production progress is supported for Web/native packaging only.')
      const { projectRoot } = await loadProjectConfigForCli({ config: options.config })
      const result = await buildQuaProjectCocosWorkspace({ cwd: projectRoot, configPath: options.config, workspaceConfig: options.workspaceConfig })
      console.log(`Cocos workspace: ${result.artifact}`)
      if (options.resultFile)
        await writeFile(resolve(options.resultFile), JSON.stringify(result))
    }
    catch (error) {
      console.error('❌ Qua project build failed:', getErrorMessage(error))
      if (options.verbose) {
        console.error(getErrorStack(error))
      }
      process.exit(1)
    }
  })

const QUACK_CONFIG_CANDIDATES = [
  'quack.config.ts',
  'quack.config.mjs',
  'quack.config.js',
  'quack.config.json',
] as const

/**
 * Load configuration from file and command line options
 */
async function loadConfig(source: string, options: any, command?: Command): Promise<QuackConfig> {
  const explicitSource = Boolean(command && command.args.length > 0)
  let config: QuackConfig = {
    source: resolve(source),
  }

  // Load config file
  const defaultConfigCandidate = !options.config
    ? QUACK_CONFIG_CANDIDATES.find(candidate => existsSync(candidate))
    : undefined
  if (options.config || defaultConfigCandidate) {
    const configPath = resolve(options.config || defaultConfigCandidate!)

    try {
      let fileConfig: Partial<QuackConfig>
      if (configPath.endsWith('.json')) {
        fileConfig = JSON.parse(await readFile(configPath, 'utf8'))
      }
      else {
        const configModule = await importProjectModule(configPath)
        fileConfig = (configModule.default ?? configModule) as Partial<QuackConfig>
      }
      const configDir = dirname(configPath)
      const resolvedFileSource = fileConfig.source
        ? resolve(configDir, fileConfig.source)
        : undefined
      config = {
        ...config,
        ...fileConfig,
        source: explicitSource
          ? resolve(source)
          : (resolvedFileSource || config.source),
      }
    }
    catch {
      if (options.config) {
        throw new Error(`Failed to load config file: ${configPath}`)
      }
      // Ignore if default config cannot be loaded
    }
  }

  // Override with command line options
  if (options.output) {
    config.output = resolve(options.output)
  }

  if (options.format && options.format !== 'auto') {
    config.format = options.format
  }

  if (options.compress === false) {
    config.compression = { ...config.compression, algorithm: 'none' }
  }

  const explicitCompressionLevel = command
    ? command.getOptionValueSource('compressionLevel') === 'cli'
    : options.compressionLevel !== undefined
  if (options.compressionLevel && (explicitCompressionLevel || config.compression?.level === undefined)) {
    config.compression = {
      ...config.compression,
      level: Number.parseInt(options.compressionLevel, 10),
    }
  }

  if (options.encrypt === false) {
    config.encryption = { ...config.encryption, enabled: false }
  }

  if (options.encryptionKey) {
    config.encryption = { ...config.encryption, key: options.encryptionKey }
  }

  if (options.signKey) {
    config.signing = {
      ...config.signing,
      key: resolve(options.signKey),
      keyId: options.signKeyId || config.signing?.keyId,
    }
  }
  else if (options.signKeyId) {
    config.signing = {
      ...config.signing,
      keyId: options.signKeyId,
    }
  }

  if (options.verbose) {
    config.verbose = true
  }

  if (options.plugin) {
    config.plugins = [
      ...(config.plugins || []),
      ...await loadCliPlugins(options.plugin),
    ]
  }

  return config
}

async function loadCliPlugins(specifiers: string[]): Promise<QuackPlugin[]> {
  assertQuackPluginSpecifiersTargetIsolation(specifiers, {
    fieldName: 'quack --plugin',
  })

  const plugins: QuackPlugin[] = []
  for (const specifier of specifiers) {
    plugins.push(...await loadCliPlugin(specifier))
  }
  return plugins
}

async function loadCliPlugin(specifier: string): Promise<QuackPlugin[]> {
  let pluginModule: Record<string, unknown>
  try {
    pluginModule = await import(resolvePluginSpecifier(specifier)) as Record<string, unknown>
  }
  catch (error) {
    throw new Error(`Failed to load Quack plugin "${specifier}": ${getErrorMessage(error)}`)
  }

  const exported = await resolvePluginExport(pluginModule)
  const candidates = Array.isArray(exported) ? exported : [exported]
  return candidates.map((candidate, index) => assertQuackPlugin(candidate, `${specifier}${candidates.length > 1 ? `[${index}]` : ''}`))
}

function resolvePluginSpecifier(specifier: string): string {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('..')) {
    return pathToFileURL(resolve(specifier)).href
  }
  return specifier
}

async function resolvePluginExport(pluginModule: Record<string, unknown>): Promise<unknown> {
  if (pluginModule.default !== undefined) {
    return typeof pluginModule.default === 'function'
      ? await (pluginModule.default as () => unknown | Promise<unknown>)()
      : pluginModule.default
  }
  if (pluginModule.quackPlugin !== undefined) {
    return pluginModule.quackPlugin
  }
  if (pluginModule.plugin !== undefined) {
    return pluginModule.plugin
  }
  if (typeof pluginModule.createQuackPlugin === 'function') {
    return await (pluginModule.createQuackPlugin as () => unknown | Promise<unknown>)()
  }
  if (typeof pluginModule.createPlugin === 'function') {
    return await (pluginModule.createPlugin as () => unknown | Promise<unknown>)()
  }
  return undefined
}

function assertQuackPlugin(value: unknown, source: string): QuackPlugin {
  if (!value || typeof value !== 'object') {
    throw new Error(`Quack plugin "${source}" did not export a plugin object.`)
  }
  const plugin = value as Partial<QuackPlugin>
  if (typeof plugin.name !== 'string' || plugin.name.length === 0) {
    throw new Error(`Quack plugin "${source}" is missing a non-empty name.`)
  }
  if (typeof plugin.version !== 'string' || plugin.version.length === 0) {
    throw new Error(`Quack plugin "${source}" is missing a non-empty version.`)
  }
  return plugin as QuackPlugin
}

function parseLocalePackTargets(values: string[]): Array<{ kind: 'bundle' | 'runtimePackage', id: string }> {
  return values.map((value) => {
    const [kind, ...idParts] = value.split(':')
    const id = idParts.join(':')
    if ((kind !== 'bundle' && kind !== 'runtimePackage') || !id) {
      throw new Error(`Invalid locale pack target "${value}". Expected runtimePackage:id or bundle:id.`)
    }
    return { kind, id }
  })
}

async function loadProjectConfigForCli(options: {
  config?: string
  validateAssets?: boolean
}) {
  const configPath = await findQuaProjectConfigFile({ configPath: options.config })
  if (!configPath) {
    throw new Error('No Qua project config file found. Expected qua.project.yaml, qua.project.yml, or qua.project.json.')
  }
  const projectRoot = dirname(configPath)
  const config = await loadQuaProjectConfig({
    configPath,
    cwd: projectRoot,
    validateAssets: options.validateAssets,
  })
  return { config, configPath, projectRoot }
}

/**
 * Format bytes to human readable string
 */
function formatBytes(bytes: number): string {
  if (bytes === 0)
    return '0 B'

  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))

  return `${Number.parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`
}

function formatDoctorSeverity(severity: 'info' | 'warning' | 'error'): string {
  switch (severity) {
    case 'error':
      return '❌'
    case 'warning':
      return '⚠️'
    default:
      return 'ℹ️'
  }
}

// Error handling
process.on('unhandledRejection', (error) => {
  console.error('❌ Unhandled error:', error)
  process.exit(1)
})

// Parse command line arguments
program.parse()
