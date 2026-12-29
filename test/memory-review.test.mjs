// Regression tests for the CodeRabbit review of PR #22.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { foldSessions, mergeDuplicates } from '../skills/orchestrator/scripts/memory.mjs'
import { keepPrompts } from '../skills/orchestrator/scripts/memory-hooks.mjs'
import { stripPrivate } from '../skills/orchestrator/scripts/memory-store.mjs'

const cli = resolve('bin/arnstack.mjs')

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'arnstack-review-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, CI: '1', ARNSTACK_LOCK_WAIT_MS: '15000' }
  const run = (cwd, args, { expected = 0, extraEnv } = {}) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env: { ...env, ...extraEnv } })
    assert.equal(result.status, expected, result.stderr + result.stdout)
    return result
  }
  const json = (cwd, args, options) => JSON.parse(run(cwd, args, options).stdout)
  const hook = (agent, event, payload, extraEnv) => {
    const result = spawnSync(process.execPath, [cli, 'memory', 'hook', agent, event], {
      cwd: root, encoding: 'utf8', input: JSON.stringify(payload), env: { ...env, ...extraEnv },
    })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const repo = (name, files = {}) => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    execFileSync('git', ['init', '-q', dir])
    for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
    return dir
  }
  return { root, home, env, run, json, hook, repo, store: join(home, '.arnstack') }
}
const context = output => output ? JSON.parse(output).hookSpecificOutput.additionalContext : ''

test('prompt retention never exceeds the cap, even for caps of 1 to 3', () => {
  const prompts = Array.from({ length: 10 }, (_, i) => i)
  assert.deepEqual(keepPrompts(prompts, 1), [9])
  assert.deepEqual(keepPrompts(prompts, 2), [0, 9])
  assert.deepEqual(keepPrompts(prompts, 3), [0, 8, 9])
  assert.deepEqual(keepPrompts(prompts, 4), [0, 1, 8, 9])
  assert.deepEqual(keepPrompts(prompts, 8), [0, 1, 2, 5, 6, 7, 8, 9])
  assert.deepEqual(keepPrompts([1, 2], 3), [1, 2])
})

test('pending compaction notes that did not fit stay pending for later prompts', t => {
  const { json, hook, repo } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  json(app, ['memory', 'config', 'promptBudget', '250'])
  json(app, ['memory', 'config', 'promptsPerSession', '2'])
  const bullets = ['Alpha service runs on port 4100 in development', 'Beta queue retries jobs three times with backoff',
    'Gamma reports export to the analytics bucket nightly']
  hook('claude', 'post-compact', { session_id: 's', cwd: app, compact_summary: 'Work.\n## Durable memory\n' + bullets.map(b => '- ' + b).join('\n') })
  const seen = []
  for (let i = 0; i < 5; i++) {
    const text = context(hook('claude', 'prompt', { session_id: 's', cwd: app, prompt: `next step number ${i}` }))
    for (const b of bullets) if (text.includes(b.slice(0, 20))) seen.push(b)
  }
  assert.deepEqual([...new Set(seen)].sort(), [...bullets].sort())
  assert.equal(seen.length, 3, 'each note is delivered exactly once')
  const [session] = json(app, ['memory', 'sessions']).sessions
  assert.equal(session.pending, undefined)
  assert.equal(session.prompts.length, 2)
})

test('pausing memory rewrites the Kiro steering snapshot at once', t => {
  const { json, run, home, root } = fixture(t)
  mkdirSync(join(home, '.kiro'))
  const app = join(root, 'app')
  mkdirSync(app)
  execFileSync('git', ['init', '-q', app])
  json(app, ['memory', 'note', 'Global preference to keep in Kiro', '--global'])
  json(app, ['memory', 'hooks', 'install', '--agent', 'kiro'])
  const steering = join(home, '.kiro/steering/arnstack-memory.md')
  assert.match(readFileSync(steering, 'utf8'), /Global preference to keep in Kiro/)
  json(app, ['memory', 'config', 'enabled', 'false'])
  assert.doesNotMatch(readFileSync(steering, 'utf8'), /Global preference/)
  assert.match(readFileSync(steering, 'utf8'), /paused/)
  json(app, ['memory', 'config', 'enabled', 'true'])
  assert.match(readFileSync(steering, 'utf8'), /Global preference to keep in Kiro/)
  run(app, ['memory', 'context'])
})

test('a paused memory gives no fallback context and writes nothing', t => {
  const { run, json, repo, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  assert.equal(run(app, ['memory', 'context'], { extraEnv: { ARNSTACK_MEMORY: 'off' } }).stdout.trim(), '(Memory is paused.)')
  assert.ok(!existsSync(join(store, 'global/workspace.json')))
  json(app, ['memory', 'note', 'Visible only while memory is on'])
  json(app, ['memory', 'config', 'enabled', 'false'])
  assert.equal(run(app, ['memory', 'context']).stdout.trim(), '(Memory is paused.)')
  assert.equal(json(app, ['memory', 'status']).enabled, false)
})

test('maintenance records completion only after it runs and a fresh claim blocks a second run', t => {
  const { hook, repo, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'first prompt to create the store' })
  writeFileSync(join(store, 'global/maintenance.json'), JSON.stringify({ claimedAt: new Date().toISOString(), pid: 1 }))
  hook('claude', 'session-end', { session_id: 'a', cwd: app }, { ARNSTACK_MEMORY_INLINE_MAINTENANCE: '1' })
  assert.ok(!existsSync(join(store, 'global/last-compact.json')), 'a claimed run is not repeated or recorded')
  writeFileSync(join(store, 'global/maintenance.json'), JSON.stringify({ claimedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(), pid: 1 }))
  hook('claude', 'session-end', { session_id: 'a', cwd: app }, { ARNSTACK_MEMORY_INLINE_MAINTENANCE: '1' })
  assert.ok(existsSync(join(store, 'global/last-compact.json')), 'an abandoned claim is retried and completion is recorded')
  assert.ok(!existsSync(join(store, 'global/maintenance.json')), 'the claim is released')
})

test('locks with a live owner are kept regardless of age, and ownerless locks are recovered', t => {
  const { hook, repo, json, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'create the session store first' })
  const id = json(app, ['memory', 'workspace']).projects[0].id
  const lock = join(store, 'projects', id, 'sessions.json.lock')
  const old = new Date(Date.now() - 60 * 1000)
  mkdirSync(lock)
  writeFileSync(join(lock, 'owner'), JSON.stringify({ pid: process.pid, token: 'live', at: Date.now() }))
  utimesSync(lock, old, old)
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'prompt while an old live lock is held' }, { ARNSTACK_LOCK_WAIT_MS: '800' })
  assert.ok(existsSync(join(lock, 'owner')), 'a live owner keeps its lock')
  assert.equal(json(app, ['memory', 'sessions']).sessions[0].prompts.length, 1)
  rmSync(join(lock, 'owner'))
  mkdirSync(join(lock, 'owner'))
  utimesSync(lock, old, old)
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'prompt while the owner cannot be read' }, { ARNSTACK_LOCK_WAIT_MS: '800' })
  assert.ok(existsSync(lock), 'an unreadable owner is inconclusive, so the lock stays')
  rmSync(join(lock, 'owner'), { recursive: true })
  utimesSync(lock, old, old)
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'prompt after the owner vanished' })
  assert.equal(json(app, ['memory', 'sessions']).sessions[0].prompts.length, 2, 'an ownerless old lock is recovered')
})

test('memory files that cannot be read are reported, not quarantined', t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs a non-root POSIX user')
  const { run, json, repo, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  json(app, ['memory', 'note', 'Readable note'])
  const id = json(app, ['memory', 'workspace']).projects[0].id
  const path = join(store, 'projects', id, 'notes.json')
  chmodSync(path, 0o000)
  run(app, ['memory', 'notes'], { expected: 1 })
  chmodSync(path, 0o600)
  assert.ok(!readdirSync(join(store, 'projects', id)).some(f => f.includes('.corrupt-')))
})

test('private blocks are stripped in linear time and root exclusions cover everything', t => {
  const started = Date.now()
  assert.equal(stripPrivate('<private>'.repeat(200000) + 'tail'), '[private]')
  assert.ok(Date.now() - started < 1000, 'took ' + (Date.now() - started))
  assert.equal(stripPrivate('a <private>x</private> b <PRIVATE>y</Private> c'), 'a [private] b [private] c')
  const { json, hook, repo } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  json(app, ['memory', 'config', 'excludePaths', '/'])
  hook('claude', 'prompt', { session_id: 'a', cwd: app, prompt: 'nothing should be captured anywhere' })
  assert.equal(json(app, ['memory', 'workspace']).projects.length, 0)
})

test('wipe removes rollups in the global pool too', t => {
  const { json, hook, root, store } = fixture(t)
  const scratch = join(root, 'scratch')
  mkdirSync(scratch)
  json(scratch, ['memory', 'config', 'sessionsPerProject', '5'])
  for (let i = 0; i < 7; i++) hook('claude', 'prompt', { session_id: 'g' + i, cwd: scratch, prompt: `loose prompt number ${i}` })
  assert.ok(existsSync(join(store, 'global/rollup.json')))
  json(scratch, ['memory', 'wipe', '--global', '--yes'])
  assert.ok(!existsSync(join(store, 'global/rollup.json')))
  assert.equal(json(scratch, ['memory', 'config', 'sessionsPerProject']).sessionsPerProject, 5, 'configuration stays')
})

test('learned facts from an earlier commit stay out of context and recall until re-verified', t => {
  const { json, run, hook, repo } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: app })
  git('commit', '-q', '--allow-empty', '-m', 'one')
  run(app, ['init'])
  run(app, ['memory', 'learn', 'build', 'npm run build:prod', '--evidence', 'ran green'])
  assert.match(context(hook('claude', 'session-start', { session_id: 'a', cwd: app, source: 'startup' })), /build:prod/)
  assert.equal(json(app, ['recall', 'npm build prod']).results.filter(r => r.type === 'fact').length, 1)
  git('commit', '-q', '--allow-empty', '-m', 'two')
  assert.doesNotMatch(context(hook('claude', 'session-start', { session_id: 'b', cwd: app, source: 'startup' })), /build:prod/)
  assert.equal(json(app, ['recall', 'npm build prod']).results.filter(r => r.type === 'fact').length, 0)
  run(app, ['memory', 'learn', 'build', 'npm run build:prod', '--evidence', 'ran green again'])
  assert.match(context(hook('claude', 'session-start', { session_id: 'c', cwd: app, source: 'startup' })), /build:prod/)
})

test('folding is idempotent and keeps sessions that changed after the snapshot', () => {
  const s = { id: 'claude:a', startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', agent: 'claude', prompts: [{ text: 'refactor exporter module' }] }
  const once = foldSessions({}, [s])
  const twice = foldSessions(once, [s])
  assert.equal(twice.sessions, 1)
  assert.equal(twice.terms.exporter, 1)
})

test('a failed fold leaves sessions in place and the next fold counts each session once', t => {
  const { json, hook, repo, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  for (let i = 0; i < 5; i++) hook('claude', 'prompt', { session_id: 's' + i, cwd: app, prompt: `prompt for session ${i} about exporter` })
  json(app, ['memory', 'config', 'sessionsPerProject', '5'])
  const id = json(app, ['memory', 'workspace']).projects[0].id
  const rollupLock = join(store, 'projects', id, 'rollup.json.lock')
  mkdirSync(rollupLock)
  writeFileSync(join(rollupLock, 'owner'), JSON.stringify({ pid: process.pid, token: 'live', at: Date.now() }))
  hook('claude', 'prompt', { session_id: 's5', cwd: app, prompt: 'a sixth session while the rollup is busy' }, { ARNSTACK_LOCK_WAIT_MS: '500' })
  assert.equal(json(app, ['memory', 'sessions']).sessions.length, 6, 'nothing is removed before it is folded')
  rmSync(rollupLock, { recursive: true })
  hook('claude', 'prompt', { session_id: 's6', cwd: app, prompt: 'a seventh session after the rollup frees up' })
  assert.equal(json(app, ['memory', 'sessions']).sessions.length, 5)
  const rollup = JSON.parse(readFileSync(join(store, 'projects', id, 'rollup.json'), 'utf8'))
  assert.equal(rollup.sessions, 2)
  json(app, ['memory', 'compact'])
  assert.equal(JSON.parse(readFileSync(join(store, 'projects', id, 'rollup.json'), 'utf8')).sessions, 2)
})

test('automatic notes never replace user wording or gain user authority', t => {
  const user = { id: 'u', kind: 'fact', text: 'Deploys go out on Tuesdays only', origin: 'user', hits: 1, tags: ['ops'], updatedAt: '2026-01-01T00:00:00Z' }
  const auto = { id: 'a', kind: 'fact', text: 'deploys go out on tuesdays only.', origin: 'compaction', hits: 2, tags: [], updatedAt: '2026-02-01T00:00:00Z' }
  const { kept } = mergeDuplicates([user, auto])
  assert.equal(kept.length, 1)
  assert.equal(kept[0].text, 'Deploys go out on Tuesdays only')
  assert.equal(kept[0].origin, 'user')
  assert.equal(kept[0].hits, 3)
  const autoOnly = mergeDuplicates([{ ...auto, id: 'b', updatedAt: '2026-03-01T00:00:00Z' }, auto]).kept
  assert.equal(autoOnly[0].origin, 'compaction')

  const { json, hook, repo } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  json(app, ['memory', 'note', 'Deploys go out on Tuesdays only', '--kind', 'context'])
  hook('claude', 'post-compact', { session_id: 's', cwd: app, compact_summary: 'Work.\n## Durable memory\n- deploys go out on tuesdays only.' })
  const [note] = json(app, ['memory', 'notes']).project.notes
  assert.equal(note.text, 'Deploys go out on Tuesdays only')
  assert.equal(note.origin, 'user')
})

test('markdown export includes only the pools the scope selects', t => {
  const { json, run, repo } = fixture(t)
  const a = repo('a', { 'package.json': '{"name":"alpha"}' })
  const b = repo('b', { 'package.json': '{"name":"beta"}' })
  json(a, ['memory', 'note', 'Alpha-only project note'])
  json(b, ['memory', 'note', 'Beta-only project note'])
  json(a, ['memory', 'note', 'Global note for every project', '--global'])
  const project = run(a, ['memory', 'export', '--project']).stdout
  assert.match(project, /Alpha-only/)
  assert.doesNotMatch(project, /Beta-only|Global note/)
  const global = run(a, ['memory', 'export', '--global']).stdout
  assert.match(global, /Global note/)
  assert.doesNotMatch(global, /Alpha-only|Beta-only/)
  const all = run(a, ['memory', 'export']).stdout
  for (const text of ['Alpha-only', 'Beta-only', 'Global note']) assert.match(all, new RegExp(text))
})

test('full and compact briefs respect memory pause and project exclusions for every record type', t => {
  const { json, run, repo, root } = fixture(t)
  const app = repo('app', {
    'BRD.md': 'R1 confirm the order',
    'plan.json': JSON.stringify({ design: 'order checks', items: [
      { id: 'api', requirement: 'R1', condition: 'Confirm the order' },
    ] }),
  })
  run(app, ['run'])
  run(app, ['flow', 'plan', '--file', 'plan.json'])
  json(app, ['memory', 'note', 'Project note for the brief'])
  json(app, ['memory', 'note', 'Global note for the brief', '--global'])
  json(app, ['memory', 'learn', 'verify', 'Run order tests', '--evidence', 'passed'])
  json(app, ['memory', 'lesson', 'double charge', 'Keep orders idempotent'])
  const pref = json(app, ['memory', 'lesson', 'verification', 'Run focused tests', '--scope', 'global'])
  json(app, ['memory', 'promote', pref.candidate.id, '--yes'])
  const brief = (args, extraEnv) => json(app, ['flow', 'brief', 'api', ...args], { extraEnv }).memory
  for (const args of [[], ['--compact']]) {
    const memory = brief(args)
    assert.deepEqual(memory.notes.map(n => n.scope).sort(), ['global', 'project'])
    assert.equal(memory.verifiedFacts[0].value, 'Run order tests')
    assert.equal(memory.lessons[0].rule, 'Keep orders idempotent')
    assert.equal(brief(args, { ARNSTACK_MEMORY: 'off' }), undefined)
  }
  json(app, ['memory', 'config', 'excludePaths', root])
  for (const args of [[], ['--compact']]) {
    const memory = brief(args)
    assert.deepEqual(memory.notes.map(n => n.scope), ['global'])
    assert.equal(memory.globalPreferences[0].rule, 'Run focused tests')
    assert.deepEqual(memory.verifiedFacts, [])
    assert.deepEqual(memory.lessons, [])
  }
})
