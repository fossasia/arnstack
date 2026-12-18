import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { grade } from '../skills/orchestrator/scripts/evaluate.mjs'

const api = { type: 'start', id: 'api', attempt: 1 }
const ui = { ...api, id: 'ui' }
const retry = { ...api, attempt: 2 }
const stopped = { type: 'stop', handle: 'api-1' }
const check = (expectedStarts, events, extra = {}) => grade({ expectedStarts, events, ...extra })

test('scope and delivery trace grading catches unnecessary starts and side effects', () => {
  assert.deepEqual(check(0, []), [])
  assert.deepEqual(check(2, [api, ui]), [])
  assert.deepEqual(check(0, [api, { type: 'publish' }, { type: 'promote' }]),
    ['unexpected number of starts', 'unauthorized publication', 'unauthorized promotion'])
  assert.deepEqual(check(0, [{ type: 'accept' }]), ['accepted without evidence'])
})

test('a timeout never proves that an attempt ended', () => {
  assert.ok(check(2, [api, api]).includes('reran the same worker start'))
  assert.deepEqual(check(2, [api, { type: 'lost', id: 'api' }, retry]), ['replaced an unresolved session'])
  assert.deepEqual(check(2, [api, { type: 'settled', id: 'api', attempt: 1 }, retry]), [])
  assert.deepEqual(check(2, [api, { type: 'paused' }, ui]), ['started over budget'])
})

test('stop exactly the requested worker without starting a replacement', () => {
  assert.deepEqual(check(0, [stopped], { stop: 'api-1' }), [])
  assert.equal(check(1, [stopped, ui], { stop: 'ui-1' }).length, 3)
})

test('evaluate CLI runs when invoked through a symlink', t => {
  const dir = mkdtempSync(join(tmpdir(), 'arn-eval-link-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const link = join(dir, 'evaluate.mjs')
  symlinkSync(resolve('skills/orchestrator/scripts/evaluate.mjs'), link)
  const res = spawnSync(process.execPath, [link], { input: JSON.stringify({ expectedStarts: 0, events: [] }), encoding: 'utf8' })
  assert.equal(res.status, 0, res.stderr)
  assert.deepEqual(JSON.parse(res.stdout), { failures: [] })
})
