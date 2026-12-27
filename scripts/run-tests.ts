#!/usr/bin/env node --experimental-strip-types
/* eslint-disable no-console */

import { spawn } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

interface TestRunnerOptions {
  coverage?: boolean
  watch?: boolean
  ui?: boolean
  package?: string
  verbose?: boolean
  reporter?: string
  threads?: boolean
  bail?: number
}

const TEST_CATEGORIES = {
  unit: 'Run unit tests only (package-specific tests)',
  integration: 'Run integration tests only (workspace-level tests)',
  all: 'Run all tests (default)',
}

async function hasPackageJson(dirPath: string): Promise<boolean> {
  try {
    return (await stat(join(dirPath, 'package.json'))).isFile()
  }
  catch {
    return false
  }
}

/**
 * Automatically discover packages with test directories across single-level
 * and two-level `packages/<category>/<pkg>` workspace layouts.
 */
async function discoverPackagesWithTests(): Promise<string[]> {
  try {
    const packagesDir = join(process.cwd(), 'packages')
    const topEntries = await readdir(packagesDir)
    const packagesWithTests: string[] = []

    for (const entryName of topEntries) {
      const entryPath = join(packagesDir, entryName)
      let isDir = false
      try {
        isDir = (await stat(entryPath)).isDirectory()
      }
      catch {
        continue
      }
      if (!isDir) {
        continue
      }

      if (await hasPackageJson(entryPath)) {
        if (await hasTestFiles(entryName)) {
          packagesWithTests.push(entryName)
        }
        continue
      }

      const subEntries = await readdir(entryPath).catch(() => [] as string[])
      for (const subName of subEntries) {
        const relName = `${entryName}/${subName}`
        const subPath = join(packagesDir, relName)
        try {
          if (!(await stat(subPath)).isDirectory()) {
            continue
          }
        }
        catch {
          continue
        }
        if ((await hasPackageJson(subPath)) && (await hasTestFiles(relName))) {
          packagesWithTests.push(relName)
        }
      }
    }

    return packagesWithTests.sort()
  }
  catch (error) {
    console.warn('⚠️  Failed to discover packages with tests:', error)
    return []
  }
}

async function runVitest(args: string[], cwd?: string): Promise<number> {
  return new Promise((resolve) => {
    const workingDir = cwd || process.cwd()
    console.log(`🔧 Running: pnpm exec vitest ${args.join(' ')}`)
    console.log(`📁 Working directory: ${workingDir}`)

    const vitestProcess = spawn('pnpm', ['exec', 'vitest', ...args], {
      cwd: workingDir,
      stdio: 'inherit',
      shell: true,
    })

    vitestProcess.on('close', (code) => {
      console.log(`📊 Process exited with code: ${code}`)
      resolve(code || 0)
    })

    vitestProcess.on('error', (error) => {
      console.error('Failed to start vitest:', error.message)
      resolve(1)
    })
  })
}

async function resolvePackageIdentifier(packageName: string, discovered?: string[]): Promise<string | null> {
  const directPath = join(process.cwd(), 'packages', packageName)
  if (await hasPackageJson(directPath)) {
    return packageName
  }
  const candidates = (discovered || await discoverPackagesWithTests())
    .filter(pkg => pkg === packageName || pkg.endsWith(`/${packageName}`))
  return candidates.length === 1 ? candidates[0] : null
}

async function hasTestFiles(packageName: string): Promise<boolean> {
  try {
    const testPath = join(process.cwd(), 'packages', packageName, 'test')
    await stat(testPath)
    return true
  }
  catch {
    return false
  }
}

function buildVitestArgs(options: TestRunnerOptions): string[] {
  const args: string[] = []

  if (options.coverage) {
    args.push('--coverage')
  }

  if (options.watch) {
    args.push('--watch')
  }

  if (options.ui) {
    args.push('--ui')
  }

  if (options.verbose) {
    args.push('--verbose')
  }

  if (options.reporter) {
    args.push('--reporter', options.reporter)
  }

  if (options.threads === false) {
    args.push('--no-threads')
  }

  if (options.bail && options.bail > 0) {
    args.push('--bail', options.bail.toString())
  }

  return args
}

async function runPackageTests(packageName: string, options: TestRunnerOptions): Promise<number> {
  const resolved = await resolvePackageIdentifier(packageName)
  const display = resolved || packageName
  console.log(`\n🧪 Running tests for package: ${display}`)
  console.log('─'.repeat(50))

  if (!resolved) {
    console.error(`❌ Package '${packageName}' does not exist or is ambiguous`)
    return 1
  }

  if (!(await hasTestFiles(resolved))) {
    console.log(`⚠️  No test files found for package '${resolved}'`)
    return 0
  }

  const packagePath = join(process.cwd(), 'packages', resolved)
  const args = buildVitestArgs(options)

  // Add 'run' command if not in watch mode to avoid hanging
  if (!options.watch && !options.ui) {
    args.unshift('run')
  }

  return await runVitest(args, packagePath)
}

async function runIntegrationTests(options: TestRunnerOptions): Promise<number> {
  console.log('\n🔗 Running integration tests')
  console.log('─'.repeat(50))

  const args = [
    ...buildVitestArgs(options),
    '--environment',
    'node',
    'test',
  ]

  // Add 'run' command if not in watch mode to avoid hanging
  if (!options.watch && !options.ui) {
    args.unshift('run')
  }

  return await runVitest(args)
}

async function runAllTests(options: TestRunnerOptions): Promise<number> {
  console.log('\n🚀 Running all tests')
  console.log('═'.repeat(50))

  let totalExitCode = 0
  const packagesWithTests = await discoverPackagesWithTests()

  // Run package-specific unit tests
  for (const pkg of packagesWithTests) {
    if (await hasTestFiles(pkg)) {
      const exitCode = await runPackageTests(pkg, options)
      if (exitCode !== 0) {
        totalExitCode = exitCode
        if (options.bail && options.bail > 0) {
          console.log(`\n💀 Test run stopped due to failure in ${pkg} package`)
          return totalExitCode
        }
      }
    }
  }

  // Run integration tests
  const integrationExitCode = await runIntegrationTests(options)
  if (integrationExitCode !== 0) {
    totalExitCode = integrationExitCode
  }

  return totalExitCode
}

async function printHelp() {
  const packagesWithTests = await discoverPackagesWithTests()

  console.log(`
QuaEngine Test Runner

USAGE:
  node --experimental-strip-types scripts/run-tests.ts [OPTIONS] [TEST_TYPE|PACKAGE_NAME]

TEST TYPES:
  unit                     ${TEST_CATEGORIES.unit}
  integration              ${TEST_CATEGORIES.integration}
  all                      ${TEST_CATEGORIES.all}

PACKAGE NAMES:
${packagesWithTests.map(pkg => `  ${pkg.padEnd(28)} Run tests for ${pkg} package only`).join('\n')}

OPTIONS:
  --package, -p <name>     Run tests for specific package only
  --coverage, -c           Generate coverage report
  --watch, -w              Run tests in watch mode
  --ui                     Open Vitest UI
  --verbose, -v            Enable verbose output
  --reporter <type>        Specify test reporter (default, verbose, json, etc.)
  --no-threads             Disable multi-threading
  --bail <number>          Stop after N test failures
  --help, -h               Show this help message

EXAMPLES:
  node --experimental-strip-types scripts/run-tests.ts                    # Run all tests
  node --experimental-strip-types scripts/run-tests.ts core/store         # Run store package tests
  node --experimental-strip-types scripts/run-tests.ts assets             # Run assets package tests
  node --experimental-strip-types scripts/run-tests.ts unit               # Run unit tests only
  node --experimental-strip-types scripts/run-tests.ts integration        # Run integration tests only
  node --experimental-strip-types scripts/run-tests.ts --package store    # Run tests for store package only
  node --experimental-strip-types scripts/run-tests.ts --coverage         # Run all tests with coverage
  node --experimental-strip-types scripts/run-tests.ts --watch            # Run tests in watch mode
  node --experimental-strip-types scripts/run-tests.ts --ui               # Open Vitest UI

PACKAGES WITH TESTS:
${packagesWithTests.map(pkg => `  - ${pkg}`).join('\n')}
`)
}

async function main() {
  try {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(2),
      options: {
        'package': { type: 'string', short: 'p' },
        'coverage': { type: 'boolean', short: 'c' },
        'watch': { type: 'boolean', short: 'w' },
        'ui': { type: 'boolean' },
        'verbose': { type: 'boolean', short: 'v' },
        'reporter': { type: 'string' },
        'no-threads': { type: 'boolean' },
        'bail': { type: 'string' },
        'help': { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    })

    if (values.help) {
      await printHelp()
      return
    }

    const options: TestRunnerOptions = {
      coverage: values.coverage,
      watch: values.watch,
      ui: values.ui,
      package: values.package,
      verbose: values.verbose,
      reporter: values.reporter,
      threads: !values['no-threads'],
      bail: values.bail ? Number.parseInt(values.bail, 10) : undefined,
    }

    const firstPositional = positionals[0]
    let exitCode = 0

    const packagesWithTests = await discoverPackagesWithTests()
    const matchedPositional = firstPositional
      ? await resolvePackageIdentifier(firstPositional, packagesWithTests)
      : null

    if (matchedPositional) {
      exitCode = await runPackageTests(matchedPositional, options)
    }
    else if (options.package) {
      exitCode = await runPackageTests(options.package, options)
    }
    else {
      const testType = firstPositional || 'all'

      switch (testType) {
        case 'unit':
          console.log('🔬 Running unit tests for all packages')
          for (const pkg of packagesWithTests) {
            if (await hasTestFiles(pkg)) {
              const pkgExitCode = await runPackageTests(pkg, options)
              if (pkgExitCode !== 0) {
                exitCode = pkgExitCode
                if (options.bail && options.bail > 0) {
                  break
                }
              }
            }
          }
          break

        case 'integration':
          exitCode = await runIntegrationTests(options)
          break

        case 'all':
          exitCode = await runAllTests(options)
          break

        default:
          console.error(`❌ Unknown test type or package: ${testType}`)
          console.error('Valid types: unit, integration, all')
          console.error(`Valid packages: ${packagesWithTests.join(', ')}`)
          exitCode = 1
      }
    }

    if (exitCode === 0) {
      console.log('\n✅ All tests passed!')
    }
    else {
      console.log('\n❌ Some tests failed!')
    }

    process.exit(exitCode)
  }
  catch (error) {
    console.error('❌ Test runner failed:', error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

const isMainModule = process.argv[1] && process.argv[1].endsWith('run-tests.ts')

if (isMainModule) {
  main().catch((error) => {
    console.error('❌ Unhandled error in main:', error)
    process.exit(1)
  })
}
