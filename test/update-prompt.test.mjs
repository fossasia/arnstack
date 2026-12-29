import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import test from 'node:test'
import pkg from '../package.json' with { type: 'json' }

const latest = '999.10.0'
const mock = `
  Object.defineProperty(process.stderr, 'isTTY', { value: true })
  if (process.env.TTY_IN) Object.defineProperty(process.stdin, 'isTTY', { value: true })
  if (process.env.TTY_OUT) Object.defineProperty(process.stdout, 'isTTY', { value: true })
  globalThis.fetch = async url => {
    console.error('lookup', url)
    return Response.json({ version: process.env.LATEST })
  }`

function fixture(t, { global = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'arnstack-update-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'project')
  mkdirSync(cwd)
  const pkgDir = global ? join(home, 'lib/node_modules/arnstack') : resolve('.')
  if (global) {
    mkdirSync(pkgDir, { recursive: true })
    copyFileSync('package.json', join(pkgDir, 'package.json'))
    cpSync('bin', join(pkgDir, 'bin'), { recursive: true })
    for (const dir of ['skills', 'node_modules']) symlinkSync(resolve(dir), join(pkgDir, dir), 'junction')
  }
  // Never let an affirmative response in a test run the system installer.
  writeFileSync(join(home, 'npm'), `#!/usr/bin/env node
    const fs = require('node:fs')
    const root = process.env.HOME + '/lib/node_modules'
    const args = process.argv.slice(2).join(' ')
    if (args === 'root -g') return console.log(root)
    fs.appendFileSync(process.env.HOME + '/npm.log', args + '\\n')
    if (process.env.FAIL_NPM) process.exit(1)
    const path = root + '/arnstack/package.json'
    fs.writeFileSync(path, JSON.stringify({ ...require(path), version: process.env.LATEST }))
    console.log('npm output')
  `, { mode: 0o755 })
  if (process.platform === 'win32') writeFileSync(join(home, 'npm.cmd'), '@node "%~dp0npm" %*\r\n')
  const run = (args, input, env = {}) => {
    return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
      join(pkgDir, 'bin/arnstack.mjs'), ...args], {
      cwd, encoding: 'utf8', input, timeout: 10000,
      env: {
        HOME: home, USERPROFILE: home, NPM_CONFIG_PREFIX: home, PATH: home + delimiter + process.env.PATH,
        DISABLE_TELEMETRY: '1', TTY_IN: '1', TTY_OUT: '1', LATEST: latest, ...env,
      },
    })
  }
  return { home, cwd, run, log: join(home, 'npm.log') }
}

test('declining or pressing Enter continues and asks again on the next command', t => {
  const { run, log } = fixture(t)
  const bare = run([], 'n\n')
  assert.equal(bare.status, 0, bare.stderr)
  assert.match(bare.stderr, /Update the global CLI now\? \[y\/N\]/)
  assert.match(bare.stdout, /Installed .*\(global\)/)
  for (const input of ['\n', 'maybe\n', '']) {
    const result = run(['--version'], input)
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /lookup/)
    assert.match(result.stderr, /999\.10\.0/)
    assert.match(result.stderr, /Update the global CLI now\? \[y\/N\]/)
    assert.equal(result.stdout, pkg.version + '\n')
    assert.ok(!existsSync(log))
  }
})

test('accepting runs the requested command once with the upgraded CLI', t => {
  const { home, run, log } = fixture(t)
  const result = run(['--version'], 'YES\n')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(log, 'utf8'), `install -g arnstack@${latest}\n`)
  assert.equal(result.stdout, latest + '\n')
  assert.match(result.stderr, /Updated Arnstack to 999\.10\.0/)
  assert.ok(!existsSync(join(home, '.agents')))
  assert.doesNotMatch(run(['-v']).stderr, /Update the global CLI/)
})

test('the updated CLI preserves arguments and the command exit status', t => {
  const { run } = fixture(t)
  const result = run(['run', 'missing brief.md'], 'y\n')
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Updated Arnstack/)
  assert.match(result.stderr, /missing brief\.md/)
})

test('a failed update reports the manual command and still runs the original command', t => {
  const { run, log } = fixture(t)
  const result = run(['--version'], 'y\n', { FAIL_NPM: '1' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(log, 'utf8'), `install -g arnstack@${latest}\n`)
  assert.match(result.stderr, /update failed/i)
  assert.match(result.stderr, /npm install -g arnstack@latest/)
  assert.equal(result.stdout, pkg.version + '\n')
})

test('a launch receipt never waits for a global update decision', t => {
  const { cwd, run, log } = fixture(t)
  writeFileSync(join(cwd, 'BRD.md'), 'R1 place order')
  writeFileSync(join(cwd, 'plan.json'), JSON.stringify({ design: 'Orders', items: [
    { id: 'api', requirement: 'R1', condition: 'Place order' },
  ] }))
  for (const args of [['run', '--compact'], ['flow', 'plan', '--file', 'plan.json', '--compact']]) {
    const setup = run(args)
    assert.equal(setup.status, 0, setup.stderr)
  }
  const result = run(['flow', 'reserve', 'plan-review', '--receipt'], 'y\n')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /update available/)
  assert.doesNotMatch(result.stderr, /\[y\/N\]/)
  assert.ok(!existsSync(log))
  assert.equal(JSON.parse(result.stdout).id, 'plan-review')
})

test('automation, pipes and a checkout never update a global install', t => {
  const { run, log } = fixture(t)
  for (const [args, env] of [
    [['-v'], { TTY_IN: '' }], [['-v'], { TTY_OUT: '' }],
    [['--help'], { CI: '1' }], [['--help'], { NO_UPDATE_NOTIFIER: '1' }],
    [['--list', '--yes']], [['--list', '-y']], [['--list', '-gy']], [['-ly']], [['install', '--dry-run', '--no-memory']],
  ]) {
    const result = run(args, 'y\n', env)
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /\[y\/N\]/)
    assert.ok(!existsSync(log))
  }
  const local = fixture(t, { global: false })
  const result = local.run(['--version'], 'y\n')
  assert.match(result.stderr, /999\.10\.0/)
  assert.match(result.stderr, /npm install -g arnstack@latest/)
  assert.doesNotMatch(result.stderr, /\[y\/N\]/)
  assert.ok(!existsSync(local.log))
})
