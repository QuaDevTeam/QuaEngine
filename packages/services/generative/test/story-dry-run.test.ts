import type { RuntimePackageDraft, VerifyDraftOptions } from '../src'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { buildHostSdkArtifact, buildRuntimePackageBuffer, HermesSdkError } from '@quajs/quack'
import { describe, expect, it } from 'vitest'
import { verifyDraftInMemory } from '../src'

const PACKAGE_ID = 'gen.story'
const hermesSdkStaged = Boolean(process.env.QUA_HERMES_AOT_SDK_DIR) || existsSync(resolve(import.meta.dirname, '../../../../.local/hermes-aot/sdk-manifest.json'))

function verifyStory(files: RuntimePackageDraft['files'], draft: Partial<RuntimePackageDraft> = {}, options: VerifyDraftOptions = {}) {
  return verifyDraftInMemory({
    packageId: PACKAGE_ID,
    version: '1.0.0',
    scripts: Object.keys(files || {})
      .filter(path => path.startsWith('scripts/'))
      .map(path => ({ id: path.replace(/^scripts\/|\.\w+$/g, ''), assetName: path })),
    files,
    ...draft,
  }, options)
}

const steps = (...bodies: string[]) => `export default () => [${bodies.map((body, index) => `{ uuid: 's${index + 1}', run: async (ctx: any) => { ${body} } }`).join(', ')}]`

describe('story dry run', () => {
  it('runs every line and every choice of a QuaScript', async () => {
    const result = await verifyStory({
      'scripts/intro.qs': `
Narrator: Hello.

- Stay -> intro-end
- Leave -> harbor

Alice: Goodbye.
`,
    })

    expect(result.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.scriptsTested).toEqual(['intro'])
    const targets = result.diagnostics.filter(item => item.code === 'story-target-unverified').map(item => item.message)
    expect(targets).toHaveLength(2)
    expect(targets.join()).toContain('harbor')
  })

  it('runs a step once for every choice it offers', async () => {
    const result = await verifyStory({
      'scripts/pick.ts': steps(`
        const choices = ['a', 'b', 'c'].map(id => ({ id, text: id, enabled: id !== 'c', target: { kind: 'script', moduleId: 'pick' } }))
        await ctx.engine.showChoices(choices)
        const { choiceId } = await ctx.engine.waitFor('user/choice_select')
        await ctx.engine.jumpToChoice(choiceId)
        if (choiceId === 'b') throw new Error('b is broken')
        if (choiceId === 'c') throw new Error('c is disabled')
      `),
    })
    expect(result.diagnostics.map(item => item.message)).toEqual(['Script "pick" step 1 ("s1") failed: b is broken'])
  })

  it('rejects a script that crashes, and still checks the steps after it', async () => {
    const result = await verifyStory({
      'scripts/intro.ts': steps(
        'ctx.engine.setPluginProjection("ok", { value: 1 })',
        'ctx.missing.value()',
        'await ctx.engine.gotoScene("not-a-target")',
        'throw new Error("last step")',
      ),
    })

    expect(result.ok).toBe(false)
    const failures = result.diagnostics.filter(item => item.code === 'script-failed')
    expect(failures.map(item => item.file)).toEqual(['intro.js', 'intro.js', 'intro.js'])
    expect(failures[0]!.message).toContain('Script "intro" step 2 ("s2")')
    expect(failures[1]!.message).toContain('Scene navigation requires a scene target.')
    expect(failures[2]!.message).toContain('last step')
  })

  it('rejects scripts that do not parse, do not export steps, or lack a module', async () => {
    const broken = await verifyStory({
      'scripts/broken.js': 'export default () => [',
      'scripts/shape.js': 'export default () => ({})',
      'scripts/name.js': 'import { nope } from "@quajs/engine"; export default () => [nope]',
    }, {}, { skipStaticTypecheck: true })
    expect(broken.ok).toBe(false)
    expect(broken.diagnostics.filter(item => item.code === 'script-load-failed').map(item => item.file)).toEqual(['broken.js', 'shape.js', 'name.js'])
    expect(broken.diagnostics.map(item => item.message).join()).not.toContain('base64')

    const missing = await verifyStory({
      'scripts/file.js': 'import "./gone.js"; export default () => []',
      'scripts/host.js': 'import { open } from "@game/api"; export default () => []',
    }, {}, { skipStaticTypecheck: true })
    expect(missing.ok).toBe(false)
    expect(missing.diagnostics.map(item => [item.code, item.file])).toEqual([
      ['missing-relative-import', 'file.js'],
      ['undeclared-module', 'host.js'],
    ])
  })

  it('accepts shared code outside scripts/ and imports without an extension', async () => {
    const result = await verifyStory({
      'lib/names.ts': 'export const hero = "Alice"',
      'scripts/intro.ts': `import { hero } from '../lib/names'\n${steps('if (hero !== "Alice") throw new Error(hero)')}`,
    })
    expect(result.diagnostics).toEqual([])
    expect(result.ok).toBe(true)
  })

  it('accepts modules and decorators the Host SDK declares, and flags results it cannot know', async () => {
    const hostSdk = await buildHostSdkArtifact({
      gameId: 'game',
      gameVersion: '1.0.0',
      declarations: { 'api.d.ts': 'declare module "@game/api" { export function playTheme(id: string): Promise<void>; export function gold(): { amount: number } }' },
      quascriptDecorators: [{ name: 'PlayTheme', module: '@game/audio', helper: 'playTheme' }],
    })
    const result = await verifyStory({
      'scripts/decorated.qs': '@PlayTheme(\'harbor\')\nNarrator: Waves.\n',
      'scripts/plain.ts': `import { playTheme } from '@game/api'\n${steps('await playTheme("harbor")')}`,
      'scripts/reads.ts': `import { gold } from '@game/api'\n${steps('if (gold().amount !== 3) throw new Error("no gold")')}`,
    }, {}, { hostSdk })

    expect(result.diagnostics.map(item => [item.severity, item.code, item.file])).toEqual([
      ['warning', 'story-host-value-unverified', 'reads.js'],
    ])
    expect(result.ok).toBe(true)
  })

  it('passes extra arguments to timers and repeats intervals', async () => {
    const result = await verifyStory({
      'scripts/timers.ts': steps(
        'const value = await new Promise(resolve => setTimeout(resolve, 10, "done")); if (value !== "done") throw new Error(String(value))',
        'let total = 0; await new Promise<void>(resolve => { const id = setInterval((by: number) => { total += by; if (total === 6) { clearInterval(id); resolve() } }, 5, 2) })',
      ),
    }, {}, { skipStaticTypecheck: true })
    expect(result.diagnostics).toEqual([])
  })

  it('does not reject waits it cannot satisfy or global engine helpers', async () => {
    const result = await verifyStory({
      'scripts/waits.ts': steps(
        'await ctx.engine.waitFor("video/result")',
        'await new Promise(() => {})',
        'await ctx.engine.waitFor("user/advance")',
      ),
      'scripts/global.js': 'import { showDialogue } from "@quajs/engine"; export default () => [{ uuid: "g1", run: async ctx => { await showDialogue({ text: "Hi" }); await ctx.engine.gotoScene({ kind: "scene", sceneId: "title" }) } }]',
    }, {}, { skipStaticTypecheck: true })

    expect(result.diagnostics.map(item => [item.severity, item.code, item.file])).toEqual([
      ['warning', 'story-wait-unverified', 'waits.js'],
      ['warning', 'story-wait-unverified', 'waits.js'],
      ['warning', 'story-target-unverified', 'global.js'],
    ])
    expect(result.ok).toBe(true)
  })

  it('enters declared scenes and passes the configured scope and state', async () => {
    const scene = (body: string) => `import { Scene } from '@quajs/engine'\nexport default class extends Scene { name = 'harbor'; init() {} async run(ctx) { ${body} } }`
    const draft: Partial<RuntimePackageDraft> = {
      scripts: [{ id: 'scoped', assetName: 'scripts/scoped.js' }],
      scenes: [{ id: 'harbor', assetName: 'scenes/harbor.js' }],
    }
    const files = {
      'scripts/scoped.js': 'export default scope => [{ uuid: "a", run: () => { if (scope.hero.name !== "Alice") throw new Error("hero") } }]',
      'scenes/harbor.js': scene('if (ctx.initialState.tide !== "low") throw new Error("tide")'),
    }

    const bare = await verifyStory(files, draft, { skipStaticTypecheck: true })
    expect(bare.diagnostics.map(item => item.code)).toEqual(['script-failed', 'scene-failed'])

    const supplied = await verifyStory(files, draft, {
      skipStaticTypecheck: true,
      storyInputs: { scripts: { scoped: { hero: { name: 'Alice' } } }, scenes: { harbor: { tide: 'low' } } },
    })
    expect(supplied.diagnostics).toEqual([])
    expect(supplied).toMatchObject({ ok: true, scriptsTested: ['scoped'], scenesTested: ['harbor'] })
  })

  it('stops a script that never returns and names it', async () => {
    const result = await verifyStory({
      'scripts/loop.ts': steps('while (true);'),
      'scripts/after.ts': steps('await ctx.engine.clearChoices()'),
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0]!.message).toContain('Script "loop" step 1 ("s1") failed: it ran longer than the execution limit.')
    expect(result.scriptsTested).toEqual(['loop', 'after'])
  }, 15_000)

  it('verifies compressed packages with many megabytes of media', async () => {
    const media = (size: number) => Uint8Array.from({ length: size }, (_, index) => index * 31 % 251)
    const upstream = await buildRuntimePackageBuffer({ packageId: 'gen.base', version: '1.0.0', compress: true, files: { 'audio/base.ogg': media(8 << 20) } })
    const result = await verifyStory({
      'scripts/intro.qs': 'Narrator: Big.\n',
      'audio/theme.ogg': media(12 << 20),
      'images/harbor.png': media(12 << 20),
    }, { dependencies: ['gen.base'], compress: true }, { upstreamQpkBuffers: [{ packageId: 'gen.base', buffer: upstream.buffer }] })
    expect(result.diagnostics).toEqual([])
    expect(result.ok).toBe(true)
  }, 30_000)

  const nativeStory = (options?: VerifyDraftOptions) => verifyStory({ 'scripts/intro.qs': 'Narrator: Hello.\n' }, {
    metadata: { nativeRenderer: { packageName: '@quajs/native-renderer', versionRange: '^0.1.0', capabilityIds: [], nativeCode: false } },
  }, options)

  it.skipIf(!hermesSdkStaged)('ships bytecode with a draft that targets Native, and runs its script once', async () => {
    const result = await nativeStory()
    expect(result.diagnostics).toEqual([])
    expect(result).toMatchObject({ ok: true, scriptsTested: ['intro'] })
    expect(result.built?.runtimePackage.scripts?.[0]?.variants).toEqual({ 'hermes-hbc-100': { assetName: 'intro.hbc' } })
  })

  it('reports a missing Hermes SDK to the host, not to the agent', async () => {
    await expect(nativeStory({ hermesAot: { sdkDir: resolve(import.meta.dirname, 'no-hermes-sdk') } })).rejects.toBeInstanceOf(HermesSdkError)
  })
})
