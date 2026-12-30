import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep, parse } from 'node:path'
import { parseArgs } from 'node:util'
import { validateRole } from './routing.mjs'
import { containsSecret, learnFact, managePromotion, recallContext, recordLesson } from './learning.mjs'
import { acquireFileLock, excluded, readConfig } from './memory-store.mjs'

const base = join(homedir(), '.arnstack')
const hash = data => createHash('sha256').update(data).digest('hex')
const choices = {
  mode: ['direct', 'team-lead', 'orchestrator'],
  effort: ['balanced', 'economy', 'thorough'],
  learning: ['private', 'review', 'off'],
  tracking: ['off', 'github', 'ask'],
}
const defaults = Object.fromEntries(Object.entries(choices).map(([key, options]) => [key, options[0]]))

export function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isFile()) throw Error('Expected a regular arnstack state file.')
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function projectPath(root) {
  // A new checkout at the same address must not inherit an old checkout's notes.
  const { dev, ino, birthtimeNs } = statSync(root, { bigint: true })
  return join(base, 'projects', hash(JSON.stringify([root, String(dev), String(ino), String(birthtimeNs)])))
}

export function projectRoot(start = process.cwd()) {
  let dir = realpathSync(start)
  while (true) {
    if (existsSync(join(projectPath(dir), 'project.json'))) return dir
    if (existsSync(join(dir, '.git'))) {
      const git = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
      if (realpathSync(git.replace(/\r?\n$/, '')) !== dir) throw Error('Ambiguous Git root.')
      return dir
    }
    if (dirname(dir) === dir) return
    dir = dirname(dir)
  }
}

// Starts an explicitly named program with no arguments and no shell expansion. Windows runs batch files only
// through cmd.exe, and Node refuses to spawn them directly (EINVAL), so there the quoted path is the whole
// command line, with AutoRun and delayed expansion off. A path cmd.exe would rewrite is refused.
export function launch(program, options) {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(program)) return spawnSync(program, [], options)
  if (/[%"]/.test(program)) throw Error('A batch file path with % or " cannot be started safely. Rename it.')
  // cmd.exe cannot use a network folder as its current directory and would run the file in the Windows folder.
  if (/^[\\/]{2}/.test(resolve(String(options?.cwd ?? '.')))) {
    throw Error('A batch file cannot run with a network path (\\\\server\\share) as the project folder. Map it to a drive letter.')
  }
  // The system interpreter by its full path, so neither ComSpec nor the search path chooses what runs.
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  return spawnSync(shell, ['/d', '/v:off', '/s', '/c', `""${program}""`], { ...options, windowsVerbatimArguments: true })
}

// Only an explicit CLI path can select a program. Keep its output out of goal state and JSON responses.
export function precheck(program) {
  const result = launch(resolve(program), {
    cwd: projectRoot() ?? process.cwd(), stdio: ['ignore', 2, 2], timeout: 60000, killSignal: 'SIGKILL',
  })
  if (result.status !== 0 || result.error) {
    const reason = result.error?.code ?? result.signal ?? `exit ${result.status}`
    throw Error(`Precheck failed (${reason}). Skipping run.`)
  }
}

export function update(dir, name, transform) {
  for (const path of [base, join(base, 'projects'), dir]) {
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
    const stat = lstatSync(path)
    if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o077))) {
      throw Error(`Expected a private directory at ${path} (mode 700).`)
    }
  }
  const path = join(dir, name)
  const lock = path + '.lock'
  const temp = path + '.' + randomUUID()
  mkdirSync(lock, { mode: 0o700 })
  try {
    const next = transform(read(path))
    writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
    return next
  } finally {
    rmSync(temp, { force: true })
    rmSync(lock, { recursive: true })
  }
}

export function revision(root) {
  if (!existsSync(join(root, '.git'))) return null
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch { return null }
}

const manifestFiles = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod']
const ruleFiles = [
  'AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 't3.json', 'orca.yaml', '.cursorrules',
  '.codex/instructions.md', '.gemini/GEMINI.md', '.github/copilot-instructions.md',
]
const ruleDirs = [
  { dir: '.claude/rules', ext: /\.(md|mdc)$/ },
  { dir: '.cursor/rules', ext: /\.(md|mdc)$/ },
]
const skillDirs = ['.agents/skills', '.claude/skills', '.codex/skills', '.gemini/skills']
const arnstackSourcePattern = /(^|[\\/])(fossasia\/arnstack|ArnavBallinCode\/arnstack)([\\/]|$)|(^|[\\/])arnstack([\\/]skills)?$/i

function readRegularFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.size > 1024 * 1024) return null
  return readFileSync(path)
}

function arnstackLockedSkills(root) {
  const bytes = readRegularFile(join(root, 'skills-lock.json'))
  if (!bytes) return new Set()
  try {
    const lock = JSON.parse(bytes)
    if (!lock?.skills || typeof lock.skills !== 'object') return new Set()
    return new Set(
      Object.entries(lock.skills)
        .filter(([, entry]) => typeof entry?.source === 'string' && arnstackSourcePattern.test(entry.source))
        .map(([name]) => name)
    )
  } catch {
    return new Set()
  }
}

// Persist only known facts. Never execute, interpolate or store script bodies.
function discover(root) {
  const facts = {}
  for (const file of [...manifestFiles, ...ruleFiles]) {
    const bytes = readRegularFile(join(root, file))
    if (!bytes) continue
    const fact = { sha256: hash(bytes) }
    if (file === 'package.json') {
      let scripts
      try { scripts = JSON.parse(bytes).scripts } catch { continue }
      fact.scripts = ['build', 'test', 'lint', 'dev', 'typecheck'].filter(key => typeof scripts?.[key] === 'string')
    }
    facts[file] = fact
  }

  let ruleCount = 0
  for (const { dir, ext } of ruleDirs) {
    const fullDir = join(root, dir)
    if (!existsSync(fullDir)) continue
    let entries = []
    try { entries = readdirSync(fullDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { continue }
    for (const entry of entries) {
      if (ruleCount >= 32) break
      if (!entry.isFile() || !ext.test(entry.name)) continue
      const rel = `${dir}/${entry.name}`
      const bytes = readRegularFile(join(root, rel))
      if (!bytes) continue
      facts[rel] = { sha256: hash(bytes), kind: 'rule' }
      ruleCount++
    }
  }

  const arnstackSkills = arnstackLockedSkills(root)
  let skillCount = 0
  for (const dir of skillDirs) {
    const fullDir = join(root, dir)
    if (!existsSync(fullDir)) continue
    let entries = []
    try { entries = readdirSync(fullDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { continue }
    for (const entry of entries) {
      if (skillCount >= 64) break
      if (entry.name.startsWith('.') || !entry.isDirectory() || arnstackSkills.has(entry.name)) continue
      const rel = `${dir}/${entry.name}/SKILL.md`
      const bytes = readRegularFile(join(root, rel))
      if (!bytes) continue
      facts[rel] = { sha256: hash(bytes), kind: 'skill', skill: entry.name }
      skillCount++
    }
  }

  return facts
}

export function projectGuidance(root) {
  const facts = discover(root)
  const projectRules = Object.keys(facts)
    .filter(path => ruleFiles.includes(path) || facts[path].kind === 'rule')
    .sort()
  const seenSkills = new Map()
  for (const [path, fact] of Object.entries(facts)) {
    if (fact.kind === 'skill' && !seenSkills.has(fact.skill)) {
      seenSkills.set(fact.skill, { name: fact.skill, path })
    }
  }
  return { projectRules, projectSkills: [...seenSkills.values()].sort((a, b) => a.name.localeCompare(b.name)) }
}

function refresh(root, current) {
  const facts = discover(root)
  if (JSON.stringify(current.facts) === JSON.stringify(facts)) return current
  return { ...current, facts, observedAt: new Date().toISOString(), revision: revision(root) }
}

function init(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      mode: { type: 'string' }, effort: { type: 'string' }, learning: { type: 'string' },
      tracking: { type: 'string' }, 'dry-run': { type: 'boolean' },
    },
  })
  if (positionals.length > 1) throw Error('Expected at most one project directory.')
  const { 'dry-run': preview, ...overrides } = values
  if (overrides.mode === 'conductor') overrides.mode = 'orchestrator'
  for (const [key, value] of Object.entries(overrides)) {
    if (!choices[key].includes(value)) throw Error(`Choose --${key} from ${choices[key].join(', ')}.`)
  }
  const target = resolve(positionals[0] ?? projectRoot() ?? '.')
  if (!existsSync(target)) {
    if (preview) return { root: target, createDirectory: true, ...defaults, ...overrides }
    mkdirSync(target, { recursive: true })
  }
  const root = realpathSync(target)
  if (root === parse(root).root || !statSync(root).isDirectory() || base === root || base.startsWith(root + sep) || root.startsWith(base + sep)) {
    throw Error('Choose a project directory separate from the private store.')
  }
  const dir = projectPath(root)
  const configure = previous => {
    const state = { ...defaults, facts: {}, ...previous, root, ...overrides }
    if (state.mode === 'conductor') state.mode = 'orchestrator'
    return state.learning === 'private' ? refresh(root, state) : state
  }
  const state = preview ? configure(read(join(dir, 'project.json'))) : update(dir, 'project.json', configure)
  return { root, mode: state.mode, learning: state.learning, effort: state.effort, tracking: state.tracking ?? defaults.tracking, preview: !!preview,
    sources: state.learning === 'off' ? [] : Object.keys(state.facts) }
}

const store = { base, read, update, revision }

export function recall(root, state) {
  // Apply the same visibility rules to learned context and saved notes.
  const memory = readConfig()
  if (!memory.enabled) return { globalPreferences: [], verifiedFacts: [], lessons: [], truncated: false }
  const includeProject = state?.learning !== 'off' && !excluded(root, memory)
  const learned = recallContext(root, includeProject ? state : { learning: 'off' }, store)
  // Selected memory notes join the brief, capped and secret-free.
  const notes = []
  const load = (path, scope) => {
    try {
      const items = read(path)?.items ?? []
      // Automatic notes are unreviewed, so briefs carry only user and agent notes (or pinned ones).
      return items.filter(n => typeof n?.text === 'string' && !containsSecret(n.text) && (['user', 'agent'].includes(n.origin) || n.pinned))
        .map(n => ({ ...n, scope }))
    } catch { return [] }
  }
  if (includeProject) notes.push(...load(join(projectPath(root), 'notes.json'), 'project').map(n => ({ ...n, text: n.text.replace(/[<>]/g, '') })))
  notes.push(...load(join(base, 'global', 'notes.json'), 'global').map(n => ({ ...n, text: n.text.replace(/[<>]/g, '') })))
  const picked = notes
    .sort((a, b) => (b.pinned - a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 8)
    .map(({ id, scope, kind, text }) => ({ id, scope, kind, text: text.slice(0, 300) }))
  return picked.length ? { ...learned, notes: picked } : learned
}

function memory(root, dir, state, args) {
  const [action = 'show', option, approval, ...extra] = args
  const learning = ['learn', 'lesson', 'candidates', 'promote', 'reject', 'undo']
  if (learning.includes(action)) {
    if (state.learning === 'off') throw Error('Learning is off for this project.')
    const rest = args.slice(1)
    if (action === 'learn') return learnFact(root, dir, state, rest, store)
    if (action === 'candidates') return managePromotion(root, action, rest, store)
    // A promotion spans the shared candidate list, the target file and the undo
    // record. Lock before reading the target so two writers cannot lose a rule.
    const unlock = acquireFileLock(join(base, 'promotion'), 1500, 'promotion')
    try {
      if (action === 'lesson') return recordLesson(root, dir, state, rest, store)
      return managePromotion(root, action, rest, store)
    } finally { unlock() }
  }
  if (extra.length) throw Error('Unexpected memory arguments.')
  if (action === 'forget' && !option) {
    return update(dir, 'project.json', current => {
      const { observedAt, revision, learned, lessons, ...rest } = current
      return { ...rest, facts: {} }
    })
  }
  if (state.learning === 'off') throw Error('Learning is off for this project.')
  if (action === 'scan' && (!option || option === '--approve')) {
    const candidate = refresh(root, state)
    const fingerprint = hash(JSON.stringify([root, candidate.facts]))
    if (state.learning === 'review' && !option) return { preview: true, facts: candidate.facts, fingerprint }
    if (option && approval !== fingerprint) throw Error('Review the current scan before approving.')
    return update(dir, 'project.json', current => {
      if (JSON.stringify(current) !== JSON.stringify(state)) throw Error('Project settings changed. Review again.')
      return candidate
    })
  }
  if (action !== 'show' || option) throw Error('Use memory show, scan, learn, lesson, candidates, promote, reject, undo or forget.')
  const live = discover(root)
  if (state.mode === 'conductor') state.mode = 'orchestrator'
  const stale = Object.keys(state.facts).filter(key => live[key]?.sha256 !== state.facts[key].sha256)
  const facts = Object.fromEntries(Object.entries(state.facts).filter(([key]) => !stale.includes(key)))
  return { ...state, facts, stale }
}

export function context() {
  const root = projectRoot()
  const dir = root && projectPath(root)
  const state = dir && read(join(dir, 'project.json'))
  if (!state || state.root !== root) throw Error('Run arnstack init in this project first.')
  return { root, dir, state }
}

// Role map for advisory model routing. Stored privately. A run copies it when it starts.
function roles(dir, state, [action = 'show', role, ...rest]) {
  if (action === 'show' && !role) return { roles: state.roles ?? {} }
  if (action === 'clear' && role && !rest.length) {
    return update(dir, 'project.json', current => {
      const { [role]: removed, ...kept } = current.roles ?? {}
      if (!removed) throw Error('No such role is set.')
      return { ...current, roles: kept }
    }).roles
  }
  if (action !== 'set' || !role) throw Error('Use roles show, set <role> [--tier t] [--model id] [--reasoning r] or clear <role>.')
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true,
    options: { tier: { type: 'string' }, model: { type: 'string' }, reasoning: { type: 'string' } } })
  if (positionals.length) throw Error('Unexpected roles argument.')
  const entry = validateRole(role, values)
  return update(dir, 'project.json', current => ({ ...current, roles: { ...current.roles, [role]: entry } })).roles
}

export function projectCommand([command, ...args]) {
  if (command === 'init') return init(args)
  const { root, dir, state } = context()
  if (command === 'roles') return roles(dir, state, args)
  if (command === 'memory') return memory(root, dir, state, args)
  return checkpoint(root, dir, args)
}

// One coordinator per goal. Optimistic versions prevent an old session from replacing a newer brief.
function checkpoint(root, dir, [action, goal, ...extra]) {
  if (!['save', 'show'].includes(action) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(goal ?? '') || extra.length) {
    throw Error('Use checkpoint save|show <goal-id> with a lowercase identifier.')
  }
  const file = 'goal-' + goal + '.json'
  const head = revision(root)
  if (action === 'show') {
    const saved = read(join(dir, file))
    if (!saved) throw Error('No checkpoint for this goal.')
    return { ...saved, revisionChanged: !head || saved.revision !== head }
  }
  if (process.stdin.isTTY) throw Error('Pipe a checkpoint JSON document on standard input.')
  const input = readFileSync(0, 'utf8')
  if (input.length > 64000) throw Error('Checkpoint is too large.')
  const { version, items } = JSON.parse(input)
  const fields = ['id', 'mode', 'condition', 'status', 'handle', 'evidence', 'revision']
  const modes = ['build', 'debug', 'design', 'review', 'test']
  const statuses = ['queued', 'running', 'blocked', 'reported', 'accepted', 'rejected']
  if (!Array.isArray(items) || !items.length || new Set(items.map(i => i?.id)).size !== items.length) {
    throw Error('Provide a nonempty list of items with unique IDs.')
  }
  for (const item of items) {
    if (!item || !item.id || !item.condition || !modes.includes(item.mode) || !statuses.includes(item.status)
      || (item.status === 'running' && !item.handle)
      || (item.status === 'accepted' && (!item.evidence || !item.revision))
      || Object.entries(item).some(([key, value]) => !fields.includes(key) || typeof value !== 'string'
        || !value.trim() || value.length > 512 || /[\r\n]/.test(value))) {
      throw Error('Invalid item. Running items require a handle and accepted items require evidence and a revision.')
    }
  }
  return update(dir, file, current => {
    if ((current?.version ?? 0) !== version) throw Error('Checkpoint changed. Read the latest version before saving.')
    return { version: version + 1, revision: head, items }
  })
}
