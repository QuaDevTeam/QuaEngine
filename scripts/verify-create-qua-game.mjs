#!/usr/bin/env node
/* eslint-disable no-console */

import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cliPkgDir = path.join(repoRoot, 'packages/build/create-qua-game')
const cliBinPath = path.join(cliPkgDir, 'bin/create-qua-game.cjs')

const args = new Set(process.argv.slice(2))
const skipBuild = args.has('--skip-build')
const runBrowserCheck = args.has('--browser')

function run(command, commandArgs, options = {}) {
  const cwd = options.cwd ?? repoRoot
  console.log(`$ ${[command, ...commandArgs].join(' ')}`)
  const result = spawnSync(command, commandArgs, {
    cwd,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
  })
  if (result.error)
    throw result.error
  if (result.status !== 0) {
    if (options.capture) {
      if (result.stdout)
        process.stdout.write(result.stdout)
      if (result.stderr)
        process.stderr.write(result.stderr)
    }
    throw new Error(`Command failed (${result.status}): ${command} ${commandArgs.join(' ')}`)
  }
  return result.stdout ?? ''
}

function parseJson(stdout) {
  const trimmed = stdout.trim()
  const start = Math.min(...['{', '['].map(ch => trimmed.indexOf(ch)).filter(i => i >= 0))
  if (!Number.isFinite(start))
    throw new Error(`Expected JSON output, got:\n${trimmed}`)
  return JSON.parse(trimmed.slice(start))
}

async function discoverTemplateTransitivePackages() {
  const listOut = run('pnpm', ['list', '-r', '--depth', '-1', '--json'], { capture: true })
  const allPackages = parseJson(listOut)
  const byName = new Map(allPackages.filter(p => p.name).map(p => [p.name, p]))

  const roots = new Set()
  for (const template of ['visual-novel-vue', 'plugin']) {
    const manifestPath = path.join(cliPkgDir, 'templates', template, 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies })) {
      if (dep.startsWith('@quajs/'))
        roots.add(dep)
    }
  }

  const visited = new Set()
  const queue = [...roots]
  while (queue.length > 0) {
    const name = queue.shift()
    if (visited.has(name))
      continue
    const pkgInfo = byName.get(name)
    if (!pkgInfo)
      throw new Error(`Missing workspace package required by create-qua-game template: ${name}`)
    visited.add(name)

    const pkgJson = JSON.parse(await readFile(path.join(pkgInfo.path, 'package.json'), 'utf8'))
    for (const block of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [dep, spec] of Object.entries(pkgJson[block] ?? {})) {
        if (!dep.startsWith('@quajs/') || !String(spec).startsWith('workspace:'))
          continue
        if (block === 'peerDependencies' && pkgJson.peerDependenciesMeta?.[dep]?.optional) {
          // Skip other target cores not needed by Web/Vue starter.
          if (/^@quajs\/.*(?:native|cocos|godot|unity)/.test(dep))
            continue
        }
        queue.push(dep)
      }
    }
  }

  return [...visited].sort().map(name => ({
    name,
    dir: byName.get(name).path,
  }))
}

async function packLocalTarballs(packages, tarballDir) {
  const tarballs = new Map()
  for (const pkg of packages) {
    const out = run('pnpm', ['-C', pkg.dir, 'pack', '--json', '--pack-destination', tarballDir], { capture: true })
    const packed = parseJson(out)
    tarballs.set(packed.name, packed.filename)
  }
  return tarballs
}

async function wireLocalTarballs(projectDir, tarballs) {
  const pkgPath = path.join(projectDir, 'package.json')
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'))
  pkg.overrides = {}
  pkg.devDependencies ??= {}
  for (const [name, filename] of tarballs.entries()) {
    const fileRef = `file:${filename}`
    pkg.overrides[name] = `$${name}`
    if (pkg.dependencies?.[name]) {
      pkg.dependencies[name] = fileRef
    }
    else {
      pkg.devDependencies[name] = fileRef
    }
  }
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)
}

async function expectFileExists(filePath) {
  const info = await stat(filePath)
  if (!info.isFile())
    throw new Error(`Expected file at ${filePath}`)
}

async function verifyProductionPreviewInBrowser(projectDir) {
  const { chromium } = await import('playwright')
  const port = 43210 + Math.floor(Math.random() * 1000)
  const url = `http://127.0.0.1:${port}/`
  // Killing npx can leave its Vite child listening and holding the CI pipes open.
  const viteDir = path.join(projectDir, 'node_modules', 'vite')
  const { bin } = JSON.parse(await readFile(path.join(viteDir, 'package.json'), 'utf8'))
  const server = spawn(process.execPath, [path.resolve(viteDir, bin.vite), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: projectDir,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  await once(server, 'spawn')

  try {
    let ready = false
    for (let attempt = 0; attempt < 60; attempt++) {
      if (server.exitCode !== null || server.signalCode !== null)
        throw new Error(`Vite preview exited before it was ready (${server.exitCode ?? server.signalCode})`)
      try {
        const res = await fetch(url)
        if (res.ok) {
          ready = true
          break
        }
      }
      catch {}
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    if (!ready)
      throw new Error(`Vite preview failed to start at ${url}`)

    const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const browser = await chromium.launch({
      ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
      headless: true,
    })
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
      const errors = []
      page.on('pageerror', err => errors.push(`pageerror: ${err.message}`))
      page.on('console', (msg) => {
        if (msg.type() === 'error')
          errors.push(`console.error: ${msg.text()}`)
      })

      await page.goto(url, { waitUntil: 'networkidle' })
      await page.getByText('Welcome to Smoke Vn, Player.').waitFor({ timeout: 15000 })
      await page.locator('.qua-stage').waitFor({ state: 'visible', timeout: 10000 })

      // Advance dialogue to verify pipeline click -> next line works end to end.
      await page.locator('.qua-dialogue-box').click()
      await page.getByText('This scene is a real QuaScript module.').waitFor({ timeout: 10000 })

      // Open Settings via toolbar button to verify UI intent roundtrip.
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.locator('.qua-settings-panel').waitFor({ state: 'visible', timeout: 10000 })

      if (errors.length > 0)
        throw new Error(`Browser smoke detected runtime errors:\n${errors.join('\n')}`)

      console.log('PASS browser production preview smoke (QPK load, dialogue advance, settings overlay, 0 errors)')
    }
    finally {
      await browser.close()
    }
  }
  finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close')
      server.kill('SIGTERM')
      const forceStop = setTimeout(() => server.kill('SIGKILL'), 5000)
      try {
        await closed
      }
      finally {
        clearTimeout(forceStop)
      }
    }
  }
}

async function main() {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'qua-verify-create-'))
  const tarballDir = path.join(tempRoot, 'tarballs')
  const workDir = path.join(tempRoot, 'projects')

  try {
    const packages = await discoverTemplateTransitivePackages()
    console.log(`Resolved ${packages.length} transitive @quajs/* packages for create-qua-game templates.`)

    if (!skipBuild) {
      const filters = ['--filter=create-qua-game', ...packages.map(p => `--filter=${p.name}`)]
      run('pnpm', ['exec', 'turbo', 'run', 'build', ...filters])
    }

    // 1. Verify create-qua-game tarball contents
    const packCheck = parseJson(run('npm', ['pack', '--dry-run', '--json'], { cwd: cliPkgDir, capture: true }))
    const packedFiles = new Set((packCheck[0]?.files ?? []).map(f => f.path))
    for (const required of [
      'bin/create-qua-game.cjs',
      'dist/cli.js',
      'dist/index.js',
      'dist/index.d.ts',
      'templates/visual-novel-vue/package.json',
      'templates/visual-novel-vue/_pnpm-workspace.yaml',
      'templates/plugin/package.json',
      'templates/plugin/_pnpm-workspace.yaml',
    ]) {
      if (!packedFiles.has(required))
        throw new Error(`create-qua-game npm pack is missing required file: ${required}`)
    }
    console.log(`PASS create-qua-game pack dry-run (${packedFiles.size} files)`)

    // 2. Pack local workspace tarballs
    const tarballs = await packLocalTarballs(packages, tarballDir)

    // 3. Scaffold both templates using the built CLI binary
    const vnDir = path.join(workDir, 'smoke-vn')
    const pluginDir = path.join(workDir, 'smoke-plugin')
    run(process.execPath, [cliBinPath, vnDir, '--yes', '--no-install', '--package-manager=npm'])
    run(process.execPath, [cliBinPath, pluginDir, '--template=plugin', '--yes', '--no-install', '--package-manager=npm'])

    // 4. Verify visual-novel-vue end-to-end
    console.log('\n=== Verifying visual-novel-vue boilerplate ===')
    await wireLocalTarballs(vnDir, tarballs)
    run('npm', ['install', '--no-audit', '--no-fund'], { cwd: vnDir })
    run('npm', ['run', 'typecheck'], { cwd: vnDir })
    run('npm', ['run', 'project:validate'], { cwd: vnDir })
    run('npm', ['run', 'project:doctor'], { cwd: vnDir })
    run('npm', ['run', 'assets:build'], { cwd: vnDir })
    run('npm', ['run', 'build'], { cwd: vnDir })

    await expectFileExists(path.join(vnDir, 'dist/index.html'))
    await expectFileExists(path.join(vnDir, 'dist/asset-manifest.json'))
    await expectFileExists(path.join(vnDir, 'dist/qua-security/csp.txt'))
    const assetManifest = JSON.parse(await readFile(path.join(vnDir, 'dist/asset-manifest.json'), 'utf8'))
    if (!assetManifest.bundleFile)
      throw new Error('dist/asset-manifest.json is missing bundleFile')
    await expectFileExists(path.join(vnDir, 'dist', assetManifest.bundleFile))
    console.log(`PASS visual-novel-vue build & outputs (${assetManifest.bundleFile})`)

    if (runBrowserCheck)
      await verifyProductionPreviewInBrowser(vnDir)

    // 5. Verify plugin boilerplate end-to-end
    console.log('\n=== Verifying plugin boilerplate ===')
    await wireLocalTarballs(pluginDir, tarballs)
    run('npm', ['install', '--no-audit', '--no-fund'], { cwd: pluginDir })
    run('npm', ['run', 'typecheck'], { cwd: pluginDir })
    run('npm', ['run', 'build'], { cwd: pluginDir })
    for (const output of ['dist/index.js', 'dist/index.d.ts', 'dist/editor.js', 'dist/editor.d.ts', 'dist/editor.css']) {
      await expectFileExists(path.join(pluginDir, output))
    }
    console.log('PASS plugin build & outputs')

    console.log('\nAll create-qua-game CLI and boilerplate verifications passed!')
  }
  finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
