import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { durableBullets, foldSessions } from '../skills/orchestrator/scripts/memory.mjs'
import { formatOutput, mergeHooks, mergeRulesBlock, normalizeInput, transcriptFiles } from '../skills/orchestrator/scripts/memory-hooks.mjs'
import { rank, redact, relativePath, sanitizeRemote, similarity, tokens } from '../skills/orchestrator/scripts/memory-store.mjs'

const cli = resolve('bin/arnstack.mjs')

function fixture(t, { agents = [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'arnstack-memory-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  for (const dir of agents) mkdirSync(join(home, dir), { recursive: true })
  const env = { HOME: home, PATH: process.env.PATH, DISABLE_TELEMETRY: '1', CI: '1' }
  const run = (cwd, args, { expected = 0, input, extraEnv } = {}) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', input, env: { ...env, ...extraEnv } })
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

const context = output => JSON.parse(output).hookSpecificOutput.additionalContext

test('redaction strips secrets, private blocks and our own injected context', () => {
  const text = redact('key sk-abcdefghijklmnopqrstuvwx and ghp_abcdefghijklmnopqrstuvwxyz012345 url https://bob:hunter22@example.org/x ' +
    'password=supersecret1 <private>card 4242</private> <arnstack-memory>old</arnstack-memory> Bearer abcdefghijklmnopqrstu jwt ' +
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop')
  for (const leak of ['sk-abcdef', 'ghp_', 'hunter22', 'supersecret1', '4242', 'old', 'abcdefghijklmnopqrstu', 'eyJhbGci']) {
    assert.ok(!text.includes(leak), leak + ' leaked in ' + text)
  }
  assert.match(text, /\[private\]/)
  assert.equal(redact('api_key=your_key_here'), 'api_key=your_key_here')
  assert.equal(sanitizeRemote('https://user:token@github.com/acme/app.git'), 'github.com/acme/app')
  assert.equal(sanitizeRemote('git@github.com:acme/app.git'), 'github.com/acme/app')
})

test('search ranks relevant text, merges near duplicates and keeps paths inside the project', () => {
  assert.deepEqual(tokens('Fixing the loginButton handlers'), ['fix', 'login', 'button', 'handler'])
  const ranked = rank([{ id: 'a', text: 'stripe checkout webhook' }, { id: 'b', text: 'css grid layout' }, { id: 'c', text: 'stripe' }], 'stripe webhook')
  assert.deepEqual(ranked.map(r => r.id), ['a', 'c'])
  assert.ok(similarity('Use pnpm for installs', 'use pnpm for installs!') > 0.8)
  assert.equal(relativePath('/repo', '/repo/src/a.ts'), 'src/a.ts')
  assert.equal(relativePath('/repo', '/etc/passwd'), null)
  assert.equal(relativePath('/repo', '../x'), null)
  assert.deepEqual(durableBullets('Summary text\n\n## Durable memory\n- Uses pnpm workspaces\n- Deploys with fly.io from main\n\n## Next\n- ignore'),
    ['Uses pnpm workspaces', 'Deploys with fly.io from main'])
  assert.deepEqual(durableBullets('## Durable memory\nNone.'), [])
  const rollup = foldSessions({}, [{ startedAt: '2026-01-01', updatedAt: '2026-01-02', agent: 'claude', prompts: [{ text: 'refactor billing module' }], files: ['a.ts'], outcome: 'done' }])
  assert.equal(rollup.sessions, 1)
  assert.equal(rollup.files['a.ts'], 1)
  assert.equal(rollup.highlights[0].text, 'done')
})

test('hook payloads from different agents normalize to one shape and format per agent', () => {
  const claude = normalizeInput('claude', { session_id: 's', cwd: '/x', source: 'compact', compact_summary: 'sum', agent_id: 'sub' })
  assert.deepEqual([claude.sessionId, claude.cwd, claude.source, claude.summary, claude.subagent], ['s', '/x', 'compact', 'sum', true])
  const gemini = normalizeInput('gemini', { prompt_response: 'answer' }, { GEMINI_SESSION_ID: 'g', GEMINI_PROJECT_DIR: '/g' })
  assert.deepEqual([gemini.sessionId, gemini.cwd, gemini.lastMessage], ['g', '/g', 'answer'])
  const kiro = normalizeInput('kiro', { hook_event_name: 'UserPromptSubmit' }, { USER_PROMPT: 'hello there' })
  assert.equal(kiro.prompt, 'hello there')
  assert.equal(formatOutput('gemini', 'stop', ''), '{}')
  assert.equal(JSON.parse(formatOutput('gemini', 'prompt', 'ctx')).hookSpecificOutput.hookEventName, 'BeforeAgent')
  assert.equal(JSON.parse(formatOutput('codex', 'prompt', 'ctx')).hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.equal(formatOutput('kiro', 'session-start', 'ctx'), 'ctx')
  assert.equal(formatOutput('codex', 'pre-compact', 'steer'), '')
  assert.equal(formatOutput('claude', 'pre-compact', 'steer'), 'steer')
})

test('notes live per project or globally, refuse secrets and merge duplicates', t => {
  const { json, run, repo, root } = fixture(t)
  const shop = repo('shop', { 'package.json': '{"name":"shop","description":"Online shop","dependencies":{"next":"1"},"scripts":{"test":"x"}}' })
  const first = json(shop, ['memory', 'note', 'We use Stripe Checkout for payments', '--kind', 'decision', '--tag', 'billing'])
  assert.equal(first.added, true)
  assert.equal(json(shop, ['memory', 'note', 'we use stripe checkout for payments.', '--kind', 'decision']).updated, true)
  json(shop, ['memory', 'note', 'Keep replies short', '--global', '--kind', 'preference'])
  assert.match(run(shop, ['memory', 'note', 'token ghp_abcdefghijklmnopqrstuvwxyz0123'], { expected: 1 }).stderr, /Secrets/)
  run(root, ['memory', 'note', 'outside any project'], { expected: 1 })
  const notes = json(shop, ['memory', 'notes', '--all'])
  assert.equal(notes.project.notes.length, 1)
  assert.deepEqual(notes.project.notes[0].tags, ['billing'])
  assert.equal(notes.global.length, 1)
  const removed = json(shop, ['memory', 'remove', first.note.id])
  assert.equal(removed.removed, true)
  assert.equal(json(shop, ['memory', 'notes']).project.notes.length, 0)
  run(shop, ['memory', 'remove', 'nope'], { expected: 1 })
})

test('session start injects the project profile, notes, global notes and other projects within budget', t => {
  const { json, hook, repo, run } = fixture(t)
  const shop = repo('shop', { 'package.json': '{"name":"shop","description":"Online shop","dependencies":{"next":"1"},"scripts":{"test":"x"}}' })
  const api = repo('api', { 'pyproject.toml': '[project]\nname = "billing-api"\ndependencies = ["fastapi"]\n' })
  json(shop, ['memory', 'note', 'Checkout uses Stripe hosted pages', '--kind', 'decision'])
  json(api, ['memory', 'note', 'Prefer small focused PRs', '--global', '--kind', 'preference'])
  hook('claude', 'prompt', { session_id: 'a', cwd: api, prompt: 'Add an invoices endpoint to the billing API' })

  const start = context(hook('claude', 'session-start', { session_id: 'b', cwd: shop, source: 'startup' }))
  assert.match(start, /^<arnstack-memory>/)
  assert.match(start, /## This project: shop/)
  assert.match(start, /stack node, next\.js/)
  assert.match(start, /About: Online shop/)
  assert.match(start, /Checkout uses Stripe hosted pages/)
  assert.match(start, /Prefer small focused PRs/)
  assert.match(start, /billing-api — .*api — python, fastapi — last: "Add an invoices endpoint/)
  assert.equal(hook('claude', 'session-start', { session_id: 'b', cwd: shop, source: 'resume' }), '')

  for (let i = 0; i < 40; i++) json(shop, ['memory', 'note', `Distinct fact number ${i} about module alpha${i} beta${i}`])
  const small = context(hook('codex', 'session-start', { session_id: 'c', cwd: shop, source: 'startup' }))
  assert.ok(small.length <= 6000, String(small.length))
  const kiro = hook('kiro', 'session-start', { session_id: 'd', cwd: shop })
  assert.ok(kiro.length <= 2900 && kiro.startsWith('<arnstack-memory>'), String(kiro.length))
  const printed = run(shop, ['memory', 'context', '--budget', '800']).stdout
  assert.ok(printed.startsWith('<arnstack-memory>') && printed.length <= 802, String(printed.length))
})

test('prompts are captured privately and relevant memory from other projects is injected once', t => {
  const { json, hook, repo } = fixture(t)
  const shop = repo('shop', { 'package.json': '{"name":"shop"}' })
  const api = repo('api', { 'go.mod': 'module github.com/acme/billing\n' })
  json(shop, ['memory', 'note', 'Stripe webhooks are verified with the signing secret from the environment', '--kind', 'decision'])

  const prompt = 'Wire Stripe webhooks verification here <private>acct 99887766</private> with sk-abcdefghijklmnopqrstuvwxyz'
  const first = context(hook('claude', 'prompt', { session_id: 's', cwd: api, prompt }))
  assert.match(first, /project shop · note decision/)
  assert.match(first, /signing secret/)
  assert.equal(hook('claude', 'prompt', { session_id: 's', cwd: api, prompt: 'Stripe webhooks verification again please now' }), '')
  assert.equal(hook('claude', 'prompt', { session_id: 's', cwd: api, prompt: '/compact' }), '')
  assert.equal(hook('claude', 'prompt', { session_id: 't', cwd: api, prompt: 'write a haiku about autumn leaves falling' }), '')

  const sessions = json(api, ['memory', 'sessions']).sessions
  assert.equal(sessions.length, 2)
  assert.equal(sessions.find(x => x.id === 'claude:s').prompts.length, 2)
  const saved = JSON.stringify(sessions)
  assert.ok(!saved.includes('99887766') && !saved.includes('sk-abcdef'), saved)
  assert.match(saved, /\[private\]/)
  assert.equal(json(api, ['memory', 'workspace']).projects.find(p => p.root === api).name, 'billing')
  hook('claude', 'prompt', { session_id: 'sub', cwd: api, prompt: 'subagent prompt text here', agent_id: 'x' })
  assert.equal(json(api, ['memory', 'sessions']).sessions.length, 2)
})

test('host compaction is steered, captured as durable notes and re-injected', t => {
  const { json, hook, repo, root } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  assert.match(hook('claude', 'pre-compact', { session_id: 's', cwd: app, trigger: 'auto' }), /## Durable memory/)
  assert.equal(hook('codex', 'pre-compact', { session_id: 's', cwd: app }), '')
  const summaryPath = join(root, 'summary.md')
  writeFileSync(summaryPath, 'Working on the importer.\n\n## Durable memory\n- Importer batches rows in chunks of 500\n- CI runs npm test on Node 22\n')
  hook('kiro', 'post-compact', { session_id: 'k', cwd: app, summary_path: summaryPath })
  hook('claude', 'post-compact', { session_id: 's', cwd: app, compact_summary: 'The user is refactoring the parser.\n## Durable memory\n- Parser lives in src/parse.ts' })
  const notes = json(app, ['memory', 'notes']).project.notes.map(n => n.text)
  assert.deepEqual(notes.sort(), ['CI runs npm test on Node 22', 'Importer batches rows in chunks of 500', 'Parser lives in src/parse.ts'])
  const sessions = json(app, ['memory', 'sessions']).sessions
  assert.equal(sessions.find(s => s.id === 'claude:s').summaryHead, 'The user is refactoring the parser.')
  const after = context(hook('claude', 'session-start', { session_id: 's', cwd: app, source: 'compact' }))
  assert.match(after, /Parser lives in src\/parse\.ts/)
  assert.match(after, /summary: The user is refactoring the parser/)
})

test('stop and session end record outcomes and touched files from transcripts', t => {
  const { json, hook, repo, root } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  const transcript = join(root, 'session.jsonl')
  writeFileSync(transcript, [
    { type: 'user', message: { role: 'user', content: 'secret words that must not be stored' } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: join(app, 'src/a.ts') } }] } },
    { type: 'response_item', payload: { type: 'function_call', name: 'apply_patch', arguments: JSON.stringify({ input: '*** Update File: src/b.ts\n' }) } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/etc/hosts' } }] } },
  ].map(l => JSON.stringify(l)).join('\n'))
  hook('codex', 'stop', { session_id: 's', cwd: app, transcript_path: transcript, last_assistant_message: 'Refactored a.ts and b.ts; tests pass. token=abcdefghijk123' })
  hook('codex', 'session-end', { session_id: 's', cwd: app, transcript_path: transcript })
  const [session] = json(app, ['memory', 'sessions']).sessions
  assert.deepEqual(session.files.sort(), ['src/a.ts', 'src/b.ts'])
  assert.match(session.outcome, /^Refactored a\.ts and b\.ts; tests pass\. token=\[REDACTED\]$/)
  assert.ok(session.endedAt)
  assert.ok(!JSON.stringify(session).includes('secret words'))
  assert.deepEqual(transcriptFiles(transcript, app).sort(), ['src/a.ts', 'src/b.ts'])
})

test('recall searches every project and the global pool with scope flags', t => {
  const { json, hook, repo, run } = fixture(t)
  const web = repo('web', { 'package.json': '{"name":"web"}' })
  const ml = repo('ml', { 'requirements.txt': 'torch\n' })
  json(web, ['memory', 'note', 'Tailwind theme tokens live in styles/tokens.css', '--kind', 'fact'])
  json(ml, ['memory', 'note', 'Training uses mixed precision on the A100 box', '--kind', 'fact'])
  json(ml, ['memory', 'note', 'Name branches feat/<topic>', '--global', '--kind', 'preference'])
  hook('codex', 'prompt', { session_id: 'z', cwd: ml, prompt: 'speed up training loop with mixed precision' })
  const all = json(web, ['recall', 'mixed precision training'])
  assert.equal(all.results[0].project, 'ml')
  assert.equal(json(web, ['recall', 'mixed precision training', '--project']).results.length, 0)
  assert.equal(json(web, ['recall', 'branch naming feat topic', '--global']).results[0].scope, 'global')
  run(web, ['recall', 'x', '--global', '--all'], { expected: 1 })
  run(web, ['recall'], { expected: 1 })
})

test('memory respects pause switches, excluded paths and projects with learning off', t => {
  const { json, hook, repo, run } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  const priv = repo('private-client', { 'package.json': '{"name":"client"}' })
  json(app, ['memory', 'note', 'Shared fact for everyone', '--global'])
  assert.equal(hook('claude', 'session-start', { session_id: 'a', cwd: app, source: 'startup' }, { ARNSTACK_MEMORY: 'off' }), '')
  assert.equal(hook('gemini', 'session-start', { session_id: 'a', cwd: app }, { ARNSTACK_MEMORY: 'off' }), '{}')

  run(priv, ['init', '--learning', 'off'])
  hook('claude', 'prompt', { session_id: 'p', cwd: priv, prompt: 'confidential client roadmap details here' })
  const start = context(hook('claude', 'session-start', { session_id: 'p', cwd: priv, source: 'startup' }))
  assert.doesNotMatch(start, /This project/)
  assert.doesNotMatch(JSON.stringify(json(app, ['memory', 'workspace'])), /private-client|confidential/)
  run(priv, ['memory', 'note', 'x y z'], { expected: 1 })

  json(app, ['memory', 'config', 'excludePaths', app])
  hook('claude', 'prompt', { session_id: 'e', cwd: app, prompt: 'excluded project prompt text' })
  run(app, ['memory', 'sessions'], { expected: 0 })
  assert.equal(json(app, ['memory', 'sessions']).sessions.length, 0)
  json(app, ['memory', 'config', 'excludePaths', ''])

  json(app, ['memory', 'config', 'enabled', 'false'])
  assert.equal(hook('codex', 'session-start', { session_id: 'x', cwd: app }), '')
  run(app, ['memory', 'note', 'blocked while paused'], { expected: 1 })
  json(app, ['memory', 'config', 'enabled', 'true'])
  run(app, ['memory', 'config', 'startBudget', '20'], { expected: 1 })
  run(app, ['memory', 'config', 'bogus', '1'], { expected: 1 })
})

test('old sessions fold into a rollup and compaction merges duplicate notes', t => {
  const { json, hook, repo, store } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  json(app, ['memory', 'config', 'sessionsPerProject', '5'])
  for (let i = 0; i < 8; i++) hook('claude', 'prompt', { session_id: 's' + i, cwd: app, prompt: `implement feature number ${i} in the exporter` })
  const sessions = json(app, ['memory', 'sessions']).sessions
  assert.equal(sessions.length, 5)
  const id = json(app, ['memory', 'workspace']).projects[0].id
  const rollup = JSON.parse(readFileSync(join(store, 'projects', id, 'rollup.json'), 'utf8'))
  assert.equal(rollup.sessions, 3)
  assert.ok(rollup.terms.exporter >= 3)
  const notesPath = join(store, 'projects', id, 'notes.json')
  const notes = { items: [] }
  const base = { scope: 'project', kind: 'fact', tags: [], origin: 'agent', pinned: false, hits: 1, createdAt: '2026-01-01T00:00:00Z' }
  notes.items = [{ ...base, id: 'a', text: 'Exports run nightly at 2am', updatedAt: '2026-01-01T00:00:00Z' },
    { ...base, id: 'b', text: 'exports run nightly at 2am.', updatedAt: '2026-02-01T00:00:00Z' }]
  writeFileSync(notesPath, JSON.stringify(notes))
  assert.equal(json(app, ['memory', 'compact', '--dry-run']).mergedNotes, 1)
  assert.equal(json(app, ['memory', 'compact']).mergedNotes, 1)
  const merged = json(app, ['memory', 'notes']).project.notes
  assert.equal(merged.length, 1)
  assert.equal(merged[0].hits, 2)
  const start = context(hook('claude', 'session-start', { session_id: 'n', cwd: app, source: 'startup' }))
  assert.match(start, /earlier sessions since/)
})

test('concurrent hooks for one session keep every prompt', async t => {
  const { env, repo, json } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  const runOne = i => new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, 'memory', 'hook', 'claude', 'prompt'], { cwd: app, env })
    child.on('error', fail)
    child.on('close', code => code === 0 ? done() : fail(Error('exit ' + code)))
    child.stdin.end(JSON.stringify({ session_id: 'same', cwd: app, prompt: `parallel prompt number ${i} for the parser` }))
  })
  await Promise.all(Array.from({ length: 8 }, (_, i) => runOne(i)))
  const [session] = json(app, ['memory', 'sessions']).sessions
  assert.equal(session.prompts.length, 8)
})

test('hook installers merge with existing agent settings, stay idempotent and uninstall cleanly', t => {
  const { home, json, run, root, store } = fixture(t, { agents: ['.claude', '.codex', '.gemini/antigravity', '.kiro'] })
  const claudeSettings = join(home, '.claude/settings.json')
  writeFileSync(claudeSettings, JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }))
  writeFileSync(join(home, '.gemini/GEMINI.md'), '# My rules\n\nBe kind.\n')
  const preview = json(root, ['memory', 'hooks', 'install', '--dry-run'])
  assert.deepEqual(preview.agents.map(a => a.agent).sort(), ['antigravity', 'claude', 'codex', 'gemini', 'kiro'])
  assert.ok(!existsSync(join(store, 'runtime')))
  json(root, ['memory', 'hooks', 'install'])
  json(root, ['memory', 'hooks', 'install'])

  const claude = JSON.parse(readFileSync(claudeSettings, 'utf8'))
  assert.equal(claude.model, 'opus')
  assert.equal(claude.hooks.Stop.length, 2)
  assert.equal(claude.hooks.Stop[0].hooks[0].command, 'say done')
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreCompact', 'PostCompact', 'Stop', 'SessionEnd']) {
    assert.equal(claude.hooks[event].flatMap(g => g.hooks).filter(h => h.command.includes('memory-hook.mjs')).length, 1, event)
  }
  assert.ok(existsSync(claudeSettings + '.arnstack-backup'))
  const codex = JSON.parse(readFileSync(join(home, '.codex/hooks.json'), 'utf8'))
  assert.deepEqual(Object.keys(codex.hooks).sort(), ['PostCompact', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit'])
  const gemini = JSON.parse(readFileSync(join(home, '.gemini/settings.json'), 'utf8'))
  assert.equal(gemini.hooks.BeforeAgent[0].hooks[0].name, 'arnstack-memory')
  assert.ok(gemini.hooks.SessionStart[0].hooks[0].timeout >= 1000)
  const kiro = JSON.parse(readFileSync(join(home, '.kiro/hooks/arnstack-memory.json'), 'utf8'))
  assert.equal(kiro.version, 'v1')
  assert.deepEqual(kiro.hooks.map(h => h.trigger), ['SessionStart', 'UserPromptSubmit', 'PreCompact', 'PostCompact', 'Stop', 'SessionEnd'])
  assert.match(readFileSync(join(home, '.kiro/steering/arnstack-memory.md'), 'utf8'), /^---\ninclusion: always\n---/)
  const rules = readFileSync(join(home, '.gemini/GEMINI.md'), 'utf8')
  assert.equal(rules.split('arnstack-memory:start').length, 2)
  assert.match(rules, /^# My rules\n\nBe kind\.\n\n<!-- arnstack-memory:start -->/)
  if (process.platform !== 'win32') assert.equal(statSync(join(store, 'runtime')).mode & 0o777, 0o700)

  // The installed command runs from the private runtime copy, independent of this checkout.
  const command = claude.hooks.UserPromptSubmit[0].hooks[0].command
  const script = command.match(/"([^"]+)"/)[1]
  assert.ok(script.startsWith(join(store, 'runtime')))
  const app = join(root, 'app')
  mkdirSync(app)
  execFileSync('git', ['init', '-q', app])
  const output = execFileSync(process.execPath, [script, 'claude', 'session-start'], {
    input: JSON.stringify({ session_id: 'r', cwd: app, source: 'startup' }), env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8',
  })
  assert.match(JSON.parse(output).hookSpecificOutput.additionalContext, /This project: app/)
  assert.equal(execFileSync(process.execPath, [script, 'nope', 'nope'], { input: '', env: { HOME: home }, encoding: 'utf8' }), '')

  const status = json(root, ['memory', 'hooks', 'status'])
  assert.ok(Object.values(status.agents).every(a => a.installed))
  json(root, ['memory', 'hooks', 'uninstall'])
  const restored = JSON.parse(readFileSync(claudeSettings, 'utf8'))
  assert.deepEqual(restored, { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } })
  assert.ok(!existsSync(join(home, '.kiro/hooks/arnstack-memory.json')))
  assert.equal(readFileSync(join(home, '.gemini/GEMINI.md'), 'utf8'), '# My rules\n\nBe kind.\n')
  assert.ok(!existsSync(join(store, 'runtime')))

  writeFileSync(claudeSettings, '{ not json')
  const broken = json(root, ['memory', 'hooks', 'install', '--agent', 'claude'])
  assert.match(broken.errors[0].message, /not valid JSON/)
  assert.equal(readFileSync(claudeSettings, 'utf8'), '{ not json')
  run(root, ['memory', 'hooks', 'install', '--agent', 'cursor'], { expected: 1 })
})

test('merging helpers keep unrelated hooks and rule text intact', () => {
  const settings = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] }] } }
  const installed = mergeHooks(settings, 'claude')
  assert.equal(installed.hooks.SessionStart.length, 2)
  assert.deepEqual(mergeHooks(installed, 'claude', true), settings)
  assert.deepEqual(mergeHooks(mergeHooks({}, 'codex'), 'codex', true), {})
  const once = mergeRulesBlock('Rules\n')
  assert.equal(mergeRulesBlock(once), once)
  assert.equal(mergeRulesBlock(once, true), 'Rules\n')
  assert.equal(mergeRulesBlock('', true), '')
})

test('a global install connects memory for chosen and detected agents unless --no-memory', t => {
  const { home, run, root } = fixture(t, { agents: ['.kiro'] })
  const skipped = run(root, ['--skill', 'learn', '--agent', 'codex', '--yes', '--no-memory'])
  assert.doesNotMatch(skipped.stdout, /memory/i)
  assert.ok(!existsSync(join(home, '.codex/hooks.json')))
  const plan = JSON.parse(run(root, ['--skill', 'learn', '--agent', 'codex', '--dry-run']).stdout)
  assert.deepEqual(plan.memory.agents.map(a => a.agent).sort(), ['codex', 'kiro'])
  const installed = run(root, ['--skill', 'learn', '--agent', 'codex', '--yes'])
  assert.match(installed.stdout, /Connected cross-project memory for codex, kiro/)
  assert.ok(existsSync(join(home, '.codex/hooks.json')))
  assert.ok(existsSync(join(home, '.kiro/hooks/arnstack-memory.json')))
})

test('flow briefs include saved notes and wipe removes memory pools', t => {
  const { json, run, repo, home } = fixture(t)
  const app = repo('app', { 'package.json': '{"name":"app"}' })
  run(app, ['init'])
  json(app, ['memory', 'note', 'The orders table is partitioned by month', '--kind', 'fact', '--pin'])
  json(app, ['memory', 'note', 'Answer tersely', '--global'])
  const brief = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { recall } from ${JSON.stringify(resolve('skills/orchestrator/scripts/project.mjs'))}; console.log(JSON.stringify(recall(${JSON.stringify(app)}, {})))`],
  { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' })
  const notes = JSON.parse(brief).notes
  assert.deepEqual(notes.map(n => [n.scope, n.text]), [['project', 'The orders table is partitioned by month'], ['global', 'Answer tersely']])
  assert.equal(json(app, ['memory', 'wipe', '--project']).preview, true)
  json(app, ['memory', 'wipe', '--project', '--yes'])
  assert.equal(json(app, ['memory', 'notes']).project.notes.length, 0)
  assert.equal(json(app, ['memory', 'status']).globalNotes, 1)
  assert.match(run(app, ['memory', 'export', '--format', 'json']).stdout, /"exportedAt"/)
  json(app, ['memory', 'wipe', '--all', '--yes'])
  assert.equal(json(app, ['memory', 'status']).globalNotes, 0)
  assert.equal(JSON.parse(run(app, ['memory', 'show']).stdout).mode, 'direct')
})
