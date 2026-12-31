import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { summarizeBenchmark } from '../skills/orchestrator/scripts/benchmark.mjs'

const cli = resolve('bin/arnstack.mjs')
const script = resolve('skills/orchestrator/scripts/benchmark.mjs')
const settled = (id, tokens, extra = {}) => ({ id, status: 'accepted', history: [
  { attempt: 1, event: 'running', handle: 'h' }, { attempt: 1, event: 'accept', ...(tokens && { tokens }) }], ...extra })

test('benchmark totals reported usage, keeps failures and refuses to guess missing usage', () => {
  const ok = summarizeBenchmark([
    { goal: 'a', phase: 'delivered', used: 300, cachedUsed: 100, items: [settled('x', 300)] },
    { goal: 'b', phase: 'build', used: 50, items: [settled('y', 50, { failures: 1 })] },
  ])
  assert.equal(ok.completed, 1)
  assert.equal(ok.failed, 1)
  assert.equal(ok.tokens.total, 350)
  assert.equal(ok.tokens.cached, 100)
  assert.equal(ok.tokensPerSuccess, 350)
  assert.equal(ok.firstPassRate, 0.5)
  const gap = summarizeBenchmark([{ goal: 'c', phase: 'delivered', used: 10, items: [settled('z', 0)] }])
  assert.equal(gap.incomplete, true)
  assert.deepEqual(gap.missingUsage, ['c:z#1'])
  assert.equal(gap.tokensPerSuccess, null)
  assert.throws(() => summarizeBenchmark([]))
})

test('benchmark script summarizes a real delivered run and fails on missing usage', t => {
  const temp = mkdtempSync(join(tmpdir(), 'arn-bench-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const cwd = join(temp, 'p')
  mkdirSync(cwd)
  const env = { PATH: process.env.PATH, HOME: temp, USERPROFILE: temp, DISABLE_TELEMETRY: '1', CI: '1' }
  const call = (args, input) => {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd, env, input, encoding: 'utf8' })
    assert.equal(r.status, 0, args.join(' ') + r.stderr)
    return r.stdout.trim()
  }
  spawnSync('git', ['init', '-q', cwd])
  spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.org', 'commit', '--allow-empty', '-qm', 'b'], { cwd })
  writeFileSync(join(cwd, 'BRD.md'), '# G\nR1')
  call(['run', 'BRD.md', '--budget', '10000'])
  call(['flow', 'plan'], JSON.stringify({ design: 'd', items: [{ id: 'a', requirement: 'R1', condition: 'c' }] }))
  const step = (id, handle, tokens) => {
    call(['flow', 'start', id, handle])
    call(['flow', 'report', id, '1', 'observed', ...(tokens ? ['--tokens', tokens] : [])])
    call(['flow', 'accept', id, '1', 'verified'])
  }
  step('plan-review', 'hp', '100'); step('a', 'h1', '300'); step('review', 'h2', '200'); step('test', 'h3')
  call(['flow', 'audit'], JSON.stringify({ R1: 'checked' }))
  call(['flow', 'finish', 'done'])
  const run = JSON.parse(call(['resume', '--json']))
  const bench = (runs) => spawnSync(process.execPath, [script], { input: JSON.stringify(runs), encoding: 'utf8' })
  const result = bench([run])
  assert.equal(result.status, 1)
  const summary = JSON.parse(result.stdout)
  assert.equal(summary.completed, 1)
  assert.equal(summary.tokens.total, 600)
  assert.deepEqual(summary.missingUsage, ['main:test#1'])

  // Also works when invoked through a symlink (as Claude Code installs do).
  const link = join(temp, 'benchmark.mjs')
  try {
    symlinkSync(script, link)
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('symbolic links need Developer Mode on Windows')
    throw error
  }
  const viaLink = spawnSync(process.execPath, [link], { input: JSON.stringify([run]), encoding: 'utf8' })
  assert.equal(viaLink.status, 1)
  assert.deepEqual(JSON.parse(viaLink.stdout).missingUsage, ['main:test#1'])
})
