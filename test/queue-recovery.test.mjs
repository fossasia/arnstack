import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { setupDemo } from '../docs/queue-demo.mjs'

const posix = { skip: process.platform === 'win32' }
const cli = resolve('bin/arnstack.mjs')

async function until(check) {
  const deadline = Date.now() + 60000
  while (!check()) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for queue transition.')
    await delay(50)
  }
}

for (const signal of ['SIGTERM', 'SIGKILL']) {
  test(signal + ' fences workers, preserves accepted commits and resumes only interrupted assignments', posix, async t => {
    const { home, bin, cwd, queue, run, dispose } = setupDemo()
    t.after(dispose)
    const file = join(home, 'queue.json')
    const marker = join(home, 'started')
    const script = join(home, 'wait-once.mjs')
    writeFileSync(script, `
      import { existsSync, writeFileSync } from 'node:fs'
      if (!existsSync(process.argv[2])) {
        writeFileSync(process.argv[2], process.cwd())
        setTimeout(() => writeFileSync(process.argv[2] + '.late', 'stale'), 45000)
      }`)
    const tests = [['node', '--test']]
    writeFileSync(file, JSON.stringify({ version: 1, tests, retries: 0, parallel: 1, tasks: [
      { id: 'offset', prompt: 'page offset', after: ['positive'], tests: [['node', script, marker], ...tests] },
      { id: 'positive', prompt: 'validator' },
    ] }))
    const { approval } = run('plan', file)
    const child = spawn(process.execPath, [cli, 'queue', 'run', file, '--approve', approval, '--json'], {
      cwd, env: { HOME: home, PATH: bin, CI: '1' }, stdio: ['ignore', 'ignore', 'pipe'],
    })
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL') })
    let errors = ''
    child.stderr.on('data', data => { errors += data })
    const closed = once(child, 'close')
    await until(() => existsSync(marker) || child.exitCode !== null)
    assert.ok(existsSync(marker), errors)
    const [{ runId }] = run('list')
    const current = run('status', runId)
    const first = current.items[1].commit
    assert.equal(current.items[0].stage, 'test')
    assert.equal(current.items[1].status, 'accepted')
    assert.equal(statSync(join(current.dir, 'state.json')).mode & 0o777, 0o600)
    assert.equal(statSync(current.dir).mode & 0o777, 0o700)
    const resume = ['resume', runId, '--approve', approval]
    assert.match(queue(...resume).stderr, /writer is active/)
    assert.match(queue('cleanup', runId, '--confirm', runId).stderr, /writer is active/)
    child.kill(signal)
    const [code, killed] = await closed
    if (signal === 'SIGTERM') assert.equal(code, 130)
    else assert.equal(killed, signal)
    assert.equal(run('status', runId).status, signal === 'SIGTERM' ? 'cancelled' : 'interrupted')
    await delay(200)
    const resumed = run(...resume)
    assert.equal(resumed.status, 'completed')
    assert.equal(resumed.items[1].commit, first)
    assert.equal(resumed.items[1].attempt, 1)
    assert.equal(resumed.items[0].attempt, 2)
    assert.notEqual(resumed.items[0].cwd, readFileSync(marker, 'utf8'))
    assert.equal(run(...resume).items[0].attempt, 2)
    assert.ok(!existsSync(marker + '.late'))
    const state = join(current.dir, 'state.json')
    const corrupt = JSON.parse(readFileSync(state))
    corrupt.items[0].tests = [['node', '--version']]
    writeFileSync(state, JSON.stringify(corrupt))
    assert.match(queue(...resume).stderr, /modified/)
  })
}

test('priority selects the first ready sibling and a quota pause preserves accepted work and reported usage', posix, t => {
  const { home, bin, run, queue, dispose } = setupDemo()
  t.after(dispose)
  const file = join(home, 'queue.json')
  const codex = join(bin, 'codex')
  const original = readFileSync(codex, 'utf8')
  writeFileSync(codex, original.replace('const changes =', `
    console.error('rate limit')
    process.exit(1)
    const changes =`))
  writeFileSync(file, JSON.stringify({ version: 1, parallel: 1, retries: 3, tests: [['node', '--test']], tasks: [
    { id: 'positive', prompt: 'validator', provider: 'claude', reviewer: 'claude' },
    { id: 'offset', prompt: 'offset', after: ['positive'] },
    { id: 'limit', prompt: 'limit', after: ['positive'], priority: 99 },
  ] }))
  const { approval } = run('plan', file)
  const result = queue('run', file, '--approve', approval)
  assert.equal(result.status, 1, result.stderr)
  const failed = JSON.parse(result.stdout)
  assert.deepEqual(failed.items.map(i => i.attempt), [1, 0, 1])
  assert.equal(failed.items[2].paused, true)
  assert.equal(failed.unknownUsage, 3)
  writeFileSync(codex, original.replace("send({ type: 'turn.completed' })",
    "send({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 3 } })"))
  const { items, used, unknownUsage } = run('resume', failed.runId, '--approve', approval)
  assert.deepEqual(items.map(i => i.attempt), [1, 1, 2])
  assert.ok(items.every(i => i.status === 'accepted'))
  assert.equal(used, 52)
  assert.equal(unknownUsage, 3)
})
