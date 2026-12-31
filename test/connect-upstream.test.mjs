import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { upstreamApply, upstreamPlan } from '../bin/connect/upstream.mjs'

const cli = fileURLToPath(new URL('../bin/arnstack.mjs', import.meta.url))
let clock = 1700000000
const identity = { GIT_COMMITTER_NAME: 'Fork Maintainer', GIT_COMMITTER_EMAIL: 'maintainer@example.invalid' }
Object.assign(process.env, identity)
const lines = (count, label = 'line') => Array.from({ length: count }, (_, i) => label + ' ' + (i + 1)).join('\n') + '\n'

function repo(root, name) {
  const path = join(root, name)
  fs.mkdirSync(path, { recursive: true })
  const git = (...args) => {
    const date = '@' + clock++ + ' +0000'
    return execFileSync('git', ['-C', path, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_AUTHOR_NAME: 'Upstream Dev', GIT_AUTHOR_EMAIL: 'dev@example.invalid', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    }).trim()
  }
  if (!fs.existsSync(join(path, '.git'))) git('init', '-q', '-b', 'main')
  const write = (file, content) => {
    fs.mkdirSync(dirname(join(path, file)), { recursive: true })
    fs.writeFileSync(join(path, file), content)
  }
  // Git may have written the file with CRLF (core.autocrlf), so match against LF text.
  const edit = (file, from, to) => write(file, fs.readFileSync(join(path, file), 'utf8').replace(/\r\n/g, '\n').replace(from, to))
  const commit = (message, changes = {}) => {
    for (const [file, content] of Object.entries(changes)) write(file, content)
    git('add', '-A')
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  return { path, git, write, edit, commit, read: file => fs.readFileSync(join(path, file), 'utf8') }
}

function workspace(t) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'upstream-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const config = (spec, name = 'sync.json') => {
    fs.writeFileSync(join(root, name), JSON.stringify(spec))
    return join(root, name)
  }
  return { root, repo: name => repo(root, name), config }
}

const byStatus = plan => Object.fromEntries(Object.entries(Object.groupBy(plan.commits, row => row.status))
  .map(([status, rows]) => [status, rows.map(row => row.subject)]))

// Shared history: the fork was cloned from upstream, cherry-picked some fixes and diverged.
function sharedFork(t) {
  const w = workspace(t)
  const up = w.repo('pretix')
  up.commit('base', { 'app/a.py': lines(10), 'app/b.py': lines(10, 'b'), 'docs/x.md': lines(3, 'doc') })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'eventyay')])
  const fork = w.repo('eventyay')
  up.edit('app/a.py', 'line 2\n', 'line 2 fixed\n')
  const picked = up.commit('fix line 2')
  up.edit('app/b.py', 'b 5\n', 'b 5 fixed\n')
  up.commit('fix b5')
  up.edit('app/a.py', 'line 8\n', 'line 8 upstream\n')
  const conflicting = up.commit('rework line 8\n\nUpstream explains why line 8 changed.')
  up.commit('add c', { 'app/c.py': 'print("c")\n' })
  up.edit('app/b.py', 'b 1\n', 'b 1 fixed\n')
  up.commit('fix b1')
  up.edit('docs/x.md', 'doc 2\n', 'doc 2 clarified\n')
  up.commit('clarify docs')
  up.edit('app/b.py', 'b 9\n', 'b 9 upstream\n')
  const trailer = up.commit('tune b9')

  fork.git('fetch', '-q', up.path, 'main')
  fork.git('cherry-pick', picked)
  fork.edit('app/a.py', 'line 8\n', 'line 8 fork\n')
  fork.commit('fork line 8')
  fork.edit('docs/x.md', 'doc 2\n', 'doc 2 clarified\n')
  fork.commit('fork docs and notes', { 'notes.md': 'fork only\n' })
  fork.edit('app/b.py', 'b 9\n', 'b 9 adapted\n')
  fork.commit('port tune b9\n\n(cherry picked from commit ' + trailer + ')')
  const config = w.config({ fork: { path: 'eventyay', ref: 'main' }, upstreams: [{ name: 'pretix', path: 'pretix', ref: 'main' }] })
  return { ...w, up, fork, config, conflicting, picked }
}

test('shared history: classifies present, clean and conflicting commits with a compact brief', t => {
  const { config, up, conflicting, picked } = sharedFork(t)
  const plan = upstreamPlan(config)
  assert.deepEqual(plan, upstreamPlan(config))
  assert.equal(plan.upstreams[0].forkPoint.method, 'merge-base')
  assert.equal(plan.upstreams[0].forkPoint.sha, up.git('rev-parse', 'main~7'))
  assert.deepEqual(byStatus(plan), {
    present: ['fix line 2', 'clarify docs', 'tune b9'], clean: ['fix b5', 'add c', 'fix b1'], conflict: ['rework line 8'],
  })
  const via = Object.fromEntries(plan.commits.filter(row => row.via).map(row => [row.subject, row.via]))
  assert.deepEqual(via, { 'fix line 2': 'patch-id', 'clarify docs': 'content', 'tune b9': 'trailer' })
  assert.equal(plan.commits.find(row => row.sha === picked).status, 'present')
  const conflict = plan.commits.find(row => row.sha === conflicting)
  assert.deepEqual(conflict.conflicts, [{ file: 'app/a.py', type: 'contents', hunks: 1 }])
  assert.deepEqual(plan.summary, { present: 3, clean: 3, conflict: 1 })
  assert.deepEqual(plan.areas.app, { present: 1, clean: 3, conflict: 1 })
  assert.equal(plan.briefs.length, 1)
  const [brief] = plan.briefs
  assert.equal(brief.sha, conflicting)
  assert.match(brief.message, /Upstream explains why line 8 changed/)
  const hunk = brief.files[0].hunks[0].text
  for (const marker of ['<<<<<<< fork', 'line 8 fork', '||||||| upstream-parent', '>>>>>>> upstream', 'line 8 upstream'])
    assert.ok(hunk.includes(marker), marker)
  assert.ok(!hunk.includes('line 1\n'), 'brief keeps only nearby context')
  assert.match(plan.fingerprint, /^[0-9a-f]{64}$/)
})

test('apply creates only a new branch of clean commits and leaves the fork untouched', t => {
  const { config, fork, up } = sharedFork(t)
  fork.write('app/b.py', fork.read('app/b.py') + 'uncommitted edit\n')
  fork.write('scratch.txt', 'untracked\n')
  fork.git('add', 'scratch.txt')
  const snapshot = () => {
    const files = {}
    for (const file of fs.readdirSync(fork.path, { recursive: true })) {
      const path = join(fork.path, file)
      if (file.startsWith('.git') || !fs.statSync(path).isFile()) continue
      files[file] = fs.readFileSync(path, 'utf8')
    }
    return {
      files, head: fs.readFileSync(join(fork.path, '.git/HEAD'), 'utf8'), index: fs.readFileSync(join(fork.path, '.git/index')).toString('hex'),
      main: fork.git('rev-parse', 'main'), refs: fork.git('for-each-ref', '--format=%(refname) %(objectname)'),
      worktrees: fork.git('worktree', 'list', '--porcelain'), status: fork.git('--no-optional-locks', 'status', '--porcelain'),
    }
  }
  const before = snapshot()
  const plan = upstreamPlan(config)
  assert.throws(() => upstreamApply(config, 'port', { expect: 'f'.repeat(64) }), /plan drift/)
  assert.equal(fork.git('branch', '--list', 'port'), '')
  // Other runs (another test file, a real sync) may hold their own scratch directories at the same time.
  const scratchBefore = new Set(fs.readdirSync(tmpdir()))
  const result = upstreamApply(config, 'port', { expect: plan.fingerprint })
  assert.deepEqual(result.applied.map(item => item.sha), plan.commits.filter(row => row.status === 'clean').map(row => row.sha))
  const after = snapshot()
  assert.deepEqual({ ...after, refs: undefined }, { ...before, refs: undefined })
  assert.deepEqual(after.refs.split('\n').filter(line => line !== 'refs/heads/port ' + result.head), before.refs.split('\n'))
  assert.equal(fork.git('for-each-ref', 'refs/arnstack-upstream'), '')
  assert.deepEqual(fs.readdirSync(tmpdir()).filter(name => name.startsWith('arnstack-upstream-') && !scratchBefore.has(name)), [])
  fork.git('fsck', '--connectivity-only', '--no-dangling')

  assert.equal(fork.git('log', '--format=%s', 'main..port'), 'fix b1\nadd c\nfix b5')
  assert.equal(fork.git('log', '-1', '--format=%an <%ae>|%cn', 'port'), 'Upstream Dev <dev@example.invalid>|Fork Maintainer')
  for (const { sha, commit } of result.applied) {
    assert.match(fork.git('log', '-1', '--format=%B', commit), new RegExp('\\(cherry picked from commit ' + sha + '\\)'))
    assert.equal(fork.git('log', '-1', '--format=%at', commit), up.git('log', '-1', '--format=%at', sha))
  }
  assert.equal(fork.git('show', 'port:app/a.py'), fork.git('show', 'main:app/a.py'))
  assert.match(fork.git('show', 'port:app/b.py'), /b 1 fixed\n[^]*b 5 fixed\n[^]*b 9 adapted/)
  assert.equal(fork.git('show', 'port:notes.md'), 'fork only')

  assert.throws(() => upstreamApply(config, 'port'), /already exists/)
  assert.throws(() => upstreamApply(config, '-x'), /Invalid branch/)
  assert.throws(() => upstreamApply(config, 'a..b'), /Invalid branch/)
  assert.deepEqual(upstreamPlan(config), plan)
  fs.writeFileSync(config, JSON.stringify({ fork: { path: 'eventyay', ref: 'port' }, upstreams: [{ name: 'pretix', path: 'pretix', ref: 'main' }] }))
  const next = upstreamPlan(config)
  assert.deepEqual(next.summary, { present: 6, conflict: 1 })
  assert.ok(next.commits.filter(row => ['fix b5', 'add c', 'fix b1'].includes(row.subject)).every(row => row.via === 'trailer'))
  assert.throws(() => upstreamApply(config, 'nothing'), /No clean upstream commits/)
  assert.equal(fork.git('branch', '--list', 'nothing'), '')
})

test('unrelated snapshot fork: estimates the fork point and maps a renamed top-level directory', t => {
  const w = workspace(t)
  const up = w.repo('pretix')
  const shas = []
  up.write('doc/index.md', lines(4, 'doc'))
  up.write('setup.py', 'setup()\n')
  for (let i = 0; i < 10; i++) {
    up.write('src/pretix/version.py', lines(i + 1, 'release'))
    up.write('src/pretix/mod' + (i % 3) + '.py', lines(20, 'mod ' + i))
    shas.push(up.commit('upstream ' + i))
  }
  const fork = w.repo('eventyay')
  for (const file of up.git('ls-tree', '-r', '--name-only', shas[5]).split('\n')) {
    if (!file.startsWith('src/pretix/')) continue
    fork.write(file.replace('src/pretix/', 'app/eventyay/'), up.git('show', shas[5] + ':' + file) + '\n')
  }
  fork.commit('import eventyay snapshot')
  fork.commit('fork feature', { 'app/eventyay/fork_only.py': 'x = 1\n' })
  up.edit('doc/index.md', 'doc 2\n', 'doc 2 updated\n')
  const docs = up.commit('docs only')
  up.edit('src/pretix/version.py', 'release 10\n', 'release 10\nrelease 11\n')
  up.edit('setup.py', 'setup()', 'setup(name="pretix")')
  const mixed = up.commit('mixed change')
  const config = w.config({
    fork: { path: 'eventyay' },
    upstreams: [{ name: 'pretix', path: 'pretix', pathMap: [{ from: 'src/pretix', to: 'app/eventyay' }] }],
  })
  const plan = upstreamPlan(config)
  const { forkPoint } = plan.upstreams[0]
  assert.equal(forkPoint.method, 'estimate')
  assert.equal(forkPoint.sha, shas[5])
  assert.equal(forkPoint.score.matched, forkPoint.score.forkFiles)
  assert.deepEqual(byStatus(plan), { clean: ['upstream 6', 'upstream 7', 'upstream 8', 'upstream 9', 'mixed change'], filtered: ['docs only'] })
  assert.deepEqual(plan.commits.find(row => row.subject === 'upstream 6').files, ['app/eventyay/mod0.py', 'app/eventyay/version.py'])
  assert.deepEqual(plan.commits.find(row => row.sha === docs).dropped, ['doc/index.md'])
  assert.deepEqual(plan.commits.find(row => row.sha === mixed), {
    ...plan.commits.find(row => row.sha === mixed), files: ['app/eventyay/version.py'], dropped: ['setup.py'], area: 'app',
  })
  const result = upstreamApply(config, 'sync/pretix')
  assert.equal(result.applied.length, 5)
  assert.equal(fork.git('show', 'sync/pretix:app/eventyay/version.py'), lines(11, 'release').trim())
  assert.equal(fork.git('show', 'sync/pretix:app/eventyay/fork_only.py'), 'x = 1')
  assert.equal(fork.git('ls-tree', '-r', '--name-only', 'sync/pretix').split('\n').some(file => file.startsWith('doc/') || file === 'setup.py'), false)

  // An explicit since overrides the estimate.
  w.config({ fork: { path: 'eventyay' }, upstreams: [{ name: 'pretix', path: 'pretix', since: shas[7], pathMap: [{ from: 'src/pretix', to: 'app/eventyay' }] }] })
  const pinned = upstreamPlan(config)
  assert.deepEqual(pinned.upstreams[0].forkPoint, { sha: shas[7], method: 'since' })
  assert.deepEqual(pinned.commits.map(row => row.subject), ['upstream 8', 'upstream 9', 'docs only', 'mixed change'])
})

test('fork-side file and directory renames are detected and applied automatically', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'lib/util.py': lines(12, 'util'), 'pkg/old/one.py': lines(6, 'one'), 'pkg/old/two.py': lines(6, 'two'), 'keep.py': 'k\n' })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  up.edit('pkg/old/two.py', 'two 2\n', 'two 2 fixed\n')
  const early = up.commit('fix two')
  // The fork ported this fix before its reorganization and then kept editing the same line.
  fork.git('fetch', '-q', up.path, 'main')
  fork.git('cherry-pick', early)
  fork.edit('pkg/old/two.py', 'two 2 fixed\n', 'two 2 fixed locally\n')
  fork.commit('local two')
  fs.mkdirSync(join(fork.path, 'core'))
  fork.git('mv', 'lib/util.py', 'core/util.py')
  fork.git('mv', 'pkg/old', 'pkg/new')
  fork.commit('reorganize')
  up.edit('lib/util.py', 'util 3\n', 'util 3 fixed\n')
  up.commit('fix util')
  up.commit('add three', { 'pkg/old/three.py': 'three\n' })
  up.edit('pkg/old/one.py', 'one 1\n', 'one 1 fixed\n')
  up.commit('fix one')
  const config = w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream' }] })
  const plan = upstreamPlan(config)
  assert.deepEqual(byStatus(plan), { present: ['fix two'], clean: ['fix util', 'add three', 'fix one'] })
  assert.equal(plan.commits[0].via, 'patch-id')
  const rows = Object.fromEntries(plan.commits.map(row => [row.subject, row]))
  assert.deepEqual(rows['fix util'].files, ['core/util.py'])
  assert.deepEqual(rows['fix util'].renames, [{ from: 'lib/util.py', to: 'core/util.py' }])
  assert.deepEqual(rows['add three'].files, ['pkg/new/three.py'])
  assert.deepEqual(rows['add three'].renames, [{ from: 'pkg/old/', to: 'pkg/new/' }])
  assert.deepEqual(plan.upstreams[0].renames, { files: 3, directories: [{ from: 'pkg/old', to: 'pkg/new' }, { from: 'lib', to: 'core' }] })
  upstreamApply(config, 'synced')
  assert.match(fork.git('show', 'synced:core/util.py'), /util 3 fixed/)
  assert.match(fork.git('show', 'synced:pkg/new/one.py'), /one 1 fixed/)
  assert.equal(fork.git('show', 'synced:pkg/new/three.py'), 'three')
  assert.equal(fork.git('ls-tree', '-r', '--name-only', 'synced').split('\n').filter(file => /^(lib|pkg\/old)\//.test(file)).length, 0)
})

test('include and exclude patterns filter files within commits on upstream or mapped paths', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'src/a.py': lines(5), 'src/locale/de.po': 'msgid ""\n', 'doc/guide.md': 'guide\n', 'src/notes.txt': 'n\n' })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  up.edit('src/a.py', 'line 1\n', 'line 1 fixed\n')
  up.edit('src/locale/de.po', '""', '"de"')
  up.commit('code and translation')
  up.edit('src/locale/de.po', '"de"', '"de-DE"')
  up.commit('translation only')
  up.edit('doc/guide.md', 'guide', 'guide v2')
  up.commit('docs only')
  up.edit('src/notes.txt', 'n', 'notes')
  up.commit('notes only')
  const config = w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream', include: ['src/**'], exclude: ['**/locale/**', '*.txt'] }] })
  const plan = upstreamPlan(config)
  assert.deepEqual(byStatus(plan), { clean: ['code and translation'], filtered: ['translation only', 'docs only', 'notes only'] })
  const [row] = plan.commits
  assert.deepEqual([row.files, row.excluded], [['src/a.py'], 1])
  upstreamApply(config, 'filtered')
  assert.match(fork.git('show', 'filtered:src/a.py'), /line 1 fixed/)
  assert.equal(fork.git('show', 'filtered:src/locale/de.po'), 'msgid ""')
})

test('several upstreams report a shared commit once and skip patch duplicates', t => {
  const w = workspace(t)
  const pretix = w.repo('pretix')
  pretix.commit('base', { 'core.py': lines(10, 'core'), 'room.py': lines(10, 'room') })
  execFileSync('git', ['clone', '-q', pretix.path, join(w.root, 'fork')])
  pretix.edit('core.py', 'core 2\n', 'core 2 fixed\n')
  const shared = pretix.commit('shared fix')
  execFileSync('git', ['clone', '-q', pretix.path, join(w.root, 'venueless')])
  const venueless = w.repo('venueless')
  pretix.edit('core.py', 'core 6\n', 'core 6 fixed\n')
  const original = pretix.commit('core 6 fix')
  venueless.git('fetch', '-q', pretix.path, 'main')
  venueless.git('cherry-pick', original)
  venueless.edit('room.py', 'room 4\n', 'room 4 fixed\n')
  venueless.commit('venueless room fix')
  const config = w.config({ fork: { path: 'fork' }, upstreams: [
    { name: 'pretix', path: 'pretix' }, { name: 'venueless', path: 'venueless', skip: [] },
  ] })
  const plan = upstreamPlan(config)
  assert.deepEqual(plan.commits.map(row => [row.upstream, row.subject, row.status]), [
    ['pretix', 'shared fix', 'clean'], ['pretix', 'core 6 fix', 'clean'],
    ['venueless', 'core 6 fix', 'duplicate'], ['venueless', 'venueless room fix', 'clean'],
  ])
  assert.deepEqual(plan.commits[0].alsoIn, ['venueless'])
  assert.equal(plan.commits[0].sha, shared)
  assert.equal(plan.commits[2].duplicateOf, original)
  assert.deepEqual(plan.upstreams.map(item => item.counts), [{ clean: 2 }, { duplicate: 1, clean: 1 }])
  const result = upstreamApply(config, 'multi')
  assert.deepEqual(result.applied.map(item => item.upstream), ['pretix', 'pretix', 'venueless'])
  const fork = w.repo('fork')
  assert.match(fork.git('show', 'multi:core.py'), /core 2 fixed[^]*core 6 fixed/)
  assert.match(fork.git('show', 'multi:room.py'), /room 4 fixed/)
})

test('strict mode blocks clean commits that touch files of an earlier conflict; skip lists are honored', t => {
  const { config, conflicting } = sharedFork(t)
  const spec = JSON.parse(fs.readFileSync(config, 'utf8'))
  const up = repo(dirname(config), 'pretix')
  up.edit('app/a.py', 'line 4\n', 'line 4 later\n')
  up.commit('after conflict')
  const loose = upstreamPlan(config)
  const later = loose.commits.find(row => row.subject === 'after conflict')
  assert.equal(later.status, 'clean')
  assert.deepEqual(later.overlaps, [conflicting])
  const strict = upstreamPlan(config, { strict: true })
  assert.equal(strict.commits.find(row => row.subject === 'after conflict').status, 'blocked')
  assert.notEqual(strict.fingerprint, loose.fingerprint)
  spec.upstreams[0].skip = [conflicting.slice(0, 10)]
  fs.writeFileSync(config, JSON.stringify(spec))
  const skipped = upstreamPlan(config)
  assert.equal(skipped.commits.find(row => row.sha === conflicting).status, 'skipped')
  assert.equal(skipped.briefs.length, 0)
})

test('rejects unsafe or malformed configs and does not modify upstream clones', t => {
  const { config, up } = sharedFork(t)
  const spec = JSON.parse(fs.readFileSync(config, 'utf8'))
  const bad = [
    [{ ...spec, extra: 1 }, /Unknown upstream config field/],
    [{ ...spec, upstreams: [] }, /nonempty upstreams/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], pathMap: [{ from: '../x', to: 'y' }] }] }, /Unsafe pathMap/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], pathMap: [{ from: 'x', to: '.git/hooks' }] }] }, /Unsafe pathMap/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], include: ['/abs/**'] }] }, /Invalid path pattern/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], ref: '--upload-pack=x' }] }, /Invalid upstream ref/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], name: 'a/b' }] }, /upstream name/],
    [{ ...spec, upstreams: [spec.upstreams[0], spec.upstreams[0]] }, /upstream name/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], ref: 'missing' }] }, /Unknown pretix ref/],
    [{ ...spec, upstreams: [{ ...spec.upstreams[0], since: 'main', ref: 'main~3' }] }, /not an ancestor/],
  ]
  const refs = up.git('for-each-ref')
  for (const [value, error] of bad) {
    fs.writeFileSync(config, JSON.stringify(value))
    assert.throws(() => upstreamPlan(config), error)
  }
  fs.writeFileSync(config, 'fork:\n  path: eventyay\nupstreams:\n  - name: pretix\n    path: pretix\n')
  fs.renameSync(config, config.replace('.json', '.yaml'))
  assert.equal(upstreamPlan(config.replace('.json', '.yaml')).summary.clean, 3)
  assert.equal(up.git('for-each-ref'), refs)
  assert.equal(up.git('status', '--porcelain'), '')
})

test('the CLI plans and applies through org upstream', t => {
  const { config, fork } = sharedFork(t)
  const run = (...args) => spawnSync(process.execPath, [cli, 'org', 'upstream', ...args], { encoding: 'utf8', env: { ...process.env, ARNSTACK_CATALOG: '' } })
  const plan = run('plan', config)
  assert.equal(plan.status, 0, plan.stderr)
  const { fingerprint, summary } = JSON.parse(plan.stdout)
  assert.deepEqual(summary, { present: 3, clean: 3, conflict: 1 })
  const apply = run('apply', config, '--branch', 'cli-port', '--expect', fingerprint)
  assert.equal(apply.status, 0, apply.stderr)
  assert.equal(JSON.parse(apply.stdout).applied.length, 3)
  assert.equal(fork.git('rev-parse', 'cli-port'), JSON.parse(apply.stdout).head)
  for (const args of [['apply', config], ['plan', config, '--branch', 'x'], ['plan'], ['merge', config]]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Invalid arguments/)
  }
})

test('firstParent replays merges on the main line instead of dropping merged branches', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'a.txt': 'a\n' })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  up.git('checkout', '-q', '-b', 'feature')
  up.commit('feature work', { 'f.txt': 'feature\n' })
  up.git('checkout', '-q', 'main')
  up.git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge feature')
  up.commit('direct', { 'b.txt': 'b\n' })
  const plan = firstParent => upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'up', path: 'upstream', ref: 'main', firstParent }] }))
  assert.deepEqual(byStatus(plan(false)), { clean: ['feature work', 'direct'] })
  const merged = plan(true)
  assert.deepEqual(byStatus(merged), { clean: ['Merge feature', 'direct'] })
  assert.deepEqual(merged.commits[0].files, ['f.txt'])
})

test('conflict briefs keep hunks for non-ASCII file names', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'café.py': lines(5) })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  fork.edit('café.py', 'line 3', 'fork 3')
  fork.commit('fork edit')
  up.edit('café.py', 'line 3', 'upstream 3')
  up.commit('upstream edit')
  const plan = upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'up', path: 'upstream' }] }))
  assert.deepEqual(plan.commits[0].conflicts, [{ file: 'café.py', type: 'contents', hunks: 1 }])
  assert.match(plan.briefs[0].files[0].hunks[0].text, /<<<<<<< fork\nfork 3\n\|\|\|\|\|\|\| upstream-parent\nline 3\n=======\nupstream 3\n>>>>>>> upstream/)
})

test('empty and duplicated files never imply fork renames', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', {
    'tests/plugins/__init__.py': '', 'tests/plugins/badges/__init__.py': '', 'tests/plugins/badges/test_badges.py': lines(12, 'badge'),
    'pkg/license.txt': 'MIT\n', 'pkg/core.py': lines(12, 'core'),
  })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  // A large refactor deletes the old test tree and adds unrelated empty packages elsewhere.
  fork.git('rm', '-q', '-r', 'tests')
  fork.commit('reorganize', { 'app/utils/__init__.py': '', 'app/events/__init__.py': '', 'app/events/views.py': lines(3, 'view') })
  up.edit('tests/plugins/badges/test_badges.py', 'badge 3\n', 'badge 3 fixed\n')
  up.commit('fix badges test')
  const plan = upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream' }] }))
  assert.deepEqual(plan.upstreams[0].renames, { files: 0, directories: [] })
  assert.equal(plan.commits[0].files.some(file => file.startsWith('app/')), false)
})

test('a moved since ref invalidates a reviewed plan even when both heads stay put', t => {
  const { up, config } = sharedFork(t)
  const spec = JSON.parse(fs.readFileSync(config))
  spec.upstreams[0].since = 'baseline'
  fs.writeFileSync(config, JSON.stringify(spec))
  up.git('branch', 'baseline', 'main~7')
  const plan = upstreamPlan(config)
  up.git('branch', '-f', 'baseline', 'main~6')
  assert.throws(() => upstreamApply(config, 'reviewed', { expect: plan.fingerprint }), /plan drift/)
})

test('a patch repeated within one upstream reaches merge simulation instead of becoming a duplicate', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'a.py': lines(10) })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  up.edit('a.py', 'line 4\n', 'line 4 fixed\n')
  const first = up.commit('fix line 4')
  up.git('revert', '--no-edit', first)
  up.edit('a.py', 'line 4\n', 'line 4 fixed\n')
  up.commit('reapply fix line 4')
  const config = w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream' }] })
  const plan = upstreamPlan(config)
  assert.deepEqual(plan.commits.map(row => row.status), ['clean', 'clean', 'clean'])
  upstreamApply(config, 'again')
  assert.match(w.repo('fork').git('show', 'again:a.py'), /line 4 fixed/)
})

test('git update-index silently replaces a file with a directory, so mapped trees check collisions first', t => {
  const w = workspace(t)
  const scratch = w.repo('scratch')
  const blob = execFileSync('git', ['-C', scratch.path, 'hash-object', '-w', '--stdin'], { input: 'x\n', encoding: 'utf8' }).trim()
  const env = { ...process.env, GIT_INDEX_FILE: join(w.root, 'index') }
  const index = input => execFileSync('git', ['-C', scratch.path, 'update-index', '-z', '--index-info'], { input, env })
  index('100644 ' + blob + '\ttarget\0')
  index('100644 ' + blob + '\ttarget/x\0')
  assert.equal(execFileSync('git', ['-C', scratch.path, 'ls-files'], { env, encoding: 'utf8' }), 'target/x\n')

  const up = w.repo('upstream')
  up.commit('base', { 'conf': lines(3, 'conf'), 'lib/x.py': lines(12, 'x'), 'a.py': lines(5) })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  fork.git('mv', 'lib', 'vendor')
  fork.commit('vendor the library')
  up.git('rm', '-q', 'conf')
  up.commit('conf becomes a directory', { 'conf/x': 'x\n' })
  up.commit('vendor marker', { 'vendor': 'marker\n' })
  const config = spec => w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream', ...spec }] })

  // The replacement is explicit in the upstream commit, so it applies as is.
  const plain = upstreamPlan(config({}))
  assert.equal(plain.commits[0].status, 'clean')
  // Excluding conf must not remove it implicitly when conf/x is added.
  const excluded = upstreamPlan(config({ exclude: ['conf'] }))
  assert.equal(excluded.commits[0].status, 'unsupported')
  assert.match(excluded.commits[0].reason, /collision at conf/)
  // vendor maps onto the fork's renamed directory and would replace vendor/x.py.
  assert.equal(plain.commits[1].status, 'unsupported')
  assert.match(plain.commits[1].reason, /collision at vendor/)
})

test('fork renames are detected in SHA-256 repositories', t => {
  const w = workspace(t)
  fs.mkdirSync(join(w.root, 'upstream'))
  execFileSync('git', ['init', '-q', '-b', 'main', '--object-format=sha256', join(w.root, 'upstream')])
  const up = w.repo('upstream')
  up.commit('base', { 'lib/util.py': lines(12, 'util'), 'keep.py': 'k\n' })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  assert.equal(fork.git('rev-parse', '--show-object-format'), 'sha256')
  fs.mkdirSync(join(fork.path, 'core'))
  fork.git('mv', 'lib/util.py', 'core/util.py')
  fork.commit('reorganize')
  up.edit('lib/util.py', 'util 3\n', 'util 3 fixed\n')
  up.commit('fix util')
  const plan = upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'upstream', path: 'upstream' }] }))
  assert.equal(plan.commits[0].status, 'clean')
  assert.deepEqual(plan.commits[0].files, ['core/util.py'])
})

const utf8 = value => Buffer.byteLength(JSON.stringify(value))
const wide = (count, label, width) => Array.from({ length: count }, (_, i) => label + ' ' + (i + 1) + ' ' + '漢'.repeat(width)).join('\n') + '\n'

test('conflict briefs are measured in UTF-8 bytes including messages and file metadata', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'a.py': wide(40, 'line', 100), 'b.py': lines(5) })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  fork.commit('fork edit', { 'a.py': wide(40, 'fork', 100), 'b.py': lines(5).replace('line 3', 'fork 3') })
  up.commit('upstream edit\n\n' + '説明'.repeat(1500), { 'a.py': wide(40, 'upstream', 100), 'b.py': lines(5).replace('line 3', 'upstream 3') })
  const plan = upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'up', path: 'upstream' }] }))
  const [brief] = plan.briefs
  assert.equal(plan.commits[0].status, 'conflict')
  assert.ok(utf8(brief) <= 16384, 'brief is ' + utf8(brief) + ' bytes')
  assert.ok(Buffer.byteLength(brief.message) <= 4096)
  assert.equal(brief.truncated, true)
  assert.deepEqual(brief.files.map(file => [file.file, file.hunks.length]), [['a.py', 0], ['b.py', 1]])
})

test('the plan caps all conflict briefs together in UTF-8 bytes', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  const files = Array.from({ length: 24 }, (_, i) => 'f' + i + '.py')
  up.commit('base', Object.fromEntries(files.map(file => [file, wide(40, 'line', 33)])))
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  w.repo('fork').commit('fork edit', Object.fromEntries(files.map(file => [file, wide(40, 'fork', 33)])))
  for (const file of files) up.commit('upstream ' + file, { [file]: wide(40, 'upstream', 33) })
  const plan = upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'up', path: 'upstream' }] }))
  assert.equal(plan.summary.conflict, 24)
  assert.ok(utf8(plan.briefs) <= 256 * 1024, 'briefs are ' + utf8(plan.briefs) + ' bytes')
  assert.ok(plan.briefs.every(brief => utf8(brief) <= 16384))
  assert.ok(plan.briefs.some(brief => brief.truncated))
  assert.equal(plan.briefs.length + (plan.briefsOmitted ?? 0), 24)
})

test('keepDeleted sends changes to fork-deleted paths through normal merge analysis', t => {
  const w = workspace(t)
  const up = w.repo('upstream')
  up.commit('base', { 'old/a.py': lines(12, 'a'), 'keep.py': lines(3) })
  execFileSync('git', ['clone', '-q', up.path, join(w.root, 'fork')])
  const fork = w.repo('fork')
  fork.git('rm', '-q', '-r', 'old')
  fork.commit('drop old')
  up.commit('add to old', { 'old/new.py': 'new\n' })
  up.edit('old/a.py', 'a 2\n', 'a 2 fixed\n')
  up.commit('fix old a')
  const plan = keepDeleted => upstreamPlan(w.config({ fork: { path: 'fork' }, upstreams: [{ name: 'up', path: 'upstream', keepDeleted }] }))
  assert.deepEqual(byStatus(plan(false)), { filtered: ['add to old', 'fix old a'] })
  const kept = plan(true)
  assert.deepEqual(byStatus(kept), { clean: ['add to old'], conflict: ['fix old a'] })
  assert.deepEqual(kept.commits[0].files, ['old/new.py'])
})
