import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const cli = resolve('bin/arnstack.mjs')
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'arnstack-project-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  const run = (cwd, command, input, expected = 0) => {
    const result = spawnSync(process.execPath, [cli, ...command.split(' ')], {
      cwd, encoding: 'utf8', input: input && JSON.stringify(input),
      env: { HOME: home, PATH: process.env.PATH, DISABLE_TELEMETRY: '1', CI: '1' },
    })
    assert.equal(result.status, expected, result.stderr + result.stdout)
    return expected || command.startsWith('install') ? result : JSON.parse(result.stdout)
  }
  return { root, run, store: join(home, '.arnstack') }
}

test('private setup supports preview, selective installation before Git and later adoption', t => {
  const { root, run, store } = fixture(t)
  const app = join(root, 'my-app')
  run(root, 'init my-app --dry-run')
  assert.ok(!existsSync(app) && !existsSync(store))
  run(root, 'init my-app --mode team-lead --effort thorough')
  assert.deepEqual(readdirSync(app), [])
  run(app, 'install --project --agent codex --skill learn --yes')
  assert.deepEqual(readdirSync(join(app, '.agents/skills')), ['learn'])
  execFileSync('git', ['init', '-q', app])
  const nested = join(app, 'src')
  mkdirSync(nested)
  const state = run(nested, 'init')
  assert.equal(state.root, app)
  assert.equal(state.mode, 'team-lead')
  assert.equal(state.effort, 'thorough')
  assert.equal(readdirSync(join(store, 'projects')).length, 1)
  if (process.platform !== 'win32') assert.equal(statSync(store).mode & 0o777, 0o700)
})

test('remember only verified manifest facts, filter stale evidence and isolate same-named projects', t => {
  const { root, run } = fixture(t)
  const first = join(root, 'one/app')
  const second = join(root, 'two/app')
  run(root, 'init one/app')
  run(root, 'init two/app')
  const path = join(first, 'package.json')
  writeFileSync(path, '{"scripts":{"test":"echo synthetic-secret","other":"unused"}}')
  const scan = run(first, 'memory scan')
  assert.deepEqual(scan.facts['package.json'].scripts, ['test'])
  assert.ok(!JSON.stringify(scan).includes('synthetic-secret'))
  assert.deepEqual(run(second, 'memory show').facts, {})
  writeFileSync(path, '{}')
  const current = run(first, 'memory show')
  assert.deepEqual(current.facts, {})
  assert.deepEqual(current.stale, ['package.json'])
  run(first, 'memory forget')
  assert.deepEqual(run(first, 'memory show').stale, [])
  run(root, 'memory show', null, 1)
})

test('review approval is bound to the preview and disabled learning stays off', t => {
  const { root, run } = fixture(t)
  run(root, 'init app --learning review')
  const app = join(root, 'app')
  writeFileSync(join(app, 'AGENTS.md'), 'local')
  const first = run(app, 'memory scan')
  assert.deepEqual(run(app, 'memory show').facts, {})
  writeFileSync(join(app, 'AGENTS.md'), 'changed')
  run(app, 'memory scan --approve ' + first.fingerprint, null, 1)
  const next = run(app, 'memory scan')
  run(app, 'memory scan --approve ' + next.fingerprint)
  assert.deepEqual(run(app, 'memory show').facts, next.facts)
  run(app, 'init --learning off')
  run(app, 'memory scan', null, 1)
  run(app, 'memory show', null, 1)
})

test('resume without overwriting newer reports and flag changed revisions', t => {
  const { root, run } = fixture(t)
  const app = join(root, 'app')
  run(root, 'init app')
  const git = (...args) => execFileSync('git', args, { cwd: app })
  git('init', '-q')
  const commit = () => git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'step')
  commit()
  const items = [
    { id: 'a', mode: 'build', status: 'running', condition: 'Tests pass', handle: 'sub-agent-1' },
    { id: 'b', mode: 'review', status: 'queued', condition: 'Review diff' },
  ]
  const save = 'checkpoint save demo'
  run(app, save, { version: 0, items })
  const saved = run(app, 'checkpoint show demo')
  assert.deepEqual(saved.items, items)
  assert.equal(saved.revisionChanged, false)
  run(app, save, { version: 0, items }, 1)
  run(app, save, { version: 1, items: [items[0], items[0]] }, 1)
  run(app, save, { version: 1, items: [{ ...items[0], status: 'accepted' }] }, 1)
  commit()
  assert.equal(run(app, 'checkpoint show demo').revisionChanged, true)
  assert.equal(git('status', '--porcelain').length, 0)
})

test('discover records repo rules and non-arnstack local skills without storing file contents', t => {
  const { root, run } = fixture(t)
  const app = join(root, 'polyglot')
  mkdirSync(join(app, '.claude/rules'), { recursive: true })
  mkdirSync(join(app, '.gemini'), { recursive: true })
  mkdirSync(join(app, '.agents/skills/deploy'), { recursive: true })
  writeFileSync(join(app, 'CLAUDE.md'), 'SECRET_RULE_TOKEN=ignore-me\nUse uv.\n')
  writeFileSync(join(app, '.claude/rules/security.md'), 'Validate auth.\n')
  writeFileSync(join(app, '.gemini/GEMINI.md'), 'Follow repo style.\n')
  writeFileSync(join(app, '.agents/skills/deploy/SKILL.md'), '---\nname: deploy\ndescription: deploy app\n---\n')

  const init = run(root, 'init polyglot')
  assert.ok(init.sources.includes('CLAUDE.md'))
  assert.ok(init.sources.includes('.claude/rules/security.md'))
  assert.ok(init.sources.includes('.gemini/GEMINI.md'))
  assert.ok(init.sources.includes('.agents/skills/deploy/SKILL.md'))

  const shown = run(app, 'memory show')
  assert.equal(shown.facts['.agents/skills/deploy/SKILL.md'].kind, 'skill')
  assert.equal(shown.facts['.agents/skills/deploy/SKILL.md'].skill, 'deploy')
  assert.ok(!JSON.stringify(shown).includes('SECRET_RULE_TOKEN'))
})
