import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { example, runDemo, setupDemo } from '../docs/queue-demo.mjs'

const posix = { skip: process.platform === 'win32' }
function fixture(t) {
  const demo = setupDemo()
  t.after(demo.dispose)
  const file = join(demo.home, 'backlog.json')
  const save = config => writeFileSync(file, JSON.stringify(config))
  const config = parse(readFileSync(example, 'utf8'))
  const fail = (...args) => {
    const result = demo.queue(...args)
    assert.equal(result.status, 1, result.error?.message || result.stderr || result.stdout)
    return result
  }
  const failedRun = () => {
    save(config)
    const { approval } = demo.run('plan', file)
    const { stdout, stderr } = fail('run', file, '--approve', approval)
    assert.ok(stdout, stderr)
    const result = JSON.parse(stdout)
    assert.equal(result.status, 'failed')
    return result.items
  }
  return { ...demo, file, config, save, fail, failedRun }
}

test('offline demo builds, verifies and reviews a diamond, exports the recorded tip and gates cleanup', posix, t => {
  const demo = fixture(t)
  const { items, dir, runId } = runDemo(demo)
  const status = demo.run('status', runId)
  assert.equal(status.status, 'completed')
  assert.equal(status.unknownUsage, 8)
  assert.equal(demo.run('list')[0].runId, runId)
  assert.deepEqual(status.items.map(i => i.commit), items.map(i => i.commit))
  assert.equal(new Set(items.map(i => i.cwd)).size, items.length)
  assert.equal(new Set(items.map(i => i.branch)).size, items.length)
  for (const task of items) {
    assert.equal(task.attempt, 1)
    assert.notEqual(task.provider, task.reviewer)
    assert.deepEqual(task.history.filter(h => h.event === 'spawn').map(h => h.stage), ['build', 'test', 'review'])
    assert.ok(task.history.some(h => h.event === 'test' && h.exit === 0))
    assert.ok(task.history.some(h => h.event === 'review' && h.verdict === 'approve'))
    assert.equal(demo.command('-C', task.cwd, 'rev-parse', 'HEAD'), task.commit)
    assert.equal(demo.command('-C', task.cwd, 'remote'), '')
    assert.ok(existsSync(join(task.cwd, 'positive.mjs')))
  }
  const byId = id => items.find(i => i.id === id)
  assert.ok(!existsSync(join(byId('offset').cwd, 'limit.mjs')))
  assert.ok(!existsSync(join(byId('limit').cwd, 'offset.mjs')))
  const leaf = byId('paginate')
  demo.fail('cleanup', runId)
  demo.fail('cleanup', runId, '--confirm', 'wrong')
  assert.ok(existsSync(leaf.cwd))
  demo.run('cleanup', runId, '--confirm', runId)
  for (const task of items) assert.ok(!existsSync(task.cwd))
  demo.command('fetch', '--quiet', '--no-tags', '--no-recurse-submodules',
    join(dir, 'repo.git'), 'refs/heads/' + leaf.branch)
  assert.equal(demo.command('rev-parse', 'FETCH_HEAD'), leaf.commit)
  assert.equal(demo.command('diff', '--name-only', 'HEAD', 'FETCH_HEAD').split('\n').length, 8)
  assert.equal(demo.command('status', '--porcelain'), '')
})

test('noninteractive runs require approval bound to queue bytes and source HEAD', posix, t => {
  const { config, save, run, fail, file, command, home } = fixture(t)
  const marker = join(home, 'unexpected-test')
  config.tasks.length = 1
  config.tests = [['node', '-e', 'require("node:fs").writeFileSync(process.argv[1], "")', marker]]
  save(config)
  const { approval } = run('plan', file)
  fail('run', file)
  writeFileSync(file, JSON.stringify(config) + '\n')
  fail('run', file, '--approve', approval)
  save(config)
  command('-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '--allow-empty', '-qm', 'New base')
  fail('run', file, '--approve', approval)
  assert.ok(!existsSync(marker))
})

test('refusing an oversized base leaves no partial run, private repository or writer claim', posix, t => {
  const { cwd, home, config, save, run, fail, file, command } = fixture(t)
  writeFileSync(join(cwd, 'oversize.txt'), 'x'.repeat(1025))
  command('add', 'oversize.txt')
  command('-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-qm', 'Large base')
  config.maxWorktreeBytes = 1024
  save(config)
  const plan = run('plan', file)
  assert.equal(plan.maxWorktreeBytes, 1024)
  const result = fail('run', file, '--approve', plan.approval)
  assert.match(result.stderr, /snapshot exceeds maxWorktreeBytes/)
  assert.equal(result.stdout, '')
  assert.deepEqual(run('list'), [])
  const privateRoot = join(home, '.arnstack')
  if (existsSync(privateRoot)) {
    const files = readdirSync(privateRoot, { recursive: true })
    assert.deepEqual(files.filter(name => name.includes('queues/')), [])
  }
  assert.equal(command('rev-parse', 'HEAD'), plan.base)
  assert.equal(command('status', '--porcelain'), '')
})

test('from a subdirectory, exclude checkout-local PATH entries before Git and agent probes', posix, t => {
  const { cwd, bin, home } = fixture(t)
  const nested = join(cwd, 'src')
  const forged = join(cwd, 'node_modules', '.bin')
  const alias = join(home, 'alias')
  mkdirSync(nested)
  mkdirSync(forged, { recursive: true })
  symlinkSync(forged, alias)
  for (const name of ['git', 'codex', 'claude']) {
    writeFileSync(join(forged, name), '#!/bin/sh\n: > "$HOME/forged"\nexit 90\n', { mode: 0o700 })
  }
  const path = ['../node_modules/.bin', alias, forged, bin].join(delimiter)
  const result = spawnSync(process.execPath, [resolve('bin/arnstack.mjs'), 'queue', 'doctor', example, '--json'], {
    cwd: nested, env: { HOME: home, CI: '1', PATH: path }, encoding: 'utf8', timeout: 60000,
  })
  assert.ok(!existsSync(join(home, 'forged')))
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).map(p => p.provider), ['codex', 'claude'])
})

test('two verification processes overlap, a failed test retries in isolation and only descendants block', posix, t => {
  const { home, config, failedRun } = fixture(t)
  // A rendezvous proves real overlap without guessing at machine speed from elapsed time.
  const script = join(home, 'sync.mjs')
  writeFileSync(script, `
    import { appendFileSync, existsSync } from 'node:fs'
    import { setTimeout } from 'node:timers/promises'
    const [, , ours, theirs] = process.argv
    appendFileSync(ours, process.cwd() + '\\n')
    const deadline = Date.now() + 30000
    while (!existsSync(theirs)) {
      if (Date.now() >= deadline) throw Error('Sibling never started')
      await setTimeout(20)
    }
    if (ours.endsWith('limit')) process.exitCode = 1
  `)
  for (const [id, other] of [['offset', 'limit'], ['limit', 'offset']]) {
    config.tasks.find(task => task.id === id).tests = [
      ['node', script, join(home, id), join(home, other)], ...config.tests,
    ]
  }
  const items = Object.fromEntries(failedRun().map(item => [item.id, item]))
  assert.equal(items.positive.status, 'accepted')
  assert.equal(items.offset.status, 'accepted')
  assert.equal(items.offset.attempt, 1)
  assert.equal(items.limit.status, 'failed')
  assert.equal(items.limit.attempt, 2)
  assert.equal(items.paginate.status, 'blocked')
  assert.equal(items.paginate.attempt, 0)
  assert.equal(new Set(readFileSync(join(home, 'limit'), 'utf8').trim().split('\n')).size, 2)
})

test('zero exit without expected evidence is rejected by the independent reviewer', posix, t => {
  const { config, failedRun } = fixture(t)
  config.tasks.length = 1
  config.retries = 0
  config.tests = [['node', '-e', 'console.log("no tests executed")']]
  const [task] = failedRun()
  assert.equal(task.status, 'failed')
  assert.match(task.error, /reject|review/i)
})

test('a test that edits the candidate cannot pass it on to dependents', posix, t => {
  const { config, failedRun } = fixture(t)
  config.tasks.length = 2
  config.retries = 0
  config.tests.unshift(['node', '-e', 'require("node:fs").appendFileSync("positive.mjs", "// changed")'])
  const [task, child] = failedRun()
  assert.equal(task.status, 'failed')
  assert.match(task.error, /changed|dirty|modified|drift|match/i)
  assert.equal(child.status, 'blocked')
})
