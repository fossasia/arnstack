// End-to-end regressions for runs that used to stop midway.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { changedPaths, snapshot } from '../skills/orchestrator/scripts/checkout.mjs'

const cli = resolve('bin/arnstack.mjs')
const spec = { design: 'd', items: [
  { id: 'api', requirement: 'R1', condition: 'One order per key' },
  { id: 'ui', requirement: 'R2', condition: 'Retry on error', after: ['api'] },
] }

function repo(t) {
  const temp = mkdtempSync(join(tmpdir(), 'arn-e2e-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const cwd = join(temp, 'shop')
  mkdirSync(cwd)
  const env = { PATH: process.env.PATH, HOME: temp, CI: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org',
    GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org' }
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' })
  const write = (file, text) => writeFileSync(join(cwd, file), text)
  git('init', '-q')
  write('brief.md', 'R1 one order. R2 retry.')
  write('app.js', 'base\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const call = (command, input, error) => {
    const result = spawnSync(process.execPath, [cli, ...command.split(' ')], {
      cwd, env, input: input && JSON.stringify(input), encoding: 'utf8', timeout: 20000 })
    if (error) {
      assert.equal(result.status, 1, command)
      return assert.match(result.stderr, error)
    }
    assert.equal(result.status, 0, command + result.stderr)
    return result.stdout.trim()
  }
  const state = () => JSON.parse(call('status --compact'))
  const full = () => JSON.parse(call('status --json'))
  const pass = (id, handle, attempt = 1) => {
    call(`flow start ${id} ${handle}`)
    call(`flow report ${id} ${attempt} observed`)
    call(`flow accept ${id} ${attempt} verified`)
  }
  return { temp, cwd, env, git, write, call, state, full, pass }
}

test('committing, branching and merging verified work keeps its checks', t => {
  const { call, state, pass, git, write } = repo(t)
  call('run brief.md')
  call('flow plan', spec)
  pass('plan-review', 'planner')
  write('app.js', 'orders\n')
  pass('api', 'a')
  pass('ui', 'b')
  pass('review', 'c')
  pass('test', 'd')
  git('checkout', '-qb', 'feature')
  git('commit', '-qam', 'orders')
  git('checkout', '-q', '-')
  git('merge', '-q', 'feature')
  assert.equal(state().phase, 'audit')
  call('flow audit', { R1: 'one', R2: 'retry' })
  call('flow finish handoff')
  call('flow finish handoff')
  assert.equal(state().phase, 'delivered')
  write('app.js', 'changed after delivery\n')
  assert.deepEqual(state().next, ['review', 'test'])
})

test('a check stays readable when another check dirties the checkout, and a stale retry is free', t => {
  const { call, state, full, pass, write } = repo(t)
  call('run brief.md')
  call('flow plan', spec)
  for (const [id, handle] of [['plan-review', 'p'], ['api', 'a'], ['ui', 'b']]) pass(id, handle)
  call('flow start review r1')
  call('flow start test t1')
  write('junit.xml', '<testsuite/>')
  assert.deepEqual(state().stale.map(s => [s.id, s.changed]), [['review', ['junit.xml']], ['test', ['junit.xml']]])
  assert.match(call('status'), /stale review #1 \(changed junit\.xml/)
  assert.equal('snapshot' in JSON.parse(call('flow brief review')).item, false)
  call('flow report review 1 clean')
  call('flow accept review 1 clean', null, /changed during review \(junit\.xml\)/)
  rmSync(join(full().brd, '..', 'junit.xml'))
  call('flow accept review 1 clean')
  call('flow report test 1 passing')
  write('junit.xml', '<testsuite/>')
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) {
      call(`flow start test t${attempt}`)
      write('junit.xml', '<testsuite n="' + attempt + '"/>')
    }
    call(`flow reject test ${attempt} stale`)
  }
  const item = full().items.find(i => i.id === 'test')
  assert.equal(item.failures, undefined)
  assert.equal(item.status, 'rejected')
  call('flow reopen test')
  assert.equal(full().items.find(i => i.id === 'test').status, 'queued')
  assert.equal(JSON.parse(call('flow history test')).history.findLast(e => e.event === 'reject').failure, 'stale')
})

test('checks that keep finding new defects get a fresh allowance after each fix', t => {
  const { call, state, full, pass, write } = repo(t)
  call('run brief.md')
  call('flow plan', spec)
  for (const [id, handle] of [['plan-review', 'p'], ['api', 'a'], ['ui', 'b']]) pass(id, handle)
  for (let round = 1; round <= 4; round++) {
    pass('review', 'r' + round, round)
    call(`flow start test t${round}`)
    call(`flow reject test ${round} defect-${round}`)
    call('flow reopen api')
    write('app.js', 'fix ' + round + '\n')
    pass('api', 'a', round + 1)
    pass('ui', 'b', round + 1)
  }
  assert.deepEqual(state().next, ['review', 'test'])
  assert.equal(full().items.find(i => i.id === 'test').failures, undefined)
  call('flow reopen api')
  call('flow reopen api')
  call('flow reopen api 1', null, /Use flow reopen <id>/)
  call('flow start api again')
  call('flow reopen api', null, /Settle the active attempt/)
  call('flow reject api 6 wrong')
  assert.equal(JSON.parse(call('flow brief api')).item.lastRejection, 'wrong')
})

test('snapshots compare content, not commits, and survive unusual file names', t => {
  const { cwd, git, write } = repo(t)
  const name = process.platform === 'win32' ? 'with spaces' : ':colon'
  if (process.platform !== 'win32') {
    write('"quoted"', 'q')
    write('line\nbreak', 'n')
  }
  write('__proto__', 'original')
  write(name, 'c')
  write('big.bin', Buffer.alloc(17 * 1024 * 1024, 1))
  write('run.sh', 'echo hi\n')
  chmodSync(join(cwd, 'run.sh'), 0o755)
  const before = snapshot(cwd)
  git('add', '-A')
  git('commit', '-qm', 'all')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), [])
  write('__proto__', 'modified')
  write(name, 'changed')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), [name, '__proto__'].sort())
})

test('line ending changes invalidate checks even when Git normalizes the file', t => {
  const { cwd, git, write } = repo(t)
  write('.gitattributes', '*.sh text eol=lf\n')
  write('run.sh', 'echo hi\r\n')
  const before = snapshot(cwd)
  git('add', '-A')
  git('commit', '-qm', 'normalized')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), [])
  write('run.sh', 'echo hi\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
})

test('checks stay valid when Git writes a committed file back with CRLF on checkout', t => {
  const { cwd, git, write } = repo(t)
  // Same effect as core.autocrlf=true, the Git for Windows default, but independent of the machine's config.
  write('.gitattributes', '*.sh text eol=crlf\n')
  git('add', '-A')
  git('commit', '-qm', 'attributes')
  write('run.sh', 'echo hi\n')
  const before = snapshot(cwd)
  git('checkout', '-qb', 'feature')
  git('add', '-A')
  git('commit', '-qm', 'script')
  git('checkout', '-q', '-')
  git('merge', '-q', 'feature')
  assert.equal(readFileSync(join(cwd, 'run.sh'), 'utf8'), 'echo hi\r\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), [])
  write('run.sh', 'echo bye\r\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
})

test('a hand edit to the bytes Git would write on checkout still invalidates checks', t => {
  const { cwd, git, write } = repo(t)
  write('.gitattributes', '*.sh text eol=crlf\n')
  git('add', '-A')
  git('commit', '-qm', 'attributes')
  write('run.sh', 'echo hi\n')
  const before = snapshot(cwd)
  git('add', '-A')
  git('commit', '-qm', 'script')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), [])
  write('run.sh', 'echo hi\r\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
})

test('files Git writes through a filter driver still invalidate checks', t => {
  const { cwd, git, write } = repo(t)
  git('config', 'filter.loud.clean', 'sed s/HI/hi/')
  git('config', 'filter.loud.smudge', 'sed s/hi/HI/')
  write('.gitattributes', '*.sh filter=loud\n')
  git('add', '-A')
  git('commit', '-qm', 'attributes')
  write('run.sh', 'echo hi\n')
  const before = snapshot(cwd)
  git('checkout', '-qb', 'feature')
  git('add', '-A')
  git('commit', '-qm', 'script')
  git('checkout', '-q', '-')
  git('merge', '-q', 'feature')
  assert.equal(readFileSync(join(cwd, 'run.sh'), 'utf8'), 'echo HI\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
})

for (const name of ['unset', 'unspecified']) {
  test(`a filter driver named ${name} is still a filter driver`, t => {
    const { cwd, git, write } = repo(t)
    git('config', `filter.${name}.clean`, 'sed s/HI/hi/')
    git('config', `filter.${name}.smudge`, 'sed s/hi/HI/')
    write('.gitattributes', `*.sh filter=${name}\n`)
    git('add', '-A')
    git('commit', '-qm', 'attributes')
    write('run.sh', 'echo hi\n')
    const before = snapshot(cwd)
    git('checkout', '-qb', 'feature')
    git('add', '-A')
    git('commit', '-qm', 'script')
    git('checkout', '-q', '-')
    git('merge', '-q', 'feature')
    assert.equal(readFileSync(join(cwd, 'run.sh'), 'utf8'), 'echo HI\n')
    assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
  })
}

test('edits to files Git is told not to check still invalidate checks', t => {
  const { cwd, git, write } = repo(t)
  write('run.sh', 'echo hi\n')
  const before = snapshot(cwd)
  git('add', '-A')
  git('commit', '-qm', 'script')
  git('update-index', '--assume-unchanged', 'run.sh')
  write('run.sh', 'echo bye\n')
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
  git('update-index', '--no-assume-unchanged', 'run.sh')
  git('update-index', '--skip-worktree', 'run.sh')
  assert.match(git('ls-files', '-v', 'run.sh'), /^S /)
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['run.sh'])
})

test('an empty filter attribute on one file does not hide the files listed after it', t => {
  const { cwd, git, write } = repo(t)
  write('.gitattributes', '*.txt text eol=crlf\na.txt filter=\n')
  git('add', '-A')
  git('commit', '-qm', 'attributes')
  write('a.txt', 'one\n')
  write('b.txt', 'two\n')
  const before = snapshot(cwd)
  git('checkout', '-qb', 'feature')
  git('add', '-A')
  git('commit', '-qm', 'files')
  git('checkout', '-q', '-')
  git('merge', '-q', 'feature')
  assert.equal(readFileSync(join(cwd, 'b.txt'), 'utf8'), 'two\r\n')
  // a.txt has a filter value, even if empty, so its bytes are still compared; b.txt has none.
  assert.deepEqual(changedPaths(cwd, before, snapshot(cwd)), ['a.txt'])
})

test('uncommitted submodule edits invalidate checks even at the same revision', t => {
  const { cwd, git, write } = repo(t)
  const source = repo(t)
  git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source.cwd, 'lib')
  git('commit', '-qm', 'add lib')
  const clean = snapshot(cwd)
  write('lib/app.js', 'first edit')
  const dirty = snapshot(cwd)
  assert.deepEqual(changedPaths(cwd, clean, dirty), ['lib'])
  write('lib/app.js', 'second edit')
  assert.deepEqual(changedPaths(cwd, dirty, snapshot(cwd)), ['lib'])
  write('lib/app.js', 'base\n')
  assert.deepEqual(changedPaths(cwd, clean, snapshot(cwd)), [])
})

test('a stale retry preserves the last defect in the brief', t => {
  const { call, pass, write } = repo(t)
  call('run brief.md')
  call('flow plan', spec)
  for (const [id, handle] of [['plan-review', 'p'], ['api', 'a'], ['ui', 'b']]) pass(id, handle)
  call('flow start review r1')
  call('flow reject review 1 defect')
  call('flow start review r2')
  write('junit.xml', 'output')
  call('flow reject review 2 stale')
  assert.equal(JSON.parse(call('flow brief review')).item.lastRejection, 'defect')
})

test('large files outside Git retain executable mode', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'arn-mode-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'tool')
  writeFileSync(file, '')
  truncateSync(file, 65 * 1024 * 1024)
  chmodSync(file, 0o755)
  const before = snapshot(dir)
  chmodSync(file, 0o644)
  assert.deepEqual(changedPaths(dir, before, snapshot(dir)), ['tool'])
})
