import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'

const read = path => readFileSync(path, 'utf8')
const upstream = JSON.parse(read('test/upstream.json'))
const original = read('test/original-skills.txt').trim().split('\n')
const catalog = [
  ...original, 'orchestrator', 'learn', 'build', 'debug', 'design', 'test', 'review', 'verify',
  'agent-history', 'compute-audit', 'tool-latency', 'agent-evals',
  'runtime-performance', 'app-costs', 'ci-performance',
  'slop-audit', 'triage-backlog', 'test-audit',
]
const cli = resolve('bin/arnstack.mjs')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'arnstack-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, DISABLE_TELEMETRY: '1', CI: '1' }
  const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd, env, encoding: 'utf8', timeout: 30000,
  })
  return { root, home, run }
}

test('packed archive contains original commands, orchestrator, references and upstream notices', () => {
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts']))
  const files = new Set(pack.files.map(f => f.path))
  const readme = read('README.md')
  const guide = read('docs/guide.md')
  assert.ok(files.has('docs/guide.md'))
  const diagrams = [...guide.matchAll(/!\[([^\]]+)\]\(([^)]+\.svg)\)/g)]
  assert.ok(diagrams.length >= 10)
  for (const [, alt, image] of diagrams) {
    const path = 'docs/' + image
    assert.ok(files.has(path), path)
    assert.ok(alt.trim() && /<desc[ >]/.test(read(path)), path)
  }
  for (const name of catalog) {
    const path = `skills/${name}/SKILL.md`
    assert.ok(files.has(path), path)
    assert.ok(readme.includes(`[${name}](${path})`), path)
    assert.ok(guide.includes(`[${name}](../${path})`), path)
  }
  assert.ok(!files.has('skills/conductor/SKILL.md'))
  for (const script of ['run', 'project', 'orchestrate', 'coverage']) {
    assert.ok(files.has(`skills/orchestrator/scripts/${script}.mjs`))
  }
  for (const { file, sha256, modified } of upstream.files) {
    assert.ok(files.has(file), file)
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex')
    assert.equal(hash === sha256, !modified, file)
  }
  assert.ok(read('NOTICE.md').includes(upstream.revision))
  for (const [, ref] of read('skills/orchestrator/SKILL.md').matchAll(/\]\((references\/[^)]+)\)/g)) {
    assert.ok(files.has('skills/orchestrator/' + ref), ref)
  }
})

test('list and rejected project requests do not install any skills', t => {
  const { root, home, run } = fixture(t)
  const list = run(root, '--list')
  assert.equal(list.status, 0, list.stderr)
  const expected = catalog.map(name => {
    const source = read(`skills/${name}/SKILL.md`)
    const front = parse(source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? '')
    assert.equal(front?.name, name)
    assert.ok(front.description?.trim(), name)
    return `${name} - ${front.description}`
  })
  assert.deepEqual(list.stdout.trim().split(/\r?\n/).sort(), expected.sort())
  for (const flags of [['--yes'], ['--global'], ['-gy']]) {
    assert.equal(run(root, '--project', ...flags).status, 1)
  }
  assert.ok(!existsSync(join(home, '.agents/skills')))
  assert.ok(!existsSync(join(root, '.agents')))
})

test('named installs validate selections before writing and keep a prefixed workflow self-contained', t => {
  const { root, home, run } = fixture(t)
  const agents = run(root, '--list-agents')
  assert.match(agents.stdout, /^claude-code$/m)
  for (const args of [['review', 'missing'], ['--skil', 'debug'], ['--skill'], ['--agent', 'typo'],
    ['review', '--memory', '--no-memory'], ['--project', '--memory']]) {
    assert.equal(run(root, 'install', ...args).status, 1, args.join(' '))
  }
  assert.deepEqual(readdirSync(home), [])
  const preview = run(root, 'install', '--agent', 'codex', 'claude', 'review', '-s', 'debug', 'review', '--dry-run')
  const plan = JSON.parse(preview.stdout)
  assert.deepEqual(plan.agents, ['codex', 'claude-code'])
  assert.deepEqual(plan.toInstall, ['review', 'debug'])
  assert.deepEqual(readdirSync(home), [])

  execFileSync('git', ['init', '-q', root])
  const args = ['install', 'full-send', '--project', '--prefix', 'team-', '--yes']
  const helper = 'references/related/file-pr/scripts/coderabbit.mjs'
  for (let i = 0; i < 2; i++) {
    const installed = run(root, ...args)
    assert.equal(installed.status, 0, installed.stderr)
    assert.match(installed.stdout, /Installed 1 skill/)
    if (i === 0) {
      // Simulate partial cache eviction before reinstalling from the same source.
      const cache = join(home, '.cache/arnstack')
      const [bundle] = readdirSync(cache)
      rmSync(join(cache, bundle, 'arnstack/skills/full-send', helper))
    }
  }
  assert.deepEqual(readdirSync(join(root, '.agents/skills')), ['team-full-send'])
  assert.deepEqual(Object.keys(JSON.parse(read(join(root, 'skills-lock.json'))).skills), ['team-full-send'])
  const dir = join(root, '.claude/skills/team-full-send')
  assert.match(read(join(dir, 'agents/openai.yaml')), /\$team-full-send /)
  assert.match(read(join(dir, 'SKILL.md')), /\(references\/related\/file-pr\/instructions.md\)/)
  assert.ok(existsSync(join(dir, helper)))
  const wait = join(dir, 'references/related/babysit-pr/scripts/pr-wait')
  if (process.platform !== 'win32') assert.ok(statSync(wait).mode & 0o100)
  assert.ok(!existsSync(join(home, '.arnstack')))
})

test('a Codex lock entry does not authorize overwriting a separate Claude skill', t => {
  const { root, home, run } = fixture(t)
  const claude = join(home, '.claude/skills/review')
  mkdirSync(claude, { recursive: true })
  const custom = '---\nname: review\ndescription: My own checks\n---\n'
  writeFileSync(join(claude, 'SKILL.md'), custom)
  assert.equal(run(root, 'install', 'review', '--agent', 'codex').status, 0)
  const both = run(root, 'install', 'review', '--on-conflict', 'rename')
  assert.equal(both.status, 0, both.stderr)
  assert.equal(read(join(claude, 'SKILL.md')), custom)
  assert.match(read(join(home, '.claude/skills/arnstack-review/SKILL.md')), /name: arnstack-review/)
  assert.ok(!existsSync(join(home, '.codex/hooks.json')))
})

test('default install stays global, project install stays in the Git root', t => {
  const { root, home, run } = fixture(t)
  const repo = join(root, 'repository')
  execFileSync('git', ['init', '-q', repo])
  const sub = join(repo, 'nested')
  mkdirSync(sub)
  const global = run(sub, '--skill', 'teach', '--yes')
  assert.equal(global.status, 0, global.stderr + global.stdout)
  assert.ok(existsSync(join(home, '.agents/skills/teach/SKILL.md')))
  assert.ok(!existsSync(join(repo, '.agents')))
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = run(sub, 'install', '--project', '--skill', attempt === 0 ? 'conductor' : 'orchestrator', '--agent', 'codex', '--yes')
    assert.equal(result.status, 0, result.stderr + result.stdout)
  }
  assert.deepEqual(readdirSync(join(repo, '.agents/skills')), ['orchestrator'])
  assert.ok(existsSync(join(repo, '.agents/skills/orchestrator/scripts/accept_eval.py')))
  const helper = join(repo, '.agents/skills/orchestrator/scripts/run.mjs')
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH }
  execFileSync(process.execPath, [helper, 'run', helper], { cwd: sub, env })
  assert.match(execFileSync(process.execPath, [helper, 'status'], { cwd: sub, env, encoding: 'utf8' }), /main · plan/)
  assert.ok(!existsSync(join(sub, '.agents')))
  assert.ok(!existsSync(join(repo, '.claude')))
  assert.deepEqual(readdirSync(join(home, '.agents/skills')), ['teach'])
})

function helper(name, data, ...args) {
  return JSON.parse(execFileSync('python3', ['-I', '-S', `skills/orchestrator/scripts/${name}.py`, ...args],
    { input: JSON.stringify(data) }))
}

test('each acceptance verdict is independent and human decisions stay pending', () => {
  const items = [
    { kind: 'file', path: resolve('LICENSE'), exists: true, min_bytes: 1 },
    { kind: 'file', path: resolve('LICENSE/missing'), exists: true },
    { kind: 'human_approval' }, { kind: 'cmd' }, { kind: 'edition_check' },
  ].map((accept, id) => ({ id: String(id), accept }))
  const { results } = helper('accept_eval', { items })
  assert.deepEqual(results.map(r => r.verdict), ['pass', 'fail', 'pending', 'refused', 'error'])
})

test('a running ledger entry survives a round trip and rejects corrupt data', () => {
  const entry = { accept: { kind: 'human_approval' }, session: 'worker', round: 2,
    status: 'running', since: '', fails: 1 }
  const { value } = helper('ledger_entry', entry, 'encode')
  assert.deepEqual(helper('ledger_entry', { value }, 'decode').entry, entry)
  assert.equal(helper('ledger_entry', { value: '{' }, 'decode').ok, false)
})

test('setup previews, confirms and installs into a new project without touching global skills', t => {
  const { root, home, run } = fixture(t)
  const target = join(root, 'new app')
  const args = ['setup', target, '--agent', 'codex', '--effort', 'economy']
  const preview = run(root, ...args, '--dry-run')
  assert.equal(preview.status, 0, preview.stderr)
  assert.deepEqual(JSON.parse(preview.stdout).agents, ['codex'])
  assert.equal(run(root, ...args).status, 1)
  assert.equal(run(root, ...args, '--global', '--yes').status, 1)
  assert.ok(!existsSync(target))
  assert.ok(!existsSync(join(home, '.arnstack')))
  const setup = run(root, ...args, '--yes')
  assert.equal(setup.status, 0, setup.stderr + setup.stdout)
  assert.match(setup.stdout, /Restart your agent session/)
  assert.equal(JSON.parse(run(target, 'memory', 'show').stdout).effort, 'economy')
  for (const name of catalog) assert.ok(existsSync(join(target, '.agents/skills', name, 'SKILL.md')), name)
  assert.ok(!existsSync(join(home, '.agents/skills')))
  assert.ok(!existsSync(join(target, '.claude')))
  assert.ok(!existsSync(join(root, '.agents')))
})

test('setup and install skip colliding project or user skills by default and support rename, prefix and overwrite', t => {
  const { root, home, run } = fixture(t)
  const app = join(root, 'repo')
  mkdirSync(join(app, '.agents/skills/review'), { recursive: true })
  mkdirSync(join(app, '.claude/rules'), { recursive: true })
  const customReview = '# Repo Review\nCheck license headers.\n'
  writeFileSync(join(app, '.agents/skills/review/SKILL.md'), customReview)
  writeFileSync(join(app, 'CLAUDE.md'), '# Repo rules\nUse pnpm.\n')
  writeFileSync(join(app, '.claude/rules/auth.md'), 'Validate tokens.\n')

  const preview = run(app, 'setup', '--agent', 'codex', '--dry-run')
  assert.equal(preview.status, 0, preview.stderr)
  const previewJson = JSON.parse(preview.stdout)
  assert.deepEqual(previewJson.projectRules, ['.claude/rules/auth.md', 'CLAUDE.md'])
  assert.deepEqual(previewJson.projectSkills, [{ name: 'review', path: '.agents/skills/review/SKILL.md' }])
  assert.deepEqual(previewJson.collisions.map(c => [c.name, c.action]), [['review', 'skip']])

  const setup = run(app, 'setup', '--agent', 'codex', '--yes')
  assert.equal(setup.status, 0, setup.stderr + setup.stdout)
  assert.match(setup.stdout, /Kept existing skills untouched.*review/)
  assert.equal(read(join(app, '.agents/skills/review/SKILL.md')), customReview)
  assert.ok(existsSync(join(app, '.agents/skills/debug/SKILL.md')))

  const renamed = run(app, 'install', '--project', '--skill', 'review', '--agent', 'codex', '--on-conflict', 'rename', '--yes')
  assert.equal(renamed.status, 0, renamed.stderr + renamed.stdout)
  assert.equal(read(join(app, '.agents/skills/review/SKILL.md')), customReview)
  assert.ok(existsSync(join(app, '.agents/skills/arnstack-review/SKILL.md')))

  const repeatRenamed = run(app, 'install', '--project', '--skill', 'review', '--agent', 'codex', '--prefix', 'arnstack-', '--yes')
  assert.equal(repeatRenamed.status, 0, repeatRenamed.stderr + repeatRenamed.stdout)
  assert.equal(read(join(app, '.agents/skills/review/SKILL.md')), customReview)

  const prefixed = run(app, 'install', '--project', '--skill', 'debug', '--agent', 'codex', '--prefix', 'custom-', '--yes')
  assert.equal(prefixed.status, 0, prefixed.stderr + prefixed.stdout)
  assert.ok(existsSync(join(app, '.agents/skills/custom-debug/SKILL.md')))

  const overwritten = run(app, 'install', '--project', '--skill', 'review', '--agent', 'codex', '--on-conflict', 'overwrite', '--yes')
  assert.equal(overwritten.status, 0, overwritten.stderr + overwritten.stdout)
  assert.notEqual(read(join(app, '.agents/skills/review/SKILL.md')), customReview)

  // Global installs also keep existing user-owned skills intact by default.
  mkdirSync(join(home, '.agents/skills/review'), { recursive: true })
  writeFileSync(join(home, '.agents/skills/review/SKILL.md'), '# Personal review\n')
  const globalInstall = run(app, 'install', '--global', '--skill', 'review', 'debug', '--agent', 'codex', '--yes')
  assert.equal(globalInstall.status, 0, globalInstall.stderr + globalInstall.stdout)
  assert.equal(read(join(home, '.agents/skills/review/SKILL.md')), '# Personal review\n')
  assert.ok(existsSync(join(home, '.agents/skills/debug/SKILL.md')))
})

test('install reuses empty folders and broken links while protecting personal files', t => {
  const { root, home, run } = fixture(t)
  const app = join(root, 'repo')
  mkdirSync(join(home, '.agents/skills/review'), { recursive: true })
  symlinkSync(join(root, 'missing'), join(home, '.agents/skills/debug'))
  const personal = join(home, '.agents/skills/test')
  writeFileSync(personal, 'keep me')
  const mixedCase = join(home, '.agents/skills/Build')
  mkdirSync(mixedCase)
  writeFileSync(join(mixedCase, 'SKILL.md'), 'personal build')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude/skills'), 'not a folder\n')
  mkdirSync(app)

  const preview = run(app, 'install', 'review', 'debug', '--agent', 'codex', 'claude-code', '--dry-run')
  assert.equal(preview.status, 0, preview.stderr)
  assert.deepEqual(JSON.parse(preview.stdout).collisions, [])
  const build = JSON.parse(run(app, 'install', 'build', '--agent', 'codex', '--dry-run').stdout)
  if (existsSync(join(home, '.agents/skills/build'))) assert.equal(build.collisions[0].path, mixedCase)
  else assert.deepEqual(build.collisions, [])
  const installed = run(app, 'install', 'review', 'debug', 'test', 'build', '--agent', 'codex', '--yes')
  assert.equal(installed.status, 0, installed.stderr + installed.stdout)
  assert.ok(existsSync(join(home, '.agents/skills/review/SKILL.md')))
  assert.ok(existsSync(join(home, '.agents/skills/debug/SKILL.md')))
  assert.equal(read(personal), 'keep me')
  assert.equal(read(join(mixedCase, 'SKILL.md')), 'personal build')
  const partial = run(app, 'install', 'review', '--agent', 'codex', 'claude')
  assert.equal(partial.status, 1)
  assert.match(partial.stderr, /claude-code/)
  assert.doesNotMatch(partial.stdout, /Installed .* for .*claude-code/)
})
