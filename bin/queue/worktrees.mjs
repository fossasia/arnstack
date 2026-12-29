// A queue owns a shallow, remote-free repository. A linked worktree in the
// developer's own repository would give every worker the original refs and hooks.
import { isUtf8 } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { basename, delimiter, isAbsolute, join, normalize, sep } from 'node:path'
import { containsSecret } from '../../skills/orchestrator/scripts/learning.mjs'

const MiB = 1024 * 1024
const defaultWorktreeBytes = 512 * MiB
const repo = dir => join(dir, 'repo.git')
const stat = path => lstatSync(path, { throwIfNoEntry: false })
const oid = value => {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) throw Error('Expected a full Git object ID.')
  return value
}

// Never pass ambient credentials, repository selectors, config, templates or
// filters into Git. Diagnostics can include filenames, file contents and URLs.
function git(cwd, args, index, maxBuffer = 16 * MiB) {
  const root = process.cwd()
  const path = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(normalize)
    .filter(dir => dir !== root && !dir.startsWith(root + sep))
  if (!path.length) throw Error('Set PATH to trusted executable directories outside the project.')
  const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], {
    cwd, timeout: 60000, killSignal: 'SIGKILL', maxBuffer, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: path.join(delimiter), LC_ALL: 'C',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file',
      GIT_AUTHOR_NAME: 'Arnstack Queue', GIT_AUTHOR_EMAIL: 'queue@arnstack.invalid',
      GIT_COMMITTER_NAME: 'Arnstack Queue', GIT_COMMITTER_EMAIL: 'queue@arnstack.invalid',
      ...(index && { GIT_INDEX_FILE: index }),
    },
  })
  if (result.error?.code === 'ENOBUFS') throw Error('Git output exceeded the size limit.')
  if (result.status !== 0 || result.error) throw Error('Queue git ' + args[0] + ' failed (' + (result.error?.code ?? result.status) + ').')
  if (!isUtf8(result.stdout)) throw Error('Queue requires UTF-8 paths and text diffs.')
  return result.stdout.toString('utf8').replace(/\n$/, '')
}

const attributes = '* -filter -ident -text !eol !working-tree-encoding !diff\n'
const config = sha256 => '[core]\n\tbare = true\n\tfilemode = true\n\thooksPath = /dev/null\n' +
  (sha256 ? '\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = sha256\n' : '')

function exact(path, ...allowed) {
  const s = stat(path)
  if (!s?.isFile() || s.nlink !== 1 || s.size > 8192 || !allowed.includes(readFileSync(path, 'utf8'))) {
    throw Error('Unsafe or modified queue Git metadata.')
  }
}

function safeRepo(dir) {
  const path = repo(dir)
  if (realpathSync(path) !== path || stat(join(path, 'commondir')) || stat(join(path, 'objects/info/alternates'))) {
    throw Error('Unsafe queue repository path.')
  }
  for (const name of ['info', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/heads/arnstack', 'worktrees']) {
    if (stat(join(path, name))?.isSymbolicLink()) throw Error('Unsafe queue repository path.')
  }
  exact(join(path, 'HEAD'), 'ref: refs/heads/base\n')
  exact(join(path, 'config'), config(false), config(true))
  exact(join(path, 'info', 'attributes'), attributes)
  return path
}

const sensitive = /(^|\/)(?:\.env(?:\.(?!(?:example|sample|template)$)[^/]+)?|\.npmrc|\.netrc|\.git-credentials|\.ssh|\.aws|id_(?:rsa|ed25519)|[^/]+\.(?:p12|pfx|pem|key)|credentials\.json)(?:\/|$)/i
const settings = /(^|\/)(?:\.mcp\.json|\.codex\/(?:config\.toml|hooks\.json|rules)|\.claude\/(?:settings[^/]*\.json|commands))(?:\/|$)/i
function safePath(name) {
  if (sensitive.test(name) || settings.test(name)) throw Error('Queue refused a credential or provider configuration path.')
}

function inspectTree(path, tree, maxWorktreeBytes) {
  const rows = git(path, ['ls-tree', '-r', '-z', '-l', tree]).split('\0').filter(Boolean)
  if (rows.length > 50000) throw Error('Queue snapshot exceeds 50,000 files.')
  let size = 0
  for (const row of rows) {
    const tab = row.indexOf('\t')
    const [mode, , , bytes] = row.slice(0, tab).split(/\s+/)
    if (!['100644', '100755'].includes(mode)) throw Error('Queue does not support symlinks or submodules.')
    safePath(row.slice(tab + 1))
    size += Number(bytes)
  }
  if (!Number.isSafeInteger(size) || size > maxWorktreeBytes) throw Error('Queue snapshot exceeds maxWorktreeBytes.')
  return size
}

export function initRepo(root, dir, base, maxWorktreeBytes = defaultWorktreeBytes) {
  oid(base)
  // Inspect before allocating the copy, and again in the private repository.
  inspectTree(root, base, maxWorktreeBytes)
  const path = repo(dir)
  mkdirSync(path, { mode: 0o700 })
  const sha256 = base.length === 64
  git(path, ['init', '--bare', '--template=', '--initial-branch=base', '--object-format=' + (sha256 ? 'sha256' : 'sha1')])
  writeFileSync(join(path, 'config'), config(sha256))
  mkdirSync(join(path, 'info'), { recursive: true })
  writeFileSync(join(path, 'info', 'attributes'), attributes, { flag: 'wx' })
  git(path, ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', '--no-write-fetch-head',
    realpathSync(root), base + ':refs/heads/base'])
  inspectTree(path, base, maxWorktreeBytes)
}

export function worktree(dir, id, attempt) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,47}$/.test(id) ||
      !Number.isSafeInteger(attempt) || attempt < 1 || attempt > 100) throw Error('Invalid queue task or attempt.')
  const name = id + '-' + attempt
  return { cwd: join(dir, 'work-' + name), branch: 'arnstack/' + name }
}

function temporaryIndex(dir, fn) {
  const index = join(dir, 'index-' + randomUUID())
  try { return fn(index) } finally { rmSync(index, { force: true }) }
}

function commitTree(path, tree, parent, id) {
  return oid(git(path, ['commit-tree', oid(tree), '-p', oid(parent), '-m', 'Queue task ' + id]))
}

// Each ancestor contributes only its own delta. Fast-forward through chains.
// For a join, use only Git's trivial tree resolution in a private index. Never
// guess how to combine a shared file or invoke a repository-defined merge driver.
export function prepare(dir, id, attempt, base, deps, maxWorktreeBytes = defaultWorktreeBytes) {
  const { cwd, branch } = worktree(dir, id, attempt)
  const path = safeRepo(dir)
  if (stat(cwd)) throw Error('Queue worktree already exists.')
  let tip = oid(base)
  let composedTree
  const parents = new Set(deps.length ? git(path, ['rev-list', '--no-walk', '--parents',
    ...deps.map(dep => oid(dep.commit)), '--']).split('\n') : [])
  for (const dep of deps) {
    if (!parents.has(dep.commit + ' ' + oid(dep.start))) throw Error('Invalid dependency commit.')
    // Rebuilding a join can change the synthetic commit's timestamp. If the
    // entire tree still matches, reuse the verified child and its ancestry.
    if (tip === dep.start || (composedTree && composedTree === git(path, ['rev-parse', dep.start + '^{tree}']))) {
      tip = dep.commit
      composedTree = undefined
    } else {
      const tree = temporaryIndex(dir, index => {
        git(path, ['read-tree', '-i', '--reset', tip], index)
        try {
          git(path, ['read-tree', '-i', '-m', '--trivial', dep.start, tip, dep.commit], index)
          return git(path, ['write-tree'], index)
        } catch {
          throw Error('Cannot compose dependency ' + dep.id + ' safely. Check for overlapping changes.')
        }
      })
      tip = commitTree(path, tree, tip, dep.id)
      composedTree = tree
    }
  }
  const bytes = inspectTree(path, tip, maxWorktreeBytes)
  // Lower bound only. Git metadata, allocation rounding and concurrent workers
  // can consume more space, so a checkout failure still stops this assignment.
  const { bsize, bavail } = statfsSync(dir, { bigint: true })
  if (bavail * bsize < BigInt(bytes)) throw Error('Insufficient disk space for queue worktree.')
  git(path, ['worktree', 'add', '-q', '-b', branch, cwd, tip])
  return tip
}

export function checkRef(dir, id, attempt, commit) {
  const { branch } = worktree(dir, id, attempt)
  const path = safeRepo(dir)
  const ref = 'refs/heads/' + branch
  if (git(path, ['rev-parse', '--verify', ref + '^{commit}']) !== oid(commit) ||
      git(path, ['rev-parse', '--symbolic-full-name', ref]) !== ref) {
    throw Error('Queue branch changed since verification.')
  }
}

// Check both ends of Git's worktree link before trusting any command in cwd.
function managed(dir, id, attempt) {
  const { cwd, branch } = worktree(dir, id, attempt)
  const admin = join(safeRepo(dir), 'worktrees', basename(cwd))
  if (realpathSync(cwd) !== cwd || realpathSync(admin) !== admin) throw Error('Unsafe queue worktree path.')
  exact(join(cwd, '.git'), 'gitdir: ' + admin + '\n')
  exact(join(admin, 'gitdir'), join(cwd, '.git') + '\n')
  exact(join(admin, 'commondir'), '../..\n')
  exact(join(admin, 'HEAD'), 'ref: refs/heads/' + branch + '\n')
  const index = stat(join(admin, 'index'))
  if (!index?.isFile() || index.nlink !== 1) throw Error('Unsafe queue index.')
  // An ignored configuration must not become active between build and review.
  for (const name of ['.claude', '.codex', '.mcp.json', '.claude/settings.json', '.claude/settings.local.json',
    '.claude/commands', '.codex/config.toml', '.codex/hooks.json', '.codex/rules']) {
    const entry = stat(join(cwd, name))
    if (entry?.isSymbolicLink() || (entry && settings.test(name))) throw Error('Unsafe provider configuration in worktree.')
  }
  return cwd
}

export function capture(dir, id, attempt, start, maxWorktreeBytes = defaultWorktreeBytes) {
  const cwd = managed(dir, id, attempt)
  checkRef(dir, id, attempt, start)
  // Bound new blobs before asking Git to read them. Inspect the staged tree
  // separately in case a worker had already added files to the index.
  const files = git(cwd, ['ls-files', '--others', '--modified', '--exclude-standard', '-z']).split('\0').filter(Boolean)
  if (files.length > 100000) throw Error('Queue changes exceed the file count limit.')
  let size = 0
  for (const name of files) {
    safePath(name)
    const file = stat(join(cwd, name))
    if (!file || file.isDirectory()) continue
    if (!file.isFile() || file.nlink !== 1) throw Error('Queue changes must use regular, unlinked files.')
    size += file.size
    if (size > maxWorktreeBytes) throw Error('Queue changes exceed maxWorktreeBytes.')
  }
  git(cwd, ['add', '-A', '--', '.'])
  // A passing test must not depend on a builder's ignored, uncommitted output.
  if (git(cwd, ['ls-files', '--others', '-z'])) throw Error('Remove ignored build artifacts before verification.')
  const tree = oid(git(cwd, ['write-tree']))
  inspectTree(cwd, tree, maxWorktreeBytes)
  const diff = git(cwd, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--full-index', '--binary', start, tree, '--'], undefined, 256 * 1024)
  if (!diff) throw Error('Agent produced no changes.')
  if (/^GIT binary patch$/m.test(diff) || diff.includes('\0')) throw Error('Queue requires a complete text diff.')
  const providerKeys = [process.env.CODEX_API_KEY, process.env.ANTHROPIC_API_KEY]
  if (providerKeys.some(key => key && diff.includes(key)) || /github_pat_\w+/i.test(diff) || diff.split('\n').some(containsSecret)) {
    throw Error('Queue refused possible credentials in the review diff.')
  }
  const commit = commitTree(cwd, tree, start, id)
  const { branch } = worktree(dir, id, attempt)
  git(cwd, ['update-ref', '--no-deref', 'refs/heads/' + branch, commit, start])
  check(dir, id, attempt, commit)
  return { commit, diff: diff + '\n' }
}

export function check(dir, id, attempt, commit) {
  const cwd = managed(dir, id, attempt)
  checkRef(dir, id, attempt, commit)
  // Discard cached stat data and flags like assume-unchanged for this comparison.
  const dirty = temporaryIndex(dir, index => {
    git(cwd, ['read-tree', commit], index)
    return git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', commit, '--'], index) ||
      git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], index)
  })
  if (dirty || git(cwd, ['diff-index', '--cached', '--name-only', '-z', commit, '--'])) {
    throw Error('Queue checkout changed during verification.')
  }
}

export function cleanup(dir, id, attempt) {
  const { cwd } = worktree(dir, id, attempt)
  if (!stat(cwd)) return false
  managed(dir, id, attempt)
  check(dir, id, attempt, oid(git(cwd, ['rev-parse', '--verify', 'HEAD'])))
  if (git(cwd, ['ls-files', '--others', '-z'])) throw Error('Preserving untracked or ignored files in queue worktree.')
  git(repo(dir), ['worktree', 'remove', cwd])
  return true
}
