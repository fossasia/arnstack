import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import pkg from '../package.json' with { type: 'json' }

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'arnstack-update-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const run = (args, env = {}) => {
    const mock = `
      Object.defineProperty(process.stderr, 'isTTY', { value: true })
      globalThis.fetch = async url => {
        console.error('lookup', url)
        if (!process.env.LATEST) throw Error('offline')
        return Response.json({ version: process.env.LATEST })
      }`
    return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
      resolve('bin/arnstack.mjs'), ...args], {
      cwd: home,
      encoding: 'utf8',
      env: {
        HOME: home,
        USERPROFILE: home,
        PATH: process.env.PATH,
        ...env,
      },
    })
  }
  return { home, run }
}

test('version flags print the package version without installing skills or hooks', t => {
  const { home, run } = fixture(t)
  for (const flag of ['--version', '-v']) {
    const result = run([flag], { NO_UPDATE_NOTIFIER: '1' })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, pkg.version + '\n')
    assert.equal(result.stderr, '')
    assert.ok(!existsSync(join(home, '.agents')))
    assert.ok(!existsSync(join(home, '.arnstack')))
  }
})

test('one lookup reminds on every interactive command without changing stdout', t => {
  const { home, run } = fixture(t)
  const first = run(['--help'], { LATEST: '999.10.0' })
  assert.match(first.stderr, /lookup https:\/\/registry.npmjs.org\/arnstack\/latest/)
  assert.match(first.stderr, /999\.10\.0/)
  for (const args of [['--version'], ['--list']]) {
    const result = run(args)
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /lookup/)
    assert.match(result.stderr, /npm install -g arnstack@latest/)
    assert.equal(result.stdout, run(args, { CI: '1' }).stdout)
  }
  writeFileSync(join(home, '.cache/arnstack/update.json'), JSON.stringify({ expires: 0, version: '999.10.0' }))
  const offline = run(['-v'])
  assert.match(offline.stderr, /lookup/)
  assert.match(offline.stderr, /999\.10\.0/)
  assert.doesNotMatch(run(['-v']).stderr, /lookup/)
  assert.equal(run(['--help'], { CI: '1' }).stderr, '')
  assert.equal(run(['--help'], { NO_UPDATE_NOTIFIER: '1' }).stderr, '')
})

test('offline, current, older and invalid releases leave version output alone', t => {
  for (const LATEST of ['', pkg.version, '0.0.1', 'invalid']) {
    const { run } = fixture(t)
    const result = run(['--version'], { LATEST })
    assert.equal(result.status, 0)
    assert.equal(result.stdout, pkg.version + '\n')
    assert.equal(result.stderr, 'lookup https://registry.npmjs.org/arnstack/latest\n')
  }
})
