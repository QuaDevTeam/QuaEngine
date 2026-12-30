import { execFile } from 'node:child_process'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import {
  detectPackageManager,
  getInstallCommand,
  getRunScriptCommand,
  getTemplate,
  inferProjectName,
  normalizeProjectName,
  scaffoldProject,
} from '../src'

const execFileAsync = promisify(execFile)
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cliBinPath = join(packageRoot, 'bin', 'create-qua-game.cjs')

describe('create-qua-game scaffold', () => {
  it('creates a visual-novel-vue project', async () => {
    const cwd = await createTempDir()
    const logs = createLogger()

    const result = await scaffoldProject({
      projectName: 'My Game',
      targetDirectory: 'my-game',
      cwd,
      install: false,
      stdout: logs,
    })

    const projectRoot = join(cwd, 'my-game')
    expect(result.projectName).toBe('my-game')
    expect(result.targetDirectory).toBe(projectRoot)
    await expectFile(projectRoot, 'package.json')
    await expectFile(projectRoot, 'vite.config.ts')
    await expectFile(projectRoot, 'qua.project.yaml')
    await expectFile(projectRoot, 'src/main.ts')
    await expectFile(projectRoot, 'src/env.d.ts')
    await expectFile(projectRoot, 'src/game/bootstrap.ts')
    await expectFile(projectRoot, 'src/game/scenes/opening.qs')
    await expectFile(projectRoot, 'assets/app/icon.png')
    await expectFile(projectRoot, 'assets/app/favicon.png')
    await expectFile(projectRoot, 'assets/images/backgrounds/classroom.svg')
    await expectFile(projectRoot, 'assets/characters/alice/base.svg')
    await expectFile(projectRoot, 'assets/audio/.gitkeep')
    await expectFile(projectRoot, 'assets/fonts/.gitkeep')
    await expectFile(projectRoot, 'public/.gitkeep')
    await expectFile(projectRoot, 'quack.workspace.ts')
    await expectFile(projectRoot, '.gitignore')

    const packageJson = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
      name: string
      repository?: unknown
      scripts: Record<string, string>
    }
    expect(packageJson.name).toBe('my-game')
    expect(packageJson.repository).toBeUndefined()
    expect(packageJson.dependencies['@quajs/plugin-achievement']).toBeDefined()
    expect(packageJson.dependencies['@quajs/plugin-gallery']).toBeDefined()
    expect(packageJson.scripts['project:validate']).toBe('quack project validate')
    expect(packageJson.scripts['project:doctor']).toBe('quack project doctor')
    expect(packageJson.scripts['build:web']).toBe('vite build')
    expect(packageJson.devDependencies['sass-embedded']).toBe('^1.70.0')
    expect(await readFile(join(projectRoot, 'qua.project.yaml'), 'utf8')).toContain('bundleId: com.example.my.game')
    expect(await readFile(join(projectRoot, 'src/env.d.ts'), 'utf8')).toContain('declare module \'virtual:qua-project\'')
    expect(await readFile(join(projectRoot, 'src/main.ts'), 'utf8')).toContain('evaluateWebPlatformSupport(quaWebRuntime)')
    const bootstrapSource = await readFile(join(projectRoot, 'src/game/bootstrap.ts'), 'utf8')
    expect(bootstrapSource).toContain('project: {')
    expect(bootstrapSource).toContain('createWebAssets')
    expect(bootstrapSource).toContain('asset-manifest.json')
    expect(await readFile(join(projectRoot, 'vite.config.ts'), 'utf8')).toContain('projectConfig')
    expect(await readFile(join(projectRoot, 'README.md'), 'utf8')).toContain('# My Game')
    expect(logs.lines.join('\n')).toContain('pnpm dev')
    expect(logs.lines.join('\n')).toContain('pnpm run assets:build')
  })

  it('creates a scoped plugin with bundled Lit devtools and scoped Sass', async () => {
    const cwd = await createTempDir()
    const result = await scaffoldProject({ projectName: '@studio/story-tools', targetDirectory: 'plugin', template: 'plugin', cwd, install: false, stdout: createLogger() })
    const root = result.targetDirectory
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    expect(manifest.dependencies.lit).toBeDefined()
    expect(manifest.devDependencies['sass-embedded']).toBeDefined()
    expect(manifest.quajs.extension.devtools.styles).toEqual(['./dist/editor.css'])
    const component = await readFile(join(root, 'src/editor.ts'), 'utf8')
    const style = await readFile(join(root, 'src/editor.scss'), 'utf8')
    expect(component).not.toContain('__PROJECT_')
    expect(style).not.toContain('__PROJECT_')
    expect(component).toContain(`const tag = 'qua-${manifest.quajs.extension.id}-panel'`)
    expect(style).toContain(`[data-qua-plugin="${manifest.quajs.extension.id}"]`)
    expect(await readFile(join(root, 'vite.config.ts'), 'utf8')).toContain('entry: { index: \'src/index.ts\', editor: \'src/editor.ts\' }')
  })

  it.each(['plugin', 'visual-novel-vue'])('sets version-specific pnpm approvals before installing %s', async (template) => {
    const cwd = await createTempDir()
    const config = join(cwd, template, 'pnpm-workspace.yaml')
    const expected = [
      'allowBuilds:',
      '  \'@parcel/watcher@2.6.0\': true',
      ...(template === 'plugin' ? [] : ['  \'lzma-native@8.0.6\': true']),
      '',
    ].join('\n')
    const runCommand = vi.fn(async () => {
      expect(await readFile(config, 'utf8')).toBe(expected)
    })
    const result = await scaffoldProject({
      projectName: template,
      template,
      cwd,
      packageManager: 'pnpm',
      install: true,
      stdout: createLogger(),
      runCommand,
    })
    expect(result.installed).toBe(true)
    expect(result.files).toContain(config)
    expect(runCommand).toHaveBeenCalledWith('pnpm', ['install'], { cwd: result.targetDirectory })
  })

  it.each(['npm', 'yarn'] as const)('omits pnpm approvals for %s', async (packageManager) => {
    const cwd = await createTempDir()
    const result = await scaffoldProject({ projectName: 'game', cwd, packageManager, stdout: createLogger() })
    expect(result.files.some(file => file.endsWith('pnpm-workspace.yaml'))).toBe(false)
  })

  it('normalizes and rejects project names', () => {
    expect(normalizeProjectName('My VN Game!')).toBe('my-vn-game')
    expect(inferProjectName('/tmp/Qua Starter')).toBe('qua-starter')
    expect(inferProjectName('@studio/Star Story')).toBe('@studio/star-story')
    expect(() => normalizeProjectName('!!!')).toThrow('Project name must contain')
  })

  it('refuses a non-empty target directory without force', async () => {
    const cwd = await createTempDir()
    await writeFile(join(cwd, 'keep.txt'), 'keep me', 'utf8')

    await expect(scaffoldProject({
      projectName: 'blocked-game',
      targetDirectory: '.',
      cwd,
      install: false,
      stdout: createLogger(),
    })).rejects.toThrow('Target directory is not empty')
  })

  it('force writes template files while preserving unknown files', async () => {
    const cwd = await createTempDir()
    await writeFile(join(cwd, 'keep.txt'), 'keep me', 'utf8')
    const policy = 'allowBuilds:\n  \'@parcel/watcher\': false\n'
    await writeFile(join(cwd, 'pnpm-workspace.yaml'), policy)
    await writeFile(join(cwd, 'package.json'), '{"name":"old"}', 'utf8')

    await scaffoldProject({
      projectName: 'Forced Game',
      packageManager: 'pnpm',
      targetDirectory: '.',
      cwd,
      force: true,
      install: false,
      stdout: createLogger(),
    })

    expect(await readFile(join(cwd, 'keep.txt'), 'utf8')).toBe('keep me')
    expect(await readFile(join(cwd, 'pnpm-workspace.yaml'), 'utf8')).toBe(policy)
    const packageJson = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as { name: string }
    expect(packageJson.name).toBe('forced-game')
  })

  it('dry-run prints files without writing project files', async () => {
    const cwd = await createTempDir()
    const logs = createLogger()

    const result = await scaffoldProject({
      projectName: 'dry-game',
      targetDirectory: 'dry-game',
      cwd,
      dryRun: true,
      install: true,
      stdout: logs,
    })

    await expect(stat(join(cwd, 'dry-game'))).rejects.toThrow()
    expect(result.dryRun).toBe(true)
    expect(result.installed).toBe(false)
    expect(logs.lines.join('\n')).toContain('create package.json')
  })

  it('detects package managers and formats commands', () => {
    expect(detectPackageManager('pnpm/11.0.9 npm/? node/v25')).toBe('pnpm')
    expect(detectPackageManager('npm/11.0.0 node/v25')).toBe('npm')
    expect(detectPackageManager('yarn/1.22.22 npm/? node/v25')).toBe('yarn')
    expect(detectPackageManager('bun/1.3.0')).toBe('pnpm')
    expect(detectPackageManager(undefined)).toBe('pnpm')
    expect(getInstallCommand('pnpm')).toEqual(['pnpm', 'install'])
    expect(getInstallCommand('yarn')).toEqual(['yarn'])
    expect(getRunScriptCommand('npm', 'dev')).toEqual(['npm', 'run', 'dev'])
    expect(getRunScriptCommand('pnpm', 'dev')).toEqual(['pnpm', 'dev'])
  })

  it('skips install command when install is false', async () => {
    const runCommand = vi.fn(async () => {})

    await scaffoldProject({
      projectName: 'no-install-game',
      cwd: await createTempDir(),
      install: false,
      stdout: createLogger(),
      runCommand,
    })

    expect(runCommand).not.toHaveBeenCalled()
  })

  it('rejects unknown templates', async () => {
    await expect(scaffoldProject({
      projectName: 'bad-template',
      cwd: await createTempDir(),
      template: 'react',
      install: false,
      stdout: createLogger(),
    })).rejects.toThrow('Unknown template "react"')

    expect(() => getTemplate('react')).toThrow('Available templates: visual-novel-vue')
  })

  it('supports CLI version, help, template listing, inline flags, and validation', async () => {
    const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')) as { version: string }

    const versionResult = await execFileAsync(process.execPath, [cliBinPath, '--version'])
    expect(versionResult.stdout.trim()).toBe(manifest.version)

    const helpResult = await execFileAsync(process.execPath, [cliBinPath, '--help'])
    expect(helpResult.stdout).toContain(`create-qua-game v${manifest.version}`)

    const listResult = await execFileAsync(process.execPath, [cliBinPath, '--list-templates'])
    expect(listResult.stdout).toContain('visual-novel-vue')
    expect(listResult.stdout).toContain('plugin')

    const cwd = await createTempDir()
    const dryRunResult = await execFileAsync(
      process.execPath,
      [cliBinPath, 'inline-plugin', '--template=plugin', '--package-manager=npm', '--yes', '--dry-run'],
      { cwd },
    )
    expect(dryRunResult.stdout).toContain('Dry run: would create Inline Plugin')
    expect(dryRunResult.stdout).toContain('create src/editor.ts')

    await expect(
      execFileAsync(process.execPath, [cliBinPath, 'bad', '--template=unknown', '--yes', '--dry-run'], { cwd }),
    ).rejects.toThrow()
  })
})

async function createTempDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'create-qua-game-'))
}

async function expectFile(root: string, relativePath: string): Promise<void> {
  await expect(stat(join(root, relativePath))).resolves.toMatchObject({ isFile: expect.any(Function) })
}

function createLogger() {
  return {
    lines: [] as string[],
    log(...args: unknown[]) {
      this.lines.push(args.map(String).join(' '))
    },
  }
}
