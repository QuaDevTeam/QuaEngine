#!/usr/bin/env node

/* eslint-disable no-console */

import type { PackageManager } from './package-manager'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { detectPackageManager, isPackageManager } from './package-manager'
import { inferProjectName, scaffoldProject } from './scaffold'
import { DEFAULT_TEMPLATE_NAME, getTemplate, listTemplates } from './templates'

interface ParsedArgs {
  projectTarget?: string
  template?: string
  install?: boolean
  packageManager?: PackageManager
  force?: boolean
  yes?: boolean
  dryRun?: boolean
  help?: boolean
  version?: boolean
  listTemplates?: boolean
}

function readPackageVersion(): string {
  const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json')
  const { version } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version: string }
  return version
}

interface ResolvedOptions {
  projectName: string
  targetDirectory: string
  template: string
  install: boolean
  packageManager: PackageManager
  force: boolean
  dryRun: boolean
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    showHelp()
    return
  }
  if (options.version) {
    console.log(readPackageVersion())
    return
  }
  if (options.listTemplates) {
    for (const template of listTemplates()) {
      console.log(`${template.name}\t${template.description}`)
    }
    return
  }
  if (options.template) {
    getTemplate(options.template)
  }

  const resolved = await resolveInteractiveOptions(options)
  await scaffoldProject({
    projectName: resolved.projectName,
    targetDirectory: resolved.targetDirectory,
    template: resolved.template,
    install: resolved.install,
    packageManager: resolved.packageManager,
    force: resolved.force,
    dryRun: resolved.dryRun,
  })
}

function parseArgs(args: readonly string[]): ParsedArgs {
  const options: ParsedArgs = {}
  for (let index = 0; index < args.length; index++) {
    const token = args[index]
    const inlineSeparator = token.startsWith('--') ? token.indexOf('=') : -1
    const arg = inlineSeparator === -1 ? token : token.slice(0, inlineSeparator)
    const inlineValue = inlineSeparator === -1 ? undefined : token.slice(inlineSeparator + 1)

    switch (arg) {
      case '-h':
      case '--help':
        options.help = true
        break
      case '-v':
      case '--version':
        options.version = true
        break
      case '--list-templates':
        options.listTemplates = true
        break
      case '-t':
      case '--template':
        options.template = inlineValue !== undefined
          ? ensureOptionValue(inlineValue, arg)
          : readOptionValue(args, ++index, arg)
        break
      case '--install':
        options.install = true
        break
      case '--no-install':
        options.install = false
        break
      case '--package-manager': {
        const packageManager = inlineValue !== undefined
          ? ensureOptionValue(inlineValue, arg)
          : readOptionValue(args, ++index, arg)
        if (!isPackageManager(packageManager)) {
          throw new Error(`Unsupported package manager "${packageManager}". Expected pnpm, npm, or yarn.`)
        }
        options.packageManager = packageManager
        break
      }
      case '--force':
        options.force = true
        break
      case '--yes':
      case '-y':
        options.yes = true
        break
      case '--dry-run':
        options.dryRun = true
        break
      default:
        if (token.startsWith('-')) {
          throw new Error(`Unknown option ${token}`)
        }
        if (!options.projectTarget) {
          options.projectTarget = token
        }
        else {
          throw new Error(`Unexpected argument ${token}`)
        }
    }
  }
  return options
}

async function resolveInteractiveOptions(options: ParsedArgs): Promise<ResolvedOptions> {
  const detectedPackageManager = options.packageManager || detectPackageManager()
  if (options.yes) {
    const targetDirectory = options.projectTarget || '.'
    const projectName = inferProjectName(options.projectTarget || process.cwd())
    return {
      projectName,
      targetDirectory,
      template: options.template || DEFAULT_TEMPLATE_NAME,
      install: options.dryRun ? false : options.install ?? true,
      packageManager: detectedPackageManager,
      force: options.force || false,
      dryRun: options.dryRun || false,
    }
  }

  if (!process.stdin.isTTY) {
    throw new Error('Interactive prompts require a TTY. Re-run with --yes (-y) in non-interactive environments.')
  }

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  try {
    const projectTarget = options.projectTarget || await askRequired(rl, 'Project name: ')
    const projectName = inferProjectName(projectTarget)
    const targetDirectory = options.projectTarget
      ? projectTarget
      : await askDefault(rl, 'Target directory', projectName)
    const templateNames = listTemplates().map(item => item.name).join(' | ')
    const template = options.template || await askTemplate(rl, `Template [${templateNames}]`, DEFAULT_TEMPLATE_NAME)
    const install = options.dryRun
      ? false
      : options.install ?? await askBoolean(rl, `Install dependencies with ${detectedPackageManager}?`, true)
    return {
      projectName,
      targetDirectory,
      template,
      install,
      packageManager: detectedPackageManager,
      force: options.force || false,
      dryRun: options.dryRun || false,
    }
  }
  finally {
    rl.close()
  }
}

async function askDefault(rl: ReturnType<typeof createInterface>, question: string, defaultValue: string): Promise<string> {
  const answer = (await rl.question(`${question} (${defaultValue}): `)).trim()
  return answer || defaultValue
}

async function askTemplate(rl: ReturnType<typeof createInterface>, question: string, defaultValue: string): Promise<string> {
  while (true) {
    const answer = (await rl.question(`${question} (${defaultValue}): `)).trim() || defaultValue
    try {
      return getTemplate(answer).name
    }
    catch (error) {
      console.log(error instanceof Error ? error.message : String(error))
    }
  }
}

async function askRequired(rl: ReturnType<typeof createInterface>, question: string): Promise<string> {
  while (true) {
    const answer = (await rl.question(question)).trim()
    if (answer) {
      return answer
    }
    console.log('Please enter a project name.')
  }
}

async function askBoolean(rl: ReturnType<typeof createInterface>, question: string, defaultValue: boolean): Promise<boolean> {
  const suffix = defaultValue ? 'Y/n' : 'y/N'
  const answer = (await rl.question(`${question} (${suffix}) `)).trim().toLowerCase()
  if (!answer) {
    return defaultValue
  }
  return answer === 'y' || answer === 'yes'
}

function readOptionValue(args: readonly string[], index: number, option: string): string {
  return ensureOptionValue(args[index], option)
}

function ensureOptionValue(value: string | undefined, option: string): string {
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing value for ${option}`)
  }
  return value
}

function showHelp(): void {
  const templates = listTemplates().map(template => `  ${template.name} - ${template.description}`).join('\n')
  console.log(`
create-qua-game v${readPackageVersion()}

Usage:
  create-qua-game [project-name] [options]

Options:
  -t, --template <name>          Template to use. Default: ${DEFAULT_TEMPLATE_NAME}
  --list-templates               List available starter templates
  --install                      Install dependencies after scaffolding
  --no-install                   Skip dependency installation
  --package-manager <pm>         pnpm, npm, or yarn. Default: detected user agent or pnpm
  --force                        Write into a non-empty directory
  --yes, -y                      Use defaults and skip prompts
  --dry-run                      Print files without writing them
  --help, -h                     Show help
  --version, -v                  Show version

Templates:
${templates}
`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
