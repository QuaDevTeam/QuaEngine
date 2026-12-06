import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const demo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(demo, '..')
const cli = resolve(dirname(fileURLToPath(import.meta.resolve('@quajs/quack'))), '../bin/quack.cjs')
const output = join(demo, '.generated/cocos-dynamic2d-smoke')
const sourceDir = join(output, 'source')
const workspace = join(output, 'workspace')

async function linkFixtureNodeModules(targetDir) {
  const nm = join(targetDir, 'node_modules')
  const scope = join(nm, '@quajs')
  await mkdir(scope, { recursive: true })
  const demoNm = join(demo, 'node_modules')
  for (const name of await readdir(demoNm)) {
    if (name === '@quajs' || name.startsWith('.'))
      continue
    await symlink(join(demoNm, name), join(nm, name), 'dir')
  }
  const demoScope = join(demoNm, '@quajs')
  for (const name of await readdir(demoScope)) {
    await symlink(join(demoScope, name), join(scope, name), 'dir')
  }
  await symlink(join(repoRoot, 'packages/plugins/live2d'), join(scope, 'plugin-live2d'), 'dir')
  await symlink(join(repoRoot, 'packages/plugins/spine'), join(scope, 'plugin-spine'), 'dir')
}

async function copyDynamic2DSamples(assetsDir) {
  const sampleRoot = join(repoRoot, 'examples/live2d-spine/.cache/assets')
  const l2dDest = join(assetsDir, 'characters/live2d/Haru')
  const spineDest = join(assetsDir, 'characters/spine/mix-and-match')
  await mkdir(l2dDest, { recursive: true })
  await mkdir(spineDest, { recursive: true })
  await cp(join(sampleRoot, 'live2d/Haru'), l2dDest, { recursive: true })
  await cp(join(sampleRoot, 'spine/mix-and-match'), spineDest, { recursive: true })
}

function createRuntimeEntrySource() {
  return `import { MemoryAssetStorage } from '@quajs/assets'
import { onRenderToLogic, QuaEngine, RenderToLogicEvents } from '@quajs/engine'
import { Live2DPlugin, playLive2DMotionWithEngine, showLive2DWithEngine } from '@quajs/plugin-live2d'
import { playSpineAnimationWithEngine, showSpineWithEngine, SpinePlugin } from '@quajs/plugin-spine'
import { Box, Embed } from '@quajs/quaui'
import { analyzeQssSource, compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { createLive2DCocosRendererPlugin } from '@quajs/renderer-cocos/plugins/live2d'
import { createSpineCocosRendererPlugin } from '@quajs/renderer-cocos/plugins/spine'

const qss = analyzeQssSource(\`
  #hud-root {
    width: 1920px;
    height: 1080px;
  }
  #qui-slot {
    width: 280px;
    height: 180px;
  }
\`)

const surface = compileQuiTsxProjection(
  Box({
    id: 'hud-root',
    children: [
      Embed({
        id: 'qui-slot',
        src: 'embeds/qui-cam',
        x: 80,
        y: 340,
        width: 280,
        height: 180,
      }),
    ],
  }),
  { qss },
)

export async function bootstrap(services) {
  const engine = QuaEngine.getInstance({
    project: services.project,
    layout: services.layout || 'landscape',
    assets: {
      adapter: services.adapter,
      provider: services.assets.getProvider(),
      locale: 'default',
      enableCache: false,
    },
    store: { storage: services.store || new MemoryAssetStorage() },
    runtimeModuleLoader: services.runtimeModuleLoader,
    trustPolicy: services.trustPolicy,
  })
  engine.use(new Live2DPlugin())
  engine.use(new SpinePlugin())
  await engine.init()
  await engine.setUiVisible(true)

  const status = {
    motionResolved: false,
    spineResolved: false,
    embedEvents: [],
    rebound: false,
  }
  const syncStatus = async () => {
    await engine.setPluginProjection('smokeStatus', {
      motionResolved: status.motionResolved,
      spineResolved: status.spineResolved,
      embedEvents: [...status.embedEvents],
      rebound: status.rebound,
    })
  }

  await engine.showUI('hud', {
    visible: true,
    renderMode: 'render-only',
    surface: { key: 'hud', root: surface.root },
  })
  await engine.showCharacter({
    id: 'char-embed',
    name: 'CharEmbed',
    visible: true,
    sprite: '',
    position: { x: 1460, y: 540 },
    metadata: {
      embed: { src: 'embeds/char-cam', width: 240, height: 180 },
    },
  })
  await engine.setPluginProjection('embedLayers', {
    items: [
      { id: 'stage-slot', src: 'embeds/hero-cam', plane: 'stage', x: 80, y: 90, width: 280, height: 180 },
    ],
  })
  await showLive2DWithEngine(engine, 'haru', 'live2d/Haru/Haru.model3.json', {
    x: 420,
    y: 540,
    width: 380,
    height: 520,
  })
  await showSpineWithEngine(engine, 'mix', 'spine/mix-and-match/mix-and-match-pro.json', {
    atlas: 'spine/mix-and-match/mix-and-match-pma.atlas',
    x: 960,
    y: 540,
    width: 380,
    height: 520,
    skin: 'default',
  })

  onRenderToLogic(engine.getPipeline(), RenderToLogicEvents.EMBED_EVENT, (payload) => {
    status.embedEvents.push(payload)
    if (payload?.event === 'rebind-request') {
      void engine.setPluginProjection('embedLayers', {
        items: [
          { id: 'stage-slot', src: 'embeds/alt-cam', plane: 'stage', x: 80, y: 90, width: 280, height: 180 },
        ],
      }).then(() => {
        status.rebound = true
        return syncStatus()
      })
      return
    }
    void syncStatus()
  })

  await syncStatus()

  return {
    engine,
    features: [],
    surfaceKeys: ['hud'],
    rendererPlugins: [
      createLive2DCocosRendererPlugin(),
      createSpineCocosRendererPlugin(),
    ],
    renderDialogue: async () => {},
    renderChoices: async () => {},
    async onRendererReady() {
      void playLive2DMotionWithEngine(engine, 'haru', 'Idle', { loop: false, wait: true }).then(() => {
        status.motionResolved = true
        return syncStatus()
      })
      void playSpineAnimationWithEngine(engine, 'mix', 'walk', { loop: false, wait: true }).then(() => {
        status.spineResolved = true
        return syncStatus()
      })
    },
    async destroy() {
      await engine.destroy()
      QuaEngine.resetInstance()
    },
  }
}
`
}

await rm(output, { recursive: true, force: true })
await mkdir(sourceDir, { recursive: true })
await writeFile(join(output, 'report.json'), JSON.stringify({ success: false, status: 'running', startedAt: new Date().toISOString() }, null, 2))
await linkFixtureNodeModules(sourceDir)
await copyDynamic2DSamples(join(sourceDir, 'assets'))
await mkdir(join(sourceDir, 'public'), { recursive: true })
await cp(join(demo, 'public/icon.png'), join(sourceDir, 'public/icon.png'))

await writeFile(join(sourceDir, 'package.json'), JSON.stringify({
  name: 'cocos-dynamic2d-smoke',
  type: 'module',
  private: true,
}, null, 2))
await writeFile(join(sourceDir, 'quack.workspace.json'), JSON.stringify({
  name: 'cocos-dynamic2d-smoke',
  version: '0.1.0',
  bundles: [{ name: 'main', source: './assets', format: 'qpk' }],
  output: './dist/assets',
}, null, 2))
await writeFile(join(sourceDir, 'qua.project.json'), JSON.stringify({
  schemaVersion: 1,
  name: 'Cocos Dynamic2D Smoke',
  bundleId: 'dev.qua.cocos.dynamic2d',
  version: '0.1.0',
  icons: { source: 'public/icon.png' },
  targets: {
    web: { enabled: false },
    cocos: {
      enabled: true,
      creatorVersion: '3.8.8',
      projectDir: '../workspace',
      layout: 'landscape',
      platforms: ['web-desktop'],
      build: { entry: 'entry.js' },
      buildOptions: { debug: true },
      assetTarget: {
        name: 'cocos-dynamic2d',
        platform: 'cocos',
        staticOnly: true,
        cocos: { staticOnly: true, hybrid: { enabled: false } },
      },
    },
  },
}, null, 2))
await writeFile(join(sourceDir, 'entry.js'), createRuntimeEntrySource())

await new Promise((resolvePromise, reject) => {
  const child = spawn(process.execPath, [cli, 'project', 'build', '--target', 'cocos', '--all'], {
    cwd: sourceDir,
    stdio: 'inherit',
  })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolvePromise() : reject(new Error(`quack cocos dynamic2d build failed (${code})`)))
})

const packageFile = join(workspace, 'package.json')
const packageJson = JSON.parse(await readFile(packageFile, 'utf8'))
packageJson.uuid = randomUUID()
await writeFile(packageFile, JSON.stringify(packageJson, null, 2))

const component = join(workspace, 'assets/qua-runtime/QuaBootstrap.ts')
const source = await readFile(component, 'utf8')
const decorator = source.match(/@ccclass\('[^']+'\)/)?.[0]
assert.ok(decorator, 'Generated Cocos scene class identity')

await writeFile(component, `import { Component, _decorator, Node, UITransform, Label } from 'cc';
import { start } from './runtime.js';
const { ccclass } = _decorator;
${decorator}
export class QuaBootstrap extends Component {
  private app: any;
  private report: any;
  private parentOwnedEmbed: any;
  private factoryNodes: any[] = [];
  private l2dEnded: Array<(payload: any) => void> = [];
  private spineEnded: Array<(payload: any) => void> = [];
  private l2dMountCount = 0;
  private spineMountCount = 0;
  private l2dMocBytes = 0;
  private l2dTextures = 0;
  private spineSkelBytes = 0;
  private spinePages = 0;
  private closing = false;

  private createLabelNode(text: string) {
    const node = new Node(text);
    node.layer = this.node.layer;
    const ui = node.addComponent(UITransform);
    ui.setContentSize(240, 120);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = 24;
    this.factoryNodes.push(node);
    return node;
  }

  async start() {
    const report = this.report = (globalThis as any).__QUA_DYNAMIC2D_REPORT__ = {
      ready: false,
      success: false,
      done: false,
      live2dQpkLoaded: false,
      spineQpkLoaded: false,
      quiEmbedMounted: false,
      stageEmbedMounted: false,
      characterEmbedMounted: false,
      liveSrcRebound: false,
      motionWaitResolved: false,
      spineWaitResolved: false,
      embedEventsCount: 0,
      parentOwnedSurvived: false,
      factoryNodesDestroyed: false,
    };
    try {
      this.parentOwnedEmbed = new Node('Parent-owned embed');
      this.parentOwnedEmbed.layer = this.node.layer;
      this.parentOwnedEmbed.addComponent(UITransform).setContentSize(220, 140);
      this.parentOwnedEmbed.addComponent(Label).string = 'PARENT-OWNED';

      const live2dHost = {
        mountModel: async (node: any, opts: any) => {
          this.l2dMountCount++;
          this.l2dMocBytes = Math.max(this.l2dMocBytes, opts?.mocBytes?.byteLength || 0);
          this.l2dTextures = Math.max(this.l2dTextures, Array.isArray(opts?.textures) ? opts.textures.length : 0);
          const child = this.createLabelNode('LIVE2D: ' + (opts?.id || 'haru'));
          node?.native?.addChild?.(child);
          return {
            update() {},
            onMotionEnded: (cb: (p: any) => void) => {
              this.l2dEnded.push(cb);
              return () => {};
            },
            dispose: () => {
              if (child.isValid) child.destroy();
            },
          };
        },
      };

      const spineHost = {
        mountSkeleton: async (node: any, opts: any) => {
          this.spineMountCount++;
          this.spineSkelBytes = Math.max(this.spineSkelBytes, opts?.skeletonBytes?.byteLength || 0);
          this.spinePages = Math.max(this.spinePages, Array.isArray(opts?.pages) ? opts.pages.length : 0);
          const child = this.createLabelNode('SPINE: ' + (opts?.id || 'mix'));
          node?.native?.addChild?.(child);
          return {
            update() {},
            onAnimationEnded: (cb: (p: any) => void) => {
              this.spineEnded.push(cb);
              return () => {};
            },
            dispose: () => {
              if (child.isValid) child.destroy();
            },
          };
        },
      };

      this.app = await start(this.node, { live2d: live2dHost, spine: spineHost });
      const ctx = (globalThis as any).__QUA_COCOS__;
      const host = ctx?.host;
      if (!host) throw new Error('Missing __QUA_COCOS__.host');

      host.registerEmbed('embeds/hero-cam', () => this.createLabelNode('HERO-CAM'));
      host.registerEmbed('embeds/qui-cam', () => this.createLabelNode('QUI-CAM'));
      host.registerEmbed('embeds/alt-cam', () => this.createLabelNode('ALT-CAM'));
      host.registerEmbed('embeds/char-cam', this.parentOwnedEmbed);

      const waitUntil = async (fn: () => boolean, label: string) => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(resolve => this.scheduleOnce(resolve, 0.05));
        }
        throw new Error('Timed out waiting for: ' + label);
      };

      await waitUntil(() => {
        const view = ctx.view();
        const hasMotion = Boolean(view?.plugins?.live2d?.instances?.haru?.motion?.playbackId);
        const hasTrack = Boolean(view?.plugins?.spine?.instances?.mix?.tracks?.[0]?.playbackId);
        const quiNode = this.findDescendant(this.node, 'QUI-CAM');
        const heroNode = this.findDescendant(this.node, 'HERO-CAM');
        const charMounted = this.parentOwnedEmbed.isValid && this.parentOwnedEmbed.parent !== null;
        return this.l2dMocBytes > 0 && this.l2dTextures > 0 && this.spineSkelBytes > 0 && this.spinePages > 0 && hasMotion && hasTrack && Boolean(quiNode) && Boolean(heroNode) && charMounted;
      }, 'initial dynamic2d mounts');

      report.live2dQpkLoaded = this.l2dMocBytes > 0 && this.l2dTextures > 0;
      report.spineQpkLoaded = this.spineSkelBytes > 0 && this.spinePages > 0;
      report.quiEmbedMounted = Boolean(this.findDescendant(this.node, 'QUI-CAM'));
      report.stageEmbedMounted = Boolean(this.findDescendant(this.node, 'HERO-CAM'));
      report.characterEmbedMounted = this.parentOwnedEmbed.isValid && this.parentOwnedEmbed.parent !== null;

      const view = ctx.view();
      const motionPlaybackId = view.plugins.live2d.instances.haru.motion.playbackId;
      const spinePlaybackId = view.plugins.spine.instances.mix.tracks[0].playbackId;
      for (const cb of [...this.l2dEnded]) cb({ playbackId: motionPlaybackId, group: 'Idle', index: 0 });
      for (const cb of [...this.spineEnded]) cb({ playbackId: spinePlaybackId, trackIndex: 0, animation: 'walk' });

      host.emitEmbedEvent('stage:stage:stage-slot', 'custom-ping', { ok: true });
      host.emitEmbedEvent('stage:stage:stage-slot', 'rebind-request', { next: 'embeds/alt-cam' });

      await waitUntil(() => {
        const s = ctx.view()?.plugins?.smokeStatus;
        const alt = this.findDescendant(this.node, 'ALT-CAM');
        return Boolean(s?.motionResolved && s?.spineResolved && s?.rebound && (s?.embedEvents?.length ?? 0) >= 2 && alt);
      }, 'completion events and live rebind');

      const settled = ctx.view().plugins.smokeStatus;
      report.liveSrcRebound = Boolean(this.findDescendant(this.node, 'ALT-CAM'));
      report.motionWaitResolved = Boolean(settled?.motionResolved);
      report.spineWaitResolved = Boolean(settled?.spineResolved);
      report.embedEventsCount = Number(settled?.embedEvents?.length ?? 0);

      host.unregisterEmbed('embeds/char-cam');
      await new Promise(resolve => this.scheduleOnce(resolve, 0.05));
      report.ready = true;
    } catch (error) {
      report.error = String(error) + (error?.stack || '');
      report.done = true;
      console.error(error);
    }
  }

  private findDescendant(root: any, targetName: string): any {
    if (!root || !root.children) return undefined;
    for (const child of root.children) {
      if (child?.name === targetName && child.isValid) return child;
      const nested = this.findDescendant(child, targetName);
      if (nested) return nested;
    }
    return undefined;
  }

  update() {
    if (this.report?.requestClose && !this.closing) {
      this.closing = true;
      void this.close();
    }
  }

  async close() {
    try {
      await this.app?.destroy();
      this.app = undefined;
      await new Promise(resolve => this.scheduleOnce(resolve, 0.05));
      this.report.parentOwnedSurvived = Boolean(this.parentOwnedEmbed?.isValid);
      this.report.factoryNodesDestroyed = this.factoryNodes.every(node => !node.isValid);
      this.report.success = Boolean(
        this.report.live2dQpkLoaded
        && this.report.spineQpkLoaded
        && this.report.quiEmbedMounted
        && this.report.stageEmbedMounted
        && this.report.characterEmbedMounted
        && this.report.liveSrcRebound
        && this.report.motionWaitResolved
        && this.report.spineWaitResolved
        && this.report.embedEventsCount >= 2
        && this.report.parentOwnedSurvived
        && this.report.factoryNodesDestroyed,
      );
      if (this.parentOwnedEmbed?.isValid) this.parentOwnedEmbed.destroy();
    } catch (error) {
      this.report.error = String(error) + (error?.stack || '');
      console.error(error);
    } finally {
      this.report.done = true;
    }
  }

  onDestroy() {
    void this.app?.destroy();
    if (this.parentOwnedEmbed?.isValid) this.parentOwnedEmbed.destroy();
  }
}
`)

await new Promise((resolvePromise, reject) => {
  const child = spawn(process.execPath, [join(demo, 'scripts/cocos-build.mjs'), 'web-desktop', '--no-generate'], {
    cwd: demo,
    stdio: 'inherit',
    env: { ...process.env, QUA_COCOS_WORKSPACE: workspace, QUA_COCOS_BUILD_LOGS: join(output, 'logs') },
  })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolvePromise() : reject(new Error(`Creator dynamic2d fixture build failed (${code})`)))
}).catch(async (error) => {
  await writeFile(join(output, 'report.json'), JSON.stringify({ success: false, status: 'failed', error: String(error), scope: 'Creator import/build', logs: join(output, 'logs') }, null, 2))
  throw error
})

const artifact = join(workspace, 'build/web-desktop')
const types = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4' }
const server = createServer(async (request, response) => {
  try {
    const path = resolve(artifact, `.${decodeURIComponent(new URL(request.url, 'http://localhost').pathname)}`)
    if (path !== artifact && !path.startsWith(artifact + sep))
      throw new Error('Invalid path')
    const file = (await stat(path)).isDirectory() ? join(path, 'index.html') : path
    response.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    createReadStream(file).on('error', () => response.destroy()).pipe(response)
  }
  catch {
    response.writeHead(404).end()
  }
})
await new Promise(resolvePromise => server.listen(0, '127.0.0.1', resolvePromise))
let browser
try {
  const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  browser = await chromium.launch({ ...(existsSync(chrome) ? { executablePath: chrome } : {}), headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => globalThis.__QUA_DYNAMIC2D_REPORT__?.ready || globalThis.__QUA_DYNAMIC2D_REPORT__?.error, undefined, { timeout: 60000 })
  let report = await page.evaluate(() => globalThis.__QUA_DYNAMIC2D_REPORT__)
  assert.ok(!report.error, report.error)
  await page.screenshot({ path: join(output, 'capture.png') })
  await page.evaluate(() => {
    globalThis.__QUA_DYNAMIC2D_REPORT__.requestClose = true
  })
  await page.waitForFunction(() => globalThis.__QUA_DYNAMIC2D_REPORT__?.done, undefined, { timeout: 60000 })
  report = {
    ...await page.evaluate(() => globalThis.__QUA_DYNAMIC2D_REPORT__),
    browserErrors: errors,
    creatorVersion: '3.8.8',
    scope: 'Creator 3.8.8 Web build + Playwright; CocosEmbedHost + QPK Live2D/Spine byte bridges verified',
  }
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2))
  assert.deepEqual(errors, [])
  assert.equal(report.success, true, JSON.stringify(report))
  process.stdout.write(`Creator 3.8.8 dynamic2d + Embed evidence: ${output}\n`)
}
finally {
  await browser?.close()
  server.closeAllConnections()
  await new Promise(resolvePromise => server.close(resolvePromise))
}
