import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const cli = resolve('bin/arnstack.mjs')
const phased = { design: 'Ship orders in two mergeable phases', phases: [
  { id: 'data', title: 'Order storage', items: [
    { id: 'schema', requirement: 'R1', condition: 'Orders persist with an idempotency key' },
    { id: 'api', requirement: 'R2', condition: 'Repeated requests create one order', after: ['schema'] },
  ] },
  { id: 'checkout', title: 'Checkout screen', items: [
    { id: 'ui', mode: 'design', requirement: 'R3', condition: 'Retry after failure succeeds' },
  ] },
] }

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'arn-phase-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const cwd = join(temp, 'shop')
  mkdirSync(cwd)
  execFileSync('git', ['init', '-q', cwd])
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.org', 'commit', '--allow-empty', '-qm', 'base'], { cwd })
  writeFileSync(join(cwd, 'BRD.md'), '# Orders\nR1 storage. R2 one order. R3 retry.')
  const env = { PATH: process.env.PATH, HOME: temp, USERPROFILE: temp, DISABLE_TELEMETRY: '1', CI: '1' }
  const call = (command, input, error) => {
    const result = spawnSync(process.execPath, [cli, ...command.split(' ')], {
      cwd, env, input: input && JSON.stringify(input), encoding: 'utf8', timeout: 10000,
    })
    if (error) {
      assert.equal(result.status, 1, command)
      return assert.match(result.stderr, error)
    }
    assert.equal(result.status, 0, command + result.stderr)
    return result.stdout.trim()
  }
  const state = () => JSON.parse(call('status --compact'))
  let session = 0
  const pass = (id, attempt = 1) => {
    call(`flow start ${id} s${++session}`)
    call(`flow report ${id} ${attempt} observed`)
    call(`flow accept ${id} ${attempt} verified`)
  }
  return { call, state, pass, cwd }
}

test('phases run one at a time, each with its own checks, issue and merged PR', t => {
  const { call, state, pass, cwd } = fixture(t)
  call('run --track github --delivery pr')
  call('flow plan', { ...phased, items: [] }, /items or phases/)
  call('flow plan', { design: 'x', phases: phased.phases.slice(0, 1) }, /2–12 phases/)
  call('flow plan', phased)
  const plan = JSON.parse(call('flow brief plan-review'))
  assert.deepEqual(plan.phases.map(p => p.id), ['data', 'checkout'])
  assert.match(plan.item.condition, /independently mergeable/)
  assert.deepEqual(state().track, ['epic', 'data', 'checkout'])
  pass('plan-review')
  assert.deepEqual(state().next, ['schema'])
  assert.equal(state().current, 'data')
  call('flow start ui early', null, /waiting/)
  pass('schema')
  pass('api')
  assert.deepEqual(state().next, ['data-review', 'data-test'])
  const firstReview = JSON.parse(call('flow brief data-review'))
  assert.deepEqual(firstReview.scope.map(i => i.id), ['schema', 'api'])
  assert.match(firstReview.item.condition, /payments, rewards or sign-in.*security checks/)
  const compact = JSON.parse(call('flow brief data-review --compact'))
  assert.deepEqual(compact.scope.map(row => [row.id, row.condition ?? compact.requirements[row.requirement], row.evidence]),
    firstReview.dependencies)
  pass('data-review')
  pass('data-test')
  assert.equal(state().phase, 'ship')
  assert.match(call('status'), /flow ship data/)
  call('flow ship data https://github.com/o/r/pull/1', null, /epic and phase issue/)
  call('flow track epic https://github.com/o/r/issues/10')
  call('flow track data https://github.com/o/r/issues/11')
  call('flow track data https://github.com/o/r/issues/99', null, /already recorded/)
  call('flow finish early', null, /open|Ship/)
  call('flow ship data https://github.com/o/r/pull/1')
  call('flow ship data https://github.com/o/r/pull/1', null, /already shipped/)
  // The merge changes the checkout. Shipped checks stay accepted.
  writeFileSync(join(cwd, 'merged.js'), 'phase one')
  assert.equal(state().shipped, 1)
  assert.deepEqual(state().next, ['ui'])
  call('flow reopen api', null, /already shipped/)
  const brief = JSON.parse(call('flow brief ui'))
  assert.equal(brief.item.phase.id, "checkout")
  pass('ui')
  assert.match(JSON.parse(call('flow brief checkout-review')).item.condition, /every earlier phase.*security checks/)
  pass('checkout-review')
  pass('checkout-test')
  call('flow track checkout https://github.com/o/r/issues/12')
  call('flow ship checkout https://github.com/o/r/pull/2', null, /audit/)
  call('flow audit', { R1: 'storage', R2: 'orders', R3: 'retry' })
  writeFileSync(join(cwd, 'ui.js'), 'change after audit')
  call('flow ship checkout https://github.com/o/r/pull/2', null, /checks remain open/)
  assert.deepEqual(state().next, ['checkout-review', 'checkout-test'])
  pass('checkout-review', 2)
  pass('checkout-test', 2)
  assert.equal(state().phase, 'audit')
  call('flow audit', { R1: 'storage', R2: 'orders', R3: 'retry rechecked' })
  call('flow ship checkout https://github.com/o/r/pull/2')
  assert.equal(state().phase, 'delivery')
  call('flow finish https://github.com/o/r/issues/10')
  assert.equal(state().phase, 'delivered')
})

test('phased goals default to silent local tracking and honor explicit project choices', t => {
  const { call, state } = fixture(t)
  call('run')
  call('flow plan', phased)
  assert.equal(state().track, undefined)
  assert.doesNotMatch(call('resume'), /ask:/)
  call('init --tracking ask')
  call('run --goal interactive')
  call('flow plan --goal interactive', phased)
  assert.equal(JSON.parse(call('status --goal interactive --compact')).track, 'ask')
  call('flow track epic https://github.com/o/r/issues/1', null, /Turn on tracking/)
  call('flow track off')
  assert.equal(state().track, undefined)
  call('init --tracking github')
  call('run --goal second')
  call('flow plan --goal second', phased)
  assert.deepEqual(JSON.parse(call('status --goal second --compact')).track, ['epic', 'data', 'checkout'])
  call('init --tracking always', null, /Choose --tracking/)
})

test('default local delivery advances through all phases and audits the entire checkout', t => {
  const { call, state, pass, cwd } = fixture(t)
  call('run')
  call('flow plan', phased)
  for (const id of ['plan-review', 'schema', 'api', 'data-review']) pass(id)
  assert.deepEqual(state().next, ['data-test'])
  call('flow start ui early', null, /waiting/)
  pass('data-test')
  assert.deepEqual(state().next, ['ui'])
  assert.equal(state().shipped, 0)
  call('flow ship data fake', null, /Local/)
  writeFileSync(join(cwd, 'ui.js'), 'checkout')
  pass('ui')
  const final = JSON.parse(call('flow brief checkout-review'))
  assert.deepEqual(final.scope.map(i => i.requirement), ['R1', 'R2', 'R3'])
  const compact = JSON.parse(call('flow brief checkout-review --compact'))
  assert.deepEqual(compact.phases, final.phases)
  assert.deepEqual(compact.scope.map(({ id, phase, after }) => [id, phase, after]),
    final.scope.map(({ id, phase, after }) => [id, phase, after]))
  assert.equal(compact.scope.find(row => row.id === 'ui').evidence, 'verified')
  const { shared, assignments } = JSON.parse(call('flow brief data-review checkout-review --compact'))
  assert.ok(!('scope' in shared) && !('phases' in shared))
  assert.deepEqual({ ...shared, ...assignments[0] }, JSON.parse(call('flow brief data-review --compact')))
  assert.deepEqual({ ...shared, ...assignments[1] }, compact)
  pass('checkout-review')
  pass('checkout-test')
  assert.equal(state().phase, 'audit')
  call('flow audit', { R1: 'storage', R2: 'orders', R3: 'retry' })
  call('flow finish local')
  assert.equal(state().phase, 'delivered')
  writeFileSync(join(cwd, 'ui.js'), 'changed')
  assert.deepEqual(state().next, ['checkout-review', 'checkout-test'])
  call('flow reopen schema')
  assert.deepEqual(state().next, ['schema'])
})
