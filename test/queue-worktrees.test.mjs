import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { capture, check, checkRef, cleanup, initRepo, prepare, worktree } from '../bin/queue/worktrees.mjs'

const posix = { skip: process.platform === 'win32' }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
  cwd, stdio: 'pipe', encoding: 'utf8', env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
}).trim()

function fixture(t, before = () => {}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'queue-')))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'developer checkout')
  const dir = join(temp, 'private run')
  const bare = join(dir, 'repo.git')
  mkdirSync(root)
  mkdirSync(dir, { mode: 0o700 })
  git(root, 'init', '-qb', 'main')
  writeFileSync(join(root, 'code'), 'original\n')
  writeFileSync(join(root, '.gitignore'), 'cache/\n')
  writeFileSync(join(root, '.env.example'), 'API_KEY=placeholder\n')
  before(root)
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'base')
  const base = git(root, 'rev-parse', 'HEAD')
  writeFileSync(join(root, 'code'), 'staged edit\n')
  git(root, 'add', 'code')
  writeFileSync(join(root, 'notes'), 'untracked\n')
  initRepo(root, dir, base)
  function launch(id, deps = [], attempt = 1) {
    const start = prepare(dir, id, attempt, base, deps)
    const { cwd, branch } = worktree(dir, id, attempt)
    return {
      id, start, cwd, branch, write: (name, bytes) => writeFileSync(join(cwd, name), bytes),
      finish: () => ({ id, start, ...capture(dir, id, attempt, start) }),
    }
  }
  return { root, dir, base, bare, launch }
}

test('private base ignores local edits, hooks, environment config and original remotes', posix, t => {
  const { root, dir, base, bare, launch } = fixture(t, root => {
    git(root, 'remote', 'add', 'origin', 'https://example.invalid/repo.git')
    writeFileSync(join(root, '.gitattributes'), 'code filter=custom\n')
  })
  const hookDir = join(dir, 'hooks')
  mkdirSync(hookDir)
  const marker = join(dir, 'ran')
  writeFileSync(join(hookDir, 'post-checkout'), '#!/bin/sh\ntouch "' + marker + '"\n', { mode: 0o755 })
  const injected = { GIT_DIR: join(root, '.git'), GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: hookDir, GIT_CONFIG_KEY_1: 'filter.custom.smudge', GIT_CONFIG_VALUE_1: 'touch "' + marker + '"' }
  for (const [key, value] of Object.entries(injected)) {
    const old = process.env[key]
    process.env[key] = value
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old })
  }
  const a = launch('first')
  assert.equal(a.start, base)
  assert.equal(readFileSync(join(a.cwd, 'code'), 'utf8'), 'original\n')
  assert.equal(existsSync(join(a.cwd, 'notes')), false)
  assert.equal(existsSync(marker), false)
  assert.equal(git(a.cwd, 'remote'), '')
  assert.equal(git(bare, 'rev-parse', '--is-shallow-repository'), 'true')
  a.write('code', 'fixed\n')
  a.write('odd\nname', 'added\n')
  const { commit, diff } = a.finish()
  assert.match(diff, /-original\n\+fixed/)
  assert.match(diff, /\+added/)
  assert.equal(git(root, 'status', '--porcelain'), 'M  code\n?? notes')
  assert.equal(git(root, 'branch', '--format=%(refname:short)'), 'main')
  assert.throws(() => launch('first'), /already exists/)
  assert.ok(cleanup(dir, a.id, 1))
  assert.equal(cleanup(dir, a.id, 1), false)
  checkRef(dir, a.id, 1, commit)
  assert.throws(() => launch('first'), /worktree/)
  assert.notEqual(launch('first', [], 2).cwd, a.cwd)
})

test('linear inheritance and independent deltas compose once, conflicting siblings fail closed', posix, t => {
  const { dir, launch } = fixture(t)
  const seed = launch('seed')
  seed.write('seed', 'first\n')
  const a = seed.finish()
  const left = launch('left', [a])
  assert.equal(left.start, a.commit)
  left.write('code', 'left\n')
  const b = left.finish()
  const right = launch('right', [a])
  right.write('right', 'yes\n')
  const c = right.finish()
  const combined = launch('both', [a, b, c])
  assert.equal(git(combined.cwd, 'rev-list', '--count', 'HEAD'), '4')
  assert.equal(git(combined.cwd, 'show', 'HEAD:code'), 'left')
  assert.equal(git(combined.cwd, 'show', 'HEAD:right'), 'yes')
  // Rebuilding a join later may give the same tree a different commit date and ID.
  const prior = git(combined.cwd, 'commit-tree', 'HEAD^{tree}', '-p', b.commit, '-m', 'Prior join')
  git(combined.cwd, 'update-ref', 'HEAD', prior)
  combined.write('joined', 'done')
  const joined = { id: 'both', start: prior, ...capture(dir, 'both', 1, prior) }
  assert.equal(launch('next', [a, b, c, joined]).start, joined.commit)
  const other = launch('other', [a])
  other.write('code', 'right\n')
  const d = other.finish()
  assert.throws(() => launch('clash', [a, b, d]), /overlapping/)
  assert.equal(cleanup(dir, 'clash', 1), false)
  check(dir, 'left', 1, b.commit)
})

test('byte limits apply to the whole checkout, new blobs before staging and combined dependencies', posix, t => {
  const { dir, base, launch } = fixture(t)
  const total = Buffer.byteLength('original\ncache/\nAPI_KEY=placeholder\n')
  assert.throws(() => prepare(dir, 'small', 1, base, [], total - 1), /maxWorktreeBytes/)
  assert.equal(existsSync(worktree(dir, 'small', 1).cwd), false)
  const start = prepare(dir, 'small', 1, base, [], total)
  const { cwd } = worktree(dir, 'small', 1)
  writeFileSync(join(cwd, 'extra'), 'x'.repeat(total + 1))
  assert.throws(() => capture(dir, 'small', 1, start, total), /changes exceed maxWorktreeBytes/)
  assert.equal(git(cwd, 'diff', '--cached', '--name-only'), '')
  writeFileSync(join(cwd, 'extra'), 'y')
  assert.throws(() => capture(dir, 'small', 1, start, total), /snapshot exceeds maxWorktreeBytes/)
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), start)
  const deps = ['first', 'second'].map(id => {
    const a = launch(id)
    a.write(id, '1')
    return a.finish()
  })
  assert.throws(() => prepare(dir, 'both', 1, base, deps, total + 1), /snapshot exceeds maxWorktreeBytes/)
  assert.equal(existsSync(worktree(dir, 'both', 1).cwd), false)
})

test('verification cannot start with ignored implementation files absent from the candidate', posix, t => {
  const { launch } = fixture(t)
  const a = launch('ignored')
  a.write('code', 'tracked change')
  mkdirSync(join(a.cwd, 'cache'))
  a.write('cache/hidden', 'untracked implementation')
  assert.throws(a.finish, /ignored build artifacts/)
  assert.equal(git(a.cwd, 'rev-parse', 'HEAD'), a.start)
})

test('verification checks actual bytes and index even with assume-unchanged, and protects ignored files', posix, t => {
  const { dir, launch } = fixture(t)
  const a = launch('test')
  a.write('code', 'new\n')
  const { commit } = a.finish()
  git(a.cwd, 'update-index', '--assume-unchanged', 'code')
  a.write('code', 'bad\n')
  assert.throws(() => check(dir, 'test', 1, commit), /changed/)
  assert.throws(() => cleanup(dir, 'test', 1), /changed/)
  git(a.cwd, 'update-index', '--no-assume-unchanged', 'code')
  git(a.cwd, 'add', 'code')
  a.write('code', 'new\n')
  assert.throws(() => check(dir, 'test', 1, commit), /changed/)
  git(a.cwd, 'add', 'code')
  a.write('extra', 'untracked')
  assert.throws(() => check(dir, 'test', 1, commit), /changed/)
  rmSync(join(a.cwd, 'extra'))
  mkdirSync(join(a.cwd, 'cache'))
  a.write('cache/report', 'retain')
  check(dir, 'test', 1, commit)
  assert.throws(() => cleanup(dir, 'test', 1), /ignored/)
  assert.equal(readFileSync(join(a.cwd, 'cache/report'), 'utf8'), 'retain')
})

test('ref and reciprocal worktree links are checked before trusting Git or removing anything', posix, t => {
  const { root, dir, bare, base, launch } = fixture(t)
  const a = launch('tamper')
  a.write('code', 'changed')
  const { commit } = a.finish()
  git(bare, 'update-ref', 'refs/heads/' + a.branch, base)
  assert.throws(() => checkRef(dir, a.id, 1, commit), /branch changed/)
  a.write('.git', 'gitdir: ' + join(root, '.git') + '\n')
  assert.throws(() => cleanup(dir, 'tamper', 1), /metadata/)
  assert.throws(() => a.finish(), /metadata/)
  assert.ok(existsSync(join(root, '.git', 'HEAD')))
  appendFileSync(join(bare, 'config'), '[filter "x"]\nclean = false\n')
  assert.throws(() => launch('another'), /metadata/)
})

test('ignored provider hooks and a branch alias cannot redirect an attempt', posix, t => {
  const { bare, launch } = fixture(t, root => appendFileSync(join(root, '.gitignore'), '.codex/\n'))
  const a = launch('hooks')
  a.write('code', 'edited')
  mkdirSync(join(a.cwd, '.codex'))
  a.write('.codex/hooks.json', '{}')
  assert.throws(a.finish, /configuration/)
  rmSync(join(a.cwd, '.codex', 'hooks.json'))
  git(bare, 'symbolic-ref', 'refs/heads/' + a.branch, 'refs/heads/base')
  assert.throws(a.finish, /branch changed/)
  assert.equal(git(bare, 'rev-parse', 'base'), a.start)
})

test('an injected common Git directory cannot redirect future branch creation', posix, t => {
  const { root, bare, launch } = fixture(t)
  writeFileSync(join(bare, 'commondir'), join(root, '.git') + '\n')
  assert.throws(() => launch('unsafe'), /Unsafe queue repository/)
  assert.equal(git(root, 'branch', '--format=%(refname:short)'), 'main')
})

test('capture refuses incomplete or sensitive review evidence and no-op work', posix, t => {
  const { launch } = fixture(t)
  const original = process.env.CODEX_API_KEY
  process.env.CODEX_API_KEY = 'fixture-provider-value'
  t.after(() => {
    if (original === undefined) delete process.env.CODEX_API_KEY
    else process.env.CODEX_API_KEY = original
  })
  const cases = [
    [null, /no changes/],
    [Buffer.from([0, 2, 1]), /text diff/],
    [Buffer.from([0xff, 0xfe]), /UTF-8/],
    ['x'.repeat(256 * 1024), /size limit/],
    ['secret=a-test-value-without-markers', /credentials/],
    ['echo fixture-provider-value', /credentials/],
    ['echo github_pat_' + 'X'.repeat(60), /credentials/],
  ]
  for (const [i, [bytes, pattern]] of cases.entries()) {
    const a = launch('unsafe', [], i + 1)
    if (bytes !== null) a.write('code', bytes)
    assert.throws(a.finish, pattern)
    assert.equal(git(a.cwd, 'rev-parse', 'HEAD'), a.start)
  }
})

test('provider settings, sensitive paths, symlinks and invalid branch names are rejected', posix, t => {
  for (const name of ['.env', '.mcp.json', 'private.pem']) {
    assert.throws(() => fixture(t, root => writeFileSync(join(root, name), 'unsafe')), /credential or provider/)
  }
  assert.throws(() => fixture(t, root => symlinkSync('/tmp', join(root, 'outside'))), /symlinks/)
  for (const [id, attempt] of [['../bad', 1], ['ok', 0], ['ok', 101], ['ok', '1'], ['-flag', 1]]) {
    assert.throws(() => worktree('/tmp', id, attempt), /Invalid/)
  }
})
