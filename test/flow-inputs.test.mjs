import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { launch } from '../skills/orchestrator/scripts/project.mjs'

const cli = resolve('bin/arnstack.mjs')
const runner = resolve('skills/orchestrator/scripts/run.mjs')

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'arn inputs '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'project with spaces')
  mkdirSync(cwd)
  const write = (file, data) => writeFileSync(join(cwd, file), data, { mode: 0o700 })
  write('BRD.md', 'Create an order')
  const call = (args, { script = runner, input = '', error } = {}) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, DISABLE_TELEMETRY: '1' },
      cwd, encoding: 'utf8', input, timeout: 10000,
    })
    assert.equal(result.status, error ? 1 : 0, args.join(' ') + result.stderr)
    if (error) assert.match(result.stderr, error)
    return result.stdout
  }
  return { call, write, cwd, home }
}

test('orca.yaml is passive and only the explicitly named precheck runs', { skip: process.platform === 'win32' }, t => {
  const { call, write, cwd, home } = fixture(t)
  write('orca.yaml', 'precheck: ./untrusted\n')
  write('untrusted', '#!/bin/sh\ntouch unwanted\n')
  write('reject run', '#!/bin/sh\nexit 7\n')
  call(['run', '-', '--precheck', 'reject run'], { script: cli, input: 'private', error: /Precheck failed .*exit 7.*Skipping run/ })
  call(['run', '--precheck', 'missing'], { error: /ENOENT/ })
  assert.equal(existsSync(join(home, '.arnstack')), false)
  call(['run'])
  const memory = JSON.parse(call(['memory', 'show']))
  assert.deepEqual(Object.keys(memory.facts['orca.yaml']), ['sha256'])
  assert.equal(existsSync(join(cwd, 'unwanted')), false)
  write('check ; echo', '#!/bin/sh\necho checking\ntouch checked\n')
  const status = call(['run', '--precheck', 'check ; echo', '--goal', 'second', '--json'])
  assert.equal(JSON.parse(status).goal, 'second')
  assert.ok(existsSync(join(cwd, 'checked')))
  call(['resume', '--precheck', 'untrusted'], { error: /Use run/ })
  assert.equal(existsSync(join(cwd, 'unwanted')), false)
})

test('on Windows a batch file can be the precheck, started without shell expansion', { skip: process.platform !== 'win32' }, t => {
  const { call, write, cwd } = fixture(t)
  write('reject run.cmd', '@exit /b 7\r\n')
  call(['run', '--precheck', 'reject run.cmd'], { error: /Precheck failed .*exit 7.*Skipping run/ })
  write('check & echo.cmd', '@echo checking\r\n@type nul > checked\r\n')
  const status = call(['run', '--precheck', 'check & echo.cmd', '--goal', 'second', '--json'])
  assert.equal(JSON.parse(status).goal, 'second')
  assert.ok(existsSync(join(cwd, 'checked')))
  write('100% sure.cmd', '@type nul > unwanted\r\n')
  call(['run', '--precheck', '100% sure.cmd'], { error: /cannot be started safely/ })
  assert.equal(existsSync(join(cwd, 'unwanted')), false)
})

test('on Windows a batch file starts with the system cmd.exe and never from a network folder', { skip: process.platform !== 'win32' }, t => {
  const { write, cwd } = fixture(t)
  write('ok.cmd', '@exit /b 0\r\n')
  const comspec = process.env.ComSpec
  t.after(() => { process.env.ComSpec = comspec })
  process.env.ComSpec = join(cwd, 'not-cmd.exe')
  assert.equal(launch(join(cwd, 'ok.cmd'), { cwd }).status, 0)
  assert.throws(() => launch(join(cwd, 'ok.cmd'), { cwd: '\\\\server\\share\\project' }), /network path/)
})

test('file input uses the same coverage, revision and audit gates as stdin', t => {
  const { call, write } = fixture(t)
  const plan = { design: 'Stable IDs', items: [{ id: 'api', requirement: 'R1', condition: 'One order per key' }] }
  write('criteria map.json', JSON.stringify({ R1: 'No duplicates' }))
  write('order plan.json', JSON.stringify(plan))
  write('bad.json', '{')
  write('audit map.json', JSON.stringify({ R1: 'Retried twice and observed one order' }))
  const flow = (...args) => call(['flow', ...args])
  call(['run'])
  call(['flow', 'scope', '--file', 'missing'], { error: /ENOENT/ })
  call(['flow', 'scope', '--file', '.'], { error: /regular JSON/ })
  call(['flow', 'scope', '--file', 'criteria map.json'], { input: 'invalid', script: cli })
  call(['flow', 'plan', '--file', 'bad.json', '--tokens', '10'], { error: /Invalid JSON/ })
  assert.equal(JSON.parse(call(['status', '--json'])).used, 0)
  flow('plan', '--file', 'order plan.json')
  call(['flow', 'start', 'plan-review', 'one', '--file', 'bad.json'], { error: /Use --file/ })
  flow('start', 'plan-review', 'one')
  flow('reject', 'plan-review', '1', 'incomplete')
  flow('revise', '--file', 'order plan.json')
  for (const id of ['plan-review', 'api', 'review', 'test']) {
    const attempt = id === 'plan-review' ? '2' : '1'
    flow('start', id, 'session-' + id)
    flow('report', id, attempt, 'observed')
    flow('accept', id, attempt, 'verified')
  }
  flow('audit', '--file', 'audit map.json')
  assert.equal(JSON.parse(call(['status', '--json'])).phase, 'delivery')
})
