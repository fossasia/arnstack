import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const cli = resolve('bin/arnstack.mjs')
const spec = { design: 'Keep order IDs stable', items: [
  { id: 'api', requirement: 'R1', condition: 'One order per key' },
  { id: 'ui', mode: 'design', requirement: 'R2', condition: 'Retry on error', after: ['api'] },
] }
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'arn-flow-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const cwd = join(temp, 'new project')
  mkdirSync(cwd)
  const env = { PATH: process.env.PATH, HOME: temp, DISABLE_TELEMETRY: '1', CI: '1' }
  const write = (file, text) => writeFileSync(join(cwd, file), text)
  write('brief.md', '# Order form\nR1 one order. R2 retry. Confidential fixture.')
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
  const state = () => JSON.parse(call('resume --json'))
  const pass = (id, handle, attempt = 1) => {
    call(`flow start ${id} ${handle}`)
    call(`flow report ${id} ${attempt} observed`)
    call(`flow accept ${id} ${attempt} verified`)
  }
  return { call, write, state, pass, temp, cwd }
}

test('BRD through handoff with real Git, recovery, independent checks and stale working tree', t => {
  const { call, pass, state, write, cwd, temp } = fixture(t)
  execFileSync('git', ['init', '-q', cwd])
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org','commit','--allow-empty','-qm','base'], { cwd })
  call('init --mode conductor')
  assert.equal(JSON.parse(call('memory show')).mode, 'orchestrator')
  const first = call('run brief.md')
  assert.ok(first.length < 100 && !first.includes('Confidential'))
  call('run brief.md', null, /exists/)
  call('flow plan', spec)
  call('flow start api a', null, /waiting/)
  pass('plan-review', 'planner')
  assert.deepEqual(state().next, ['api'])
  call('flow start api a')
  assert.equal(state().active[0].handle, 'a')
  call('flow start api b', null, /waiting/)
  call('flow report api 1 ready')
  call('flow report api 1 duplicate', null, /duplicate/)
  call('flow accept api 1 integration-pass')
  assert.equal(JSON.parse(call('flow brief ui')).dependencies[0][2], 'integration-pass')
  pass('ui', 'b')
  call('flow start review a', null, /independent/)
  call('flow finish done', null, /open/)
  pass('review', 'c')
  call('flow start test c', null, /independent/)
  pass('test', 'd')
  assert.equal(state().phase, 'delivery')
  write('checkout.js', 'new behavior')
  assert.deepEqual(state().next, ['review', 'test'])
  call('flow finish stale', null, /open/)
  pass('review', 'e', 2)
  pass('test', 'f', 2)
  write('checkout.js', 'new behavior again')
  assert.deepEqual(state().next, ['review', 'test'])
  pass('review', 'g', 3)
  pass('test', 'h', 3)
  call('flow finish local-handoff')
  assert.equal(state().phase, 'delivered')
  const store = join(temp, '.arnstack/projects')
  assert.ok(!readFileSync(join(store, readdirSync(store)[0], 'run-main.json'), 'utf8').includes('Confidential'))
  write('brief.md', 'changed requirements')
  call('resume', null, /BRD changed/)
})

test('managed briefs cover existing consumers, side effects and UI consistency', t => {
  const { call } = fixture(t)
  call('run brief.md')
  call('flow plan', spec)
  const condition = id => JSON.parse(call('flow brief ' + id)).item.condition
  assert.match(condition('plan-review'), /existing workflows.*UI patterns/)
  assert.match(condition('review'), /side effects.*existing consumers.*component reuse.*interaction patterns/)
  assert.match(condition('test'), /existing workflows.*side effects.*rendered states/)
})

test('budget, retry limit, dependency validation and stale attempts', t => {
  const { call, state } = fixture(t)
  call('run brief.md --budget 100')
  call('flow plan', { ...spec, items: spec.items.slice(1) }, /Dependencies/)
  call('flow plan', { ...spec, items: spec.items.slice(0,1) })
  call('flow start api alpha')
  call('flow reject api 1 failure --tokens 100')
  assert.equal(state().paused, true)
  call('flow start api beta', null, /budget/)
  call('flow budget 200')
  call('flow start api beta')
  call('flow report api 1 stale', null, /Stale/)
  call('flow reject api 2 failure')
  call('flow start api gamma')
  call('flow reject api 3 failure')
  assert.deepEqual(state().blocked, ['api'])
  assert.equal(state().reportedTokens, 100)
})

test('host bridge passes a short instruction and keeps the goal after failure', t => {
  const { call, temp, state } = fixture(t)
  const host = join(temp, 'host')
  writeFileSync(host, '#!/bin/sh\ncat\n', { mode: 0o700 })
  const prompt = call('run brief.md --host ' + host)
  assert.match(prompt, /\$orchestrator/)
  assert.ok(!prompt.includes('Confidential'))
  call('resume --host /usr/bin/false', null, /Host stopped/)
  assert.equal(state().phase, 'plan')
})

test('Guide export plan schedules six assignments in four rounds with two slots', t => {
  const { call, write } = fixture(t)
  const readme = readFileSync('docs/guide.md', 'utf8')
  const [, start, submit, input] = readme.match(/^(arnstack run BRD\.md --goal orders .+)\n(arnstack flow plan --goal orders) <<'JSON'\n([^]*?)\nJSON$/m)
  const expected = readme.match(/^orders · (work|delivery) · .+$/gm)
  write('BRD.md', 'R1 filtered orders. R2 retry. R3 integration.')
  call(start.slice('arnstack '.length))
  call(submit.slice('arnstack '.length), JSON.parse(input))
  const status = () => call('status --goal orders')
  const actual = []
  for (const round of [['plan-review'], ['api', 'ui'], ['integrate'], ['review', 'test']]) {
    actual.push(status())
    for (const id of round) call(`flow start ${id} session-${id} --goal orders`)
    for (const id of round) {
      call(`flow report ${id} 1 observed --goal orders`)
      call(`flow accept ${id} 1 verified --goal orders`)
    }
  }
  actual.push(status())
  assert.deepEqual(actual, expected)
  assert.match(call('flow finish local-handoff --goal orders'), /delivered/)
})

test('uncertain launch survives resume, holds its slot and reconnects only to its owner', t => {
  const { call, state } = fixture(t)
  call('run brief.md --parallel 1')
  call('flow plan', { ...spec, items: spec.items.slice(0, 1) })
  const start = JSON.parse(call('flow reserve api --provider codex --workspace isolated --model demo --compact'))
  assert.ok(start.active[0].request)
  assert.equal(start.items, undefined)
  call('flow lost api 1 timeout')
  assert.deepEqual(state().reconcile, ['api'])
  call('flow reserve api', null, /waiting/)
  call('flow reject api 1 retry', null, /Invalid/)
  call('flow attach api 1 host-A')
  call('flow lost api 1 disconnected')
  call('flow attach api 1 host-B', null, /original/)
  call('flow attach api 1 host-A')
  call('flow report api 1 passing')
  call('flow accept api 1 checked')
  const { history } = JSON.parse(call('flow history api'))
  assert.equal(history[0].request, start.active[0].request)
  assert.equal(history[0].workspace, 'isolated')
  assert.equal(history[0].provider, 'codex')
  assert.equal(history[0].model, 'demo')
  assert.equal(history.at(-1).note, 'checked')
  assert.ok(!JSON.parse(call('flow brief api')).item.history)
})

test('launch breaker survives resume and does not spend the implementation retry allowance', t => {
  const { call, state } = fixture(t)
  call('run brief.md')
  call('flow plan', { ...spec, items: spec.items.slice(0,1) })
  for (const n of [1, 2, 3]) {
    call('flow reserve api')
    call('flow failed api ' + n + ' unavailable --tokens 5')
    call('flow reserve api', null, /waiting/)
    if (n < 3) call('flow retry api ' + n + ' repaired')
  }
  assert.equal(state().items[0].status, 'halted')
  call('flow retry api 3 retry', null, /Invalid/)
  call('flow reset api 3 user-approved')
  call('flow reserve api')
  call('flow attach api 3 stale', null, /Stale/)
  call('flow attach api 4 live')
  call('flow reject api 4 broken')
  assert.equal(state().items[0].failures, 1)
  assert.equal(state().items[0].launchFailures, 0)
  assert.equal(state().used, 15)
})

test('decision gates preserve the first answer, other gates, dependencies and unrelated work', t => {
  const { call, pass, state } = fixture(t)
  call('run brief.md')
  call('flow plan', spec)
  call('flow ask ui color Which-color')
  call('flow ask ui size Which-size')
  call('flow answer ui color red')
  call('flow answer ui color red')
  call('flow answer ui color blue', null, /Conflicting/)
  assert.deepEqual(state().questions, ['ui/size'])
  call('flow answer ui size small')
  assert.deepEqual(state().next, ['plan-review'])
  pass('plan-review', 'planner')
  call('flow ask ui theme Which-theme')
  pass('api', 'author')
  assert.deepEqual(state().next, [])
  call('flow answer ui theme dark')
  call('flow start ui another')
  call('flow ask ui font Which-font')
  call('flow report ui 1 ready', null, /pending/)
  call('flow answer ui font mono')
  call('flow report ui 1 ready')
  call('flow accept ui 1 proof')
  call('flow answer ui font mono')
  assert.deepEqual(state().next, ['review','test'])
})

test('scoped delegation shares slots, decisions, cancellation and usage with the root goal', t => {
  const { call, pass, state } = fixture(t)
  const lead = { id: 'orders', mode: 'team-lead', requirement: 'R1', condition: 'Define API' }
  const children = spec.items.map(i => ({ ...i, lead: 'orders', after: [] }))
  call('run brief.md --parallel 2 --budget 100')
  call('flow plan', { ...spec, items: children }, /earlier team-lead/)
  call('flow plan', { ...spec, items: [lead, ...children] })
  assert.equal(JSON.parse(call('flow brief plan-review')).scope.length, 3)
  pass('plan-review', 'reviewer')
  call('flow start orders lead')
  assert.deepEqual(state().next, [])
  call('flow delegate orders 1 contract-v1 --tokens 5')
  assert.equal(JSON.parse(call('flow brief ui')).item.scope, 'contract-v1')
  call('flow reserve api')
  call('flow reserve ui', null, /waiting/)
  call('flow cancel orders 1 stopped', null, /downstream/)
  call('flow cancel api 1 confirmed-stopped --tokens 35')
  assert.deepEqual(state().next, ['ui'])
  call('flow start ui designer')
  call('flow report ui 1 proof --tokens 60')
  call('flow accept ui 1 verified')
  assert.equal(state().used, 100)
  call('flow reset api 1 authorized')
  call('flow reserve api', null, /budget/)
  call('flow budget 200')
  call('flow failed orders 1 exited')
  assert.deepEqual(state().blocked, ['orders'])
  call('flow retry orders 1 host-restored')
  assert.deepEqual(state().next, ['orders'])
  assert.equal(state().items.find(i => i.id === 'ui').status, 'queued')
})

test('single-slot lead hands off scope and a changed checkout cannot inherit reserved checks', t => {
  const { call, state, pass, write } = fixture(t)
  call('run brief.md --parallel 1')
  call('flow plan', { ...spec, items: [
    { id: 'lead', mode: 'team-lead', requirement: 'R1', condition: 'Specify API' },
    { ...spec.items[0], lead: 'lead' },
  ] })
  pass('plan-review', 'planner')
  pass('lead', 'lead-session')
  assert.equal(JSON.parse(call('flow brief api')).item.scope, 'verified')
  pass('api', 'author')
  call('flow reserve review')
  call('flow attach review 1 author', null, /independent/)
  write('changed.txt', 'new checkout')
  call('flow attach review 1 reviewer', null, /Stale/)
  call('flow cancel review 1 confirmed')
  call('flow reset review 1 approved')
  assert.deepEqual(state().next, ['review'])
  call('flow reserve review')
  call('flow attach review 2 fresh')
  call('flow report review 2 defect')
  call('flow reject review 2 unmet')
  assert.equal(JSON.parse(call('flow history review')).history.at(-1).failure, 'verification')
})

test('recovery history is readable after BRD drift but new work stays blocked', t => {
  const { call, write } = fixture(t)
  call('run brief.md')
  call('flow plan', { ...spec, items: spec.items.slice(0, 1) })
  call('flow reserve api')
  write('brief.md', 'new requirement')
  call('flow lost api 1 timeout')
  call('flow attach api 1 wrong', null, /BRD changed/)
  call('flow failed api 1 confirmed --tokens 15')
  const event = JSON.parse(call('flow history api')).history.at(-1)
  assert.equal(event.failure, 'launch')
  assert.equal(event.tokens, 15)
  call('flow retry api 1 fixed', null, /BRD changed/)
})

test('a simulated host crash after reservation cannot start a duplicate on resume', t => {
  const { call, state, temp } = fixture(t)
  const host = join(temp, 'host.cjs')
  call('run brief.md')
  call('flow plan', { ...spec, items: spec.items.slice(0, 1) })
  writeFileSync(host, `#!/usr/bin/env node
const { execFileSync } = require('node:child_process')
const run = (...args) => JSON.parse(execFileSync(process.execPath,
  [${JSON.stringify(cli)}, ...args, '--compact'], { encoding: 'utf8' }))
const current = run('resume')
if (current.next.includes('api')) {
  run('flow', 'reserve', 'api')
  process.exit(1)
}
const original = current.active[0]
if (original.id !== 'api' || !original.request) process.exit(2)
run('flow', 'attach', 'api', String(original.attempt), 'recovered')
`, { mode: 0o700 })
  call('resume --host ' + host, null, /Host stopped/)
  const request = state().active[0].request
  const resumed = JSON.parse(call('resume --host ' + host + ' --compact'))
  assert.equal(resumed.active[0].request, request)
  assert.equal(resumed.active[0].attempt, 1)
  assert.equal(resumed.active[0].handle, 'recovered')
  assert.ok(!resumed.items)
})

test('run defaults to BRD.md only when it exists in the current directory', t => {
  const { call, write, state } = fixture(t)
  call('run', null, /No BRD.md/)
  write('BRD.md', 'Default brief')
  call('run --parallel 1')
  assert.match(state().brd, /BRD\.md$/)
  assert.equal(state().parallel, 1)
})

test('flow brief surfaces project rules and non-arnstack local skills to sub-agents', t => {
  const { call, write, cwd } = fixture(t)
  mkdirSync(join(cwd, '.claude/rules'), { recursive: true })
  mkdirSync(join(cwd, '.agents/skills/review'), { recursive: true })
  write('CLAUDE.md', '# Repo conventions\nUse strict mode.\n')
  write('.claude/rules/api.md', 'Return JSON errors.\n')
  write('.agents/skills/review/SKILL.md', '# Custom Repo Review\n')

  call('run brief.md')
  call('flow plan', spec)
  const brief = JSON.parse(call('flow brief api'))
  assert.deepEqual(brief.projectRules, ['.claude/rules/api.md', 'CLAUDE.md'])
  assert.deepEqual(brief.projectSkills, [{ name: 'review', path: '.agents/skills/review/SKILL.md' }])
})

test('routing tiers, cached tokens and per-tier usage are recorded and reported', t => {
  const { call, state, pass } = fixture(t)
  call('run brief.md --budget 1000')
  call('flow plan', spec)
  const routing = id => JSON.parse(call('flow brief ' + id)).routing
  assert.equal(routing('plan-review').tier, 'strongest')
  assert.equal(routing('api').tier, 'standard')
  assert.equal(routing('test').tier, 'fast')
  pass('plan-review', 'reviewer-1')
  call('flow reserve api --tier bogus', null, /--tier/)
  call('flow reserve api --tier fast')
  assert.equal(routing('api').tier, 'fast')
  call('flow attach api 1 alpha')
  call('flow report api 1 observed --tokens 100 --cached-tokens 40')
  call('flow accept api 1 verified')
  call('flow brief api --cached-tokens 5', null, /Supply one item/)
  const s = state()
  assert.equal(s.reportedTokens, 100)
  assert.equal(s.cachedTokens, 40)
  assert.deepEqual(s.usageByTier.fast, { tokens: 100, cachedTokens: 40, attempts: 1 })
  call('flow start ui beta')
  call('flow reject ui 1 x --cached-tokens 5', null, /--tokens/)
})
