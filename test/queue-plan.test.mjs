import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ancestors, loadQueue, parseQueue } from '../bin/queue/plan.mjs'
import { verdict } from '../bin/queue/scheduler.mjs'
import { summary } from '../bin/queue/dashboard.mjs'

const defaults = { version: 1, tests: [['node', '--test']] }
const task = { id: 'a', prompt: 'fix ordering' }
const queue = (tasks, options) => parseQueue(JSON.stringify({ ...defaults, tasks, ...options }), true)

test('the queue permits forward references, preserves ties and composes a diamond once', () => {
  const plan = parseQueue(`
version: 1
tests: [[node, --test]]
provider: claude
retries: 2
tasks:
  - { id: join, prompt: integrate, after: [left, right], retries: 0, provider: codex }
  - { id: right, prompt: endpoint, after: [base], tests: [[node, check.mjs]] }
  - { id: base, prompt: contract, priority: 99 }
  - { id: left, prompt: client, after: [base] }
`)
  assert.deepEqual(ancestors(plan.items, plan.items[0].after).map(i => i.id), ['base', 'left', 'right'])
  assert.equal(plan.parallel, 2)
  assert.equal(plan.items[0].retries, 0)
  assert.equal(plan.items[1].retries, 2)
  assert.equal(plan.items[0].provider, 'codex')
  assert.equal(plan.items[1].provider, 'claude')
  assert.deepEqual(plan.items[1].tests, [['node', 'check.mjs']])
  assert.deepEqual(plan.items[0].tests, defaults.tests)
  assert.equal(queue([task]).items[0].priority, 0)
})

test('unknown fields, provider flags, unsafe commands, secrets, cycles and out-of-range values fail before launch', () => {
  for (const fields of [
    { version: 2 }, { push: true }, { approve: true }, { parallel: 0 }, { parallel: 9 },
    { parallel: '2' }, { retries: -1 }, { retries: 4 }, { timeoutMs: 25 }, { maxOutputBytes: 0 },
    { maxWorktreeBytes: 1023 }, { maxWorktreeBytes: 536870913 },
    { provider: 'other' }, { reviewer: null }, { tests: [] }, { tests: ['node --test'] },
    { tests: [['./node']] }, { tests: [['node', 'token=hidden']] }, { tests: undefined },
  ]) assert.throws(() => queue([task], fields), JSON.stringify(fields))
  for (const fields of [
    { id: '../x' }, { prompt: ' ' }, { priority: 101 }, { after: ['a'] }, { after: ['x'] },
    { prompt: 'Bearer abcdefghijklmnopqrst' }, { prompt: 'hidden\u202e' }, { shell: true },
    { after: ['a', 'a'] }, { args: ['--dangerously-skip-permissions'] },
  ]) assert.throws(() => queue([{ ...task, ...fields }]))
  assert.throws(() => queue([task, task]), /unique/)
  assert.throws(() => queue([{ ...task, after: ['b'] }, { ...task, id: 'b', after: ['a'] }]), /cycle/)
  assert.throws(() => queue([]))
})

test('validation rejects ambiguous YAML, duplicate JSON keys and oversized or linked files', t => {
  for (const tasks of [
    '[{id: a, prompt: one, prompt: two}]', '[{id: a, prompt: !custom two}]',
    '[{id: a, prompt: &p q}, {id: b, prompt: *p}]', '[]\n---\nversion: 1',
  ]) assert.throws(() => parseQueue('version: 1\ntests: [[node]]\ntasks: ' + tasks), /Invalid YAML/)
  assert.throws(() => parseQueue('{"version":1,"version":1}', true), /Invalid YAML/)
  const dir = mkdtempSync(join(tmpdir(), 'queue-plan-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'plan.json')
  writeFileSync(file, 'version: 1')
  assert.throws(() => loadQueue(file, dir, 'HEAD'), /Invalid YAML/)
  writeFileSync(file, ' '.repeat(262145))
  assert.throws(() => loadQueue(file, dir, 'HEAD'), /regular queue/)
  if (process.platform !== 'win32') {
    symlinkSync(file, file + '.link')
    assert.throws(() => loadQueue(file + '.link', dir, 'HEAD'), /regular queue/)
  }
})

test('a verdict must be a single unambiguous decision with evidence', () => {
  for (const answer of ['approve', 'null', '{}', '{"verdict":"approve","reason":" "}',
    '{"verdict":"reject","verdict":"approve","reason":"x"}', '{"verdict":"approve","reason":"x","push":true}']) {
    assert.throws(() => verdict(answer), /valid decision/)
  }
  for (const reason of ['\0', '\u202e', '\x1b[2J', '\u200b', 'ok' + ' '.repeat(1100)]) {
    assert.throws(() => verdict(JSON.stringify({ verdict: 'approve', reason })))
  }
  assert.deepEqual(verdict('{"verdict":"reject","reason":"Missing coverage"}'), { verdict: 'reject', reason: 'Missing coverage' })
})

test('dashboard exposes review ownership and counts and strips terminal controls', () => {
  const text = summary({
    runId: 'id', status: 'running', used: 23, unknownUsage: 1, items: [
      { ...task, provider: 'codex', reviewer: 'claude', stage: 'review', status: 'running', attempt: 1 },
      { ...task, id: 'b', provider: 'codex', status: 'failed', attempt: 1, error: '\x1b[2Jhidden\nline' },
    ],
  })
  assert.match(text, /review\s+claude/)
  assert.match(text, /1 failed/)
  assert.doesNotMatch(text, /\x1b/)
  assert.match(text, /hidden line/)
})
