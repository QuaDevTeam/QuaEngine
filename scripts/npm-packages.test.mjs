/* eslint-disable test/no-import-node-test -- The publishing workflow checks the CLI with Node before publishing. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Only these two executables are on PATH. No registry or credentials are used.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qua-publish-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const pkg = { name: '@quajs/test', version: '0.2.1', path: dir }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  writeFileSync(join(dir, 'pnpm'), `#!/bin/sh
echo "pnpm $*" >> "$LOG"
case "$1" in
  list) echo "$LIST" ;;
  turbo) exit 0 ;;
  -C) : > "$6/fixture.tgz"; printf '{"name":"@quajs/test","version":"%s","filename":"%s/fixture.tgz"}\\n' "$VERSION" "$6" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 })
  writeFileSync(join(dir, 'npm'), `#!/bin/sh
echo "npm $*" >> "$LOG"
case "$1" in
  view) echo "$EXISTING" ;;
  pack|publish) exit 0 ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 })
  const log = join(dir, 'calls')
  return (existing, args, version = pkg.version) => {
    writeFileSync(log, '')
    // pnpm receives its fresh --pack-destination as the sixth argument.
    execFileSync(process.execPath, ['--experimental-strip-types', fileURLToPath(new URL('./npm-packages.ts', import.meta.url)), 'publish', ...args], {
      env: { PATH: dir, LOG: log, LIST: JSON.stringify([pkg]), VERSION: version, EXISTING: existing ? pkg.version : '' },
      stdio: 'pipe',
    })
    return readFileSync(log, 'utf8')
  }
}

test('publish dry runs build and validate new and immutable versions without publishing', (t) => {
  const run = fixture(t)
  for (const existing of [true, false]) {
    const calls = run(existing, ['--trusted-publisher', '--dry-run'])
    assert.match(calls, /pnpm turbo build .*@quajs\/test/u)
    assert.match(calls, /pnpm -C .* pack --json/u)
    assert.match(calls, existing ? /npm pack .* --dry-run/u : /npm publish .* --dry-run/u)
    assert.doesNotMatch(calls, /--provenance/u)
    if (existing)
      assert.doesNotMatch(calls, /npm publish/u)
  }
  assert.throws(() => run(false, ['--dry-run'], '9.0.0'), /Unexpected tarball/u)
})

test('real publish skips immutable versions and requests provenance for new ones', (t) => {
  const run = fixture(t)
  assert.doesNotMatch(run(true, []), /npm publish| pack --json/u)
  const calls = run(false, ['--provenance', '--no-build'])
  assert.match(calls, /npm publish .* --provenance/u)
  assert.doesNotMatch(calls, /--dry-run|turbo build/u)
})
