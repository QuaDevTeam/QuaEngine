import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { authRoute } from '../src/auth'
import { hash, now } from '../src/http'
import { createRegistry } from '../src/index'
import { NpmSource } from '../src/npm'
import {
  discoverNpmPackages,
  DISCOVERY_SYSTEM_ACCOUNT,
  findPackage,
  OFFICIAL_SYSTEM_ACCOUNT,
  review,
  synchronize,
  syncOfficialPackages,
} from '../src/registry'
import { archive, fixture } from './fixtures'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach(close => close()))
async function setup() {
  const value = await fixture()
  cleanup.push(value.DB.close)
  return { ...value, worker: createRegistry(value.npm.network) }
}
async function submit(value: Awaited<ReturnType<typeof setup>>) {
  const { worker, request, npm, env } = value
  const claim = (await (
    await worker.fetch(request('/api/claims', { name: npm.name }), env)
  ).json()) as { claim: string }
  npm.claim = claim.claim
  const response = await worker.fetch(
    request('/api/submissions', { name: npm.name }),
    env,
  )
  expect(response.status).toBe(201)
  return (await findPackage(env, npm.name))!
}
describe('cloudflare registry policies with real SQLite and tarballs', () => {
  it('serves the catalog but fails closed before starting OAuth or accepting registrations without configured credentials', async () => {
    const { env, worker, request, DB, npm } = await setup()
    env.GITHUB_CLIENT_ID = ''
    const health = await worker.fetch(request('/health'), env)
    expect(await health.json()).toMatchObject({ registrationReady: false })
    expect((await worker.fetch(request('/api/catalog'), env)).status).toBe(200)
    expect(await (await worker.fetch(request('/'), env)).text()).not.toContain(
      'href="/login"',
    )
    for (const [path, body] of [
      ['/login', undefined],
      ['/api/device/start', {}],
      ['/api/claims', { name: npm.name }],
      ['/api/submissions', { name: npm.name }],
    ] as const) {
      const response = await worker.fetch(request(path, body), env)
      expect(response.status).toBe(503)
      expect(await response.json()).toMatchObject({
        error: 'oauth_not_configured',
      })
    }
    expect(
      (
        await DB.prepare('SELECT count(*) AS count FROM devices').first<{
          count: number
        }>()
      )?.count,
    ).toBe(0)
    expect(npm.fetches).toBe(0)
    env.GITHUB_CLIENT_ID = 'CONFIGURE_BEFORE_DEPLOY'
    expect((await worker.fetch(request('/login'), env)).status).toBe(503)
    env.GITHUB_CLIENT_ID = 'fixture'
    env.GITHUB_CLIENT_SECRET = ''
    expect(
      (await worker.fetch(request('/api/device/start', {}), env)).status,
    ).toBe(503)
  })
  it('requires an already published, explicitly declared package with publisher-owned challenge', async () => {
    const value = await setup()
    const { worker, request, npm, env } = value
    expect(
      (
        await worker.fetch(
          request('/api/claims', { name: npm.name }, false),
          env,
        )
      ).status,
    ).toBe(401)
    await worker.fetch(request('/api/claims', { name: npm.name }), env)
    expect(
      (await worker.fetch(request('/api/submissions', { name: npm.name }), env))
        .status,
    ).toBe(403)
    npm.absent = true
    expect(
      (await worker.fetch(request('/api/submissions', { name: npm.name }), env))
        .status,
    ).toBe(422)
    expect(await findPackage(env, npm.name)).toBeNull()
    npm.absent = false
    const row = await submit(value)
    expect(row.status).toBe('approved')
    expect(
      (
        await worker.fetch(
          request('/api/package?name=@example%2Fqua-plugin', undefined, false),
          env,
        )
      ).status,
    ).toBe(200)
    const previousFetches = npm.fetches
    expect(
      (await worker.fetch(request('/api/submissions', { name: npm.name }), env))
        .status,
    ).toBe(200)
    expect(npm.fetches).toBe(previousFetches)
    expect(
      (
        await env.DB.prepare('SELECT count(*) AS count FROM packages').first<{
          count: number
        }>()
      )?.count,
    ).toBe(1)
  })
  it('reviews once, automatically syncs compatible npm versions and queues capability or ownership changes', async () => {
    const value = await setup()
    const { env, npm, owner, worker, request } = value
    const row = await submit(value)
    await review(
      env,
      owner,
      npm.name,
      row.review_hash,
      'approve',
      '源码及包内容检查通过',
      false,
    )
    const packageUrl = `/api/package?name=${encodeURIComponent(npm.name)}`
    expect(
      (
        (await (await worker.fetch(request(packageUrl), env)).json()) as {
          official: boolean
        }
      ).official,
    ).toBe(false)
    npm.version = '1.1.0'
    await env.DB.prepare('UPDATE packages SET next_sync = 0').run()
    await synchronize(env, new NpmSource(npm.network))
    const refreshed = (await findPackage(env, npm.name))!
    expect(refreshed.status).toBe('approved')
    expect(JSON.parse(refreshed.approved_json!).version).toBe('1.1.0')
    npm.version = '2.0.0'
    npm.maintainer = 'new-owner'
    await env.DB.prepare('UPDATE packages SET next_sync = 0').run()
    await synchronize(env, new NpmSource(npm.network))
    expect((await findPackage(env, npm.name))?.status).toBe('pending')
    await env.DB.prepare('UPDATE packages SET next_sync = 0').run()
    await synchronize(env, new NpmSource(npm.network))
    expect((await findPackage(env, npm.name))?.status).toBe('pending')
    expect((await worker.fetch(request(packageUrl), env)).status).toBe(404)
    await expect(
      review(
        env,
        owner,
        npm.name,
        row.review_hash,
        'approve',
        '旧审查结果不能覆盖新包',
        false,
      ),
    ).rejects.toThrow('候选版本已变化')
    expect(
      (
        await env.DB.prepare('SELECT action FROM audit').all<{
          action: string
        }>()
      ).results.map(row => row.action),
    ).toContain('sync-approved')
  })
  it('official badges come from the server allowlist; withdrawals suspend listings', async () => {
    const value = await setup()
    value.npm.name = '@quajs/character'
    const row = await submit(value)
    expect(row.official).toBe(1)
    const response = await value.worker.fetch(
      value.request('/api/package?name=@quajs%2Fcharacter'),
      value.env,
    )
    expect(((await response.json()) as { official: boolean }).official).toBe(
      true,
    )
    value.npm.absent = true
    await value.DB.prepare('UPDATE packages SET next_sync = 0').run()
    await synchronize(value.env, new NpmSource(value.npm.network))
    expect((await findPackage(value.env, value.npm.name))?.status).toBe(
      'suspended',
    )
    expect(
      (
        await value.worker.fetch(
          value.request('/api/package?name=@quajs%2Fcharacter'),
          value.env,
        )
      ).status,
    ).toBe(404)
  })
  it('rejects missing entries and lifecycle hooks before insertion and applies account quotas before upstream work', async () => {
    const value = await setup()
    const source = new NpmSource(value.npm.network)
    value.npm.invalidScript = true
    await expect(source.fetch(value.npm.name)).rejects.toThrow('安装生命周期')
    value.npm.invalidScript = false
    value.npm.missingEntry = true
    await expect(source.fetch(value.npm.name)).rejects.toThrow('缺少入口')
    value.npm.missingEntry = false
    for (let i = 0; i < 15; i++) {
      await value.worker.fetch(
        value.request('/api/claims', { name: value.npm.name }),
        value.env,
      )
    }
    const previous = value.npm.fetches
    expect(
      (
        await value.worker.fetch(
          value.request('/api/submissions', { name: value.npm.name }),
          value.env,
        )
      ).status,
    ).toBe(429)
    expect(value.npm.fetches).toBe(previous)
  })
  it('binds GitHub OAuth to browser state and device authorization, and consumes editor credentials only once', async () => {
    const value = await setup()
    const network: typeof fetch = async input =>
      String(input).includes('/access_token')
        ? Response.json({ access_token: 'github-fixture-token' })
        : Response.json({
            id: 42,
            login: 'publisher',
            created_at: '2020-01-01T00:00:00Z',
          })
    const start = await authRoute(
      value.request('/api/device/start', {}, false),
      value.env,
      network,
    )
    const device = (await start!.json()) as {
      deviceCode: string
      userCode: string
    }
    const login = await authRoute(
      value.request(`/login?code=${device.userCode}`, undefined, false),
      value.env,
      network,
    )
    const state = new URL(login!.headers.get('Location')!).searchParams.get(
      'state',
    )!
    const browserCookie = login!.headers.get('Set-Cookie')!.split(';')[0]
    const callback = new Request(
      `${value.env.PUBLIC_ORIGIN}/oauth/callback?code=fixture-code&state=${state}`,
      { headers: { Cookie: browserCookie } },
    )
    const result = await authRoute(callback, value.env, network)
    expect(result?.status).toBe(302)
    const sessionCookie = result!.headers
      .getSetCookie()
      .find(cookie => cookie.startsWith('__Host-qua-session='))!
      .split(';')[0]
    const sessionToken = sessionCookie.split('=')[1]
    const approval = new Request(
      `${value.env.PUBLIC_ORIGIN}/activate?code=${device.userCode}`,
      {
        method: 'POST',
        headers: {
          'Cookie': sessionCookie,
          'Origin': value.env.PUBLIC_ORIGIN,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ csrf: await hash(`csrf:${sessionToken}`) }),
      },
    )
    expect((await authRoute(approval, value.env, network))?.status).toBe(200)
    const consumed = await authRoute(
      value.request(
        '/api/device/token',
        { deviceCode: device.deviceCode },
        false,
      ),
      value.env,
      network,
    )
    expect(((await consumed!.json()) as { token: string }).token).toMatch(
      /^[a-f0-9]{64}$/,
    )
    await expect(
      authRoute(
        value.request(
          '/api/device/token',
          { deviceCode: device.deviceCode },
          false,
        ),
        value.env,
        network,
      ),
    ).rejects.toThrow('已过期')
    await expect(authRoute(callback, value.env, network)).rejects.toThrow(
      '不匹配或已使用',
    )
    await value.DB.prepare('UPDATE sessions SET expires_at = ?1')
      .bind(now() - 1)
      .run()
  })
  it('auto-seeds published official allowlist packages and caches unpublished misses', async () => {
    const value = await setup()
    const { env, request } = value
    const published = new Map<string, { manifest: Record<string, unknown>, tarball: Uint8Array }>()
    for (const [name, id, title] of [
      ['@quajs/character', 'qua.character.runtime', 'Character'],
      ['@quajs/plugin-background', 'qua.background.runtime', 'Background'],
    ] as const) {
      const manifest = {
        name,
        version: '0.1.0',
        type: 'module',
        description: `${title} plugin`,
        maintainers: [{ name: 'backrunner' }],
        quajs: {
          extension: {
            schemaVersion: 1,
            id,
            title,
            runtime: { entry: './dist/index.js' },
          },
        },
      }
      const tarball = archive({
        'package.json': JSON.stringify(manifest),
        'dist/index.js': 'export const plugin = {}',
      })
      published.set(name, { manifest, tarball })
    }
    const fetched = new Map<string, number>()
    const network: typeof fetch = async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      expect(url.origin).toBe('https://registry.npmjs.org')
      if (url.pathname === '/-/v1/search')
        return Response.json({ objects: [] })
      for (const [name, entry] of published) {
        const encoded = encodeURIComponent(name)
        if (url.pathname === `/${name}/-/0.1.0.tgz`)
          return new Response(new Uint8Array(entry.tarball))
        if (url.pathname === `/${encoded}/latest` || url.pathname === `/${encoded}`) {
          fetched.set(name, (fetched.get(name) ?? 0) + 1)
          return Response.json({
            ...entry.manifest,
            dist: {
              integrity: `sha512-${createHash('sha512').update(entry.tarball).digest('base64')}`,
              tarball: `https://registry.npmjs.org/${name}/-/0.1.0.tgz`,
            },
          })
        }
      }
      const missingName = decodeURIComponent(url.pathname.slice(1).split('/')[0])
      fetched.set(missingName, (fetched.get(missingName) ?? 0) + 1)
      return new Response('{}', { status: 404 })
    }
    const npm = new NpmSource(network)
    const worker = createRegistry(network)
    const seededFirst = await syncOfficialPackages(env, npm, network)
    expect(seededFirst).toBe(2)
    const missingBefore = fetched.get('@quajs/editor-character') ?? 0
    expect(missingBefore).toBeGreaterThan(0)
    // Second run skips cached unpublished misses and already-seeded official packages.
    const seededSecond = await syncOfficialPackages(env, npm, network)
    expect(seededSecond).toBe(0)
    expect(fetched.get('@quajs/editor-character')).toBe(missingBefore)

    const row = await findPackage(env, '@quajs/plugin-background')
    expect(row?.owner_id).toBe(OFFICIAL_SYSTEM_ACCOUNT.id)
    expect(row?.status).toBe('approved')
    expect(row?.official).toBe(1)

    const catalogResponse = await worker.fetch(request('/api/catalog', undefined, false), env)
    const catalog = (await catalogResponse.json()) as { plugins: { name: string, official: boolean }[] }
    expect(catalog.plugins.map(item => item.name)).toEqual(['@quajs/character', '@quajs/plugin-background'])
    expect(catalog.plugins.every(item => item.official)).toBe(true)
  })
  it('auto-discovers community npm plugins by keyword, skips unsafe/invalid hits, and lets the publisher claim ownership later', async () => {
    const value = await setup()
    const { env, request } = value
    env.DISCOVERY_KEYWORD = 'quaengine-plugin'
    const makePkg = (
      name: string,
      version: string,
      options: { unsafe?: boolean, claim?: string, noExt?: boolean } = {},
    ) => {
      const manifest: Record<string, unknown> = {
        name,
        version,
        type: 'module',
        description: `Community ${name}`,
        keywords: ['quaengine-plugin'],
        maintainers: [{ name: 'community-dev' }],
        ...(options.noExt
          ? {}
          : {
              quajs: {
                extension: {
                  schemaVersion: 1,
                  id: `community.${name.replace(/[^a-z0-9]/g, '')}`,
                  title: name,
                  runtime: { entry: './dist/index.js' },
                },
                ...(options.claim ? { registry: { claim: options.claim } } : {}),
              },
            }),
      }
      const tarball = archive({
        'package.json': JSON.stringify(manifest),
        'dist/index.js': options.unsafe
          ? 'import { exec } from "node:child_process"; export const plugin = exec'
          : 'export const plugin = {}',
      })
      return { manifest, tarball, version }
    }
    const packages = new Map<string, ReturnType<typeof makePkg>>([
      ['qua-plugin-weather', makePkg('qua-plugin-weather', '1.0.0')],
      ['qua-plugin-unsafe', makePkg('qua-plugin-unsafe', '1.0.0', { unsafe: true })],
      ['qua-plugin-plain', makePkg('qua-plugin-plain', '1.0.0', { noExt: true })],
    ])
    const fetchCounts = new Map<string, number>()
    const network: typeof fetch = async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      expect(url.origin).toBe('https://registry.npmjs.org')
      if (url.pathname === '/-/v1/search') {
        expect(url.searchParams.get('text')).toBe('keywords:quaengine-plugin')
        return Response.json({
          objects: [...packages.entries()].map(([name, entry]) => ({
            package: { name, version: entry.version },
          })),
        })
      }
      for (const [name, entry] of packages) {
        const encoded = encodeURIComponent(name)
        if (url.pathname === `/${name}/-/${entry.version}.tgz`)
          return new Response(new Uint8Array(entry.tarball))
        if (url.pathname === `/${encoded}/latest` || url.pathname === `/${encoded}`) {
          fetchCounts.set(name, (fetchCounts.get(name) ?? 0) + 1)
          return Response.json({
            ...entry.manifest,
            dist: {
              integrity: `sha512-${createHash('sha512').update(entry.tarball).digest('base64')}`,
              tarball: `https://registry.npmjs.org/${name}/-/${entry.version}.tgz`,
            },
          })
        }
      }
      return new Response('{}', { status: 404 })
    }
    const npm = new NpmSource(network)
    const worker = createRegistry(network)
    expect(await discoverNpmPackages(env, npm, network)).toBe(1)

    const weather = await findPackage(env, 'qua-plugin-weather')
    expect(weather?.owner_id).toBe(DISCOVERY_SYSTEM_ACCOUNT.id)
    expect(weather?.status).toBe('approved')
    expect(weather?.official).toBe(0)
    // Unsafe and non-extension packages are never inserted into the packages table.
    expect(await findPackage(env, 'qua-plugin-unsafe')).toBeNull()
    expect(await findPackage(env, 'qua-plugin-plain')).toBeNull()

    const unsafeFetchesBefore = fetchCounts.get('qua-plugin-unsafe') ?? 0
    const plainFetchesBefore = fetchCounts.get('qua-plugin-plain') ?? 0
    // Second run uses negative cache for unchanged versions.
    expect(await discoverNpmPackages(env, npm, network)).toBe(0)
    expect(fetchCounts.get('qua-plugin-unsafe')).toBe(unsafeFetchesBefore)
    expect(fetchCounts.get('qua-plugin-plain')).toBe(plainFetchesBefore)

    // Without a claim, submitting does NOT transfer ownership from system:npm-discovery.
    expect(
      (await worker.fetch(request('/api/submissions', { name: 'qua-plugin-weather' }), env)).status,
    ).toBe(422)

    // Publisher claims ownership by embedding the claim in a newly published version.
    const claimRes = (await (
      await worker.fetch(request('/api/claims', { name: 'qua-plugin-weather' }), env)
    ).json()) as { claim: string }
    packages.set('qua-plugin-weather', makePkg('qua-plugin-weather', '1.0.1', { claim: claimRes.claim }))
    const claimed = await worker.fetch(request('/api/submissions', { name: 'qua-plugin-weather' }), env)
    expect(claimed.status).toBe(200)
    const owned = await findPackage(env, 'qua-plugin-weather')
    expect(owned?.owner_id).toBe(value.owner.id)
    expect(owned?.official).toBe(0)

    // Setting DISCOVERY_KEYWORD to empty disables discovery.
    env.DISCOVERY_KEYWORD = ''
    packages.set('qua-plugin-disabled', makePkg('qua-plugin-disabled', '1.0.0'))
    expect(await discoverNpmPackages(env, npm, network)).toBe(0)
    expect(await findPackage(env, 'qua-plugin-disabled')).toBeNull()
  })
})
