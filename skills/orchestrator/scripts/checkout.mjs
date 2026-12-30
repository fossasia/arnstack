// Checkout snapshots bind review and test results to the files they verified.
// A Git snapshot records the base tree and the content of every changed or untracked file,
// so committing, branching or merging the verified files keeps the result valid,
// and a real change names the paths that differ.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const isGit = root => existsSync(join(root, '.git'))
// Paths are data. Never let a file name act as pathspec magic.
const env = { ...process.env, GIT_LITERAL_PATHSPECS: '1' }
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key]
const git = (root, args) => execFileSync('git', args, {
  cwd: root, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
})
const split = text => text.split('\0').filter(Boolean)
function revision(root) {
  if (!isGit(root)) return null
  try { return git(root, ['rev-parse', '--verify', 'HEAD']).trim() } catch { return null }
}

// Leave room for the executable, flags and Windows argument quoting.
function* chunks(paths) {
  let batch = []
  let bytes = 0
  for (const path of paths) {
    const cost = Buffer.byteLength(path) + 3
    if (batch.length && bytes + cost > 24000) {
      yield batch
      batch = []
      bytes = 0
    }
    batch.push(path)
    bytes += cost
  }
  if (batch.length) yield batch
}

function dirtyPaths(root, head, submodules = true) {
  const paths = split(git(root, ['ls-files', '-z', '--others', '--exclude-standard']))
  paths.push(...split(head ? git(root, ['diff', ...(submodules ? ['--ignore-submodules=none'] : []), '--no-ext-diff', '--no-renames', '--name-only', '-z', 'HEAD', '--'])
    : git(root, ['ls-files', '-z', '--cached'])))
  return [...new Set(paths)].sort()
}

// Snapshots from earlier releases hashed HEAD with the changed files. Keep comparing them the same way.
export function legacySnapshot(root) {
  const head = revision(root)
  const hash = createHash('sha256').update(head ?? 'uncommitted')
  const add = path => {
    const info = lstatSync(join(root, path), { throwIfNoEntry: false })
    hash.update(JSON.stringify([path, info?.mode, info?.size]))
    if (info?.isSymbolicLink()) hash.update(readlinkSync(join(root, path)))
    else if (info?.isFile()) {
      if (info.size > 16 * 1024 * 1024) hash.update(String(info.mtimeMs))
      else hash.update(readFileSync(join(root, path)))
    }
  }
  if (isGit(root)) {
    for (const path of dirtyPaths(root, head, false)) add(path)
  } else {
    const walk = dir => {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        if (['.git', 'node_modules', '.venv', '__pycache__', '.arnstack'].includes(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else add(path)
      }
    }
    walk('')
  }
  return hash.digest('hex')
}

const blob = data => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')

// Git ignores the executable bit when core.fileMode is false (Windows, WSL /mnt, network mounts).
function fileMode(root) {
  if (process.platform === 'win32') return false
  try { return git(root, ['config', '--bool', 'core.fileMode']).trim() !== 'false' } catch { return true }
}
const normal = (mode, track) => !track && mode === '100755' ? '100644' : mode

// Values use the tree's own form, "<mode>:<object id>", so working files compare with committed ones.
function working(root, paths, track) {
  const files = Object.create(null)
  const hashable = []
  for (const path of paths) {
    const info = lstatSync(join(root, path), { throwIfNoEntry: false })
    if (!info) files[path] = null
    else if (info.isSymbolicLink()) files[path] = '120000:' + blob(Buffer.from(readlinkSync(join(root, path))))
    else if (info.isDirectory()) {
      const nested = join(root, path)
      const head = revision(nested)
      const changes = isGit(nested) ? snapshot(nested).files : {}
      const dirty = Object.keys(changes).length ? ':' + createHash('sha256').update(JSON.stringify(changes)).digest('hex') : ''
      files[path] = '160000:' + (head ?? 'unknown') + dirty
    }
    else if (!info.isFile()) files[path] = 'other:' + info.mode
    else {
      files[path] = normal(info.mode & 0o100 ? '100755' : '100644', track)
      hashable.push(path)
    }
  }
  // Paths go as arguments, never on stdin, so quotes and newlines in names stay literal.
  const hash = batch => {
    let ids
    try {
      ids = git(root, ['hash-object', '--no-filters', '--', ...batch]).trim().split('\n')
    } catch (error) {
      // A concurrent test may have removed a report between lstat and hashing.
      const remaining = batch.filter(path => {
        if (lstatSync(join(root, path), { throwIfNoEntry: false })) return true
        files[path] = null
        return false
      })
      if (remaining.length === batch.length) throw error
      if (remaining.length) hash(remaining)
      return
    }
    batch.forEach((path, i) => { files[path] += ':' + ids[i] })
  }
  for (const batch of chunks(hashable)) hash(batch)
  return files
}

function committed(root, tree, paths, track) {
  const found = Object.fromEntries(paths.map(path => [path, null]))
  for (const batch of chunks(paths)) {
    for (const row of split(git(root, ['ls-tree', '-z', '--full-tree', tree, '--', ...batch]))) {
      const tab = row.indexOf('\t')
      const [mode, , id] = row.slice(0, tab).split(' ')
      found[row.slice(tab + 1)] = normal(mode, track) + ':' + id
    }
  }
  return found
}

// The paths whose current bytes Git wrote itself. Git records the size and times of each file it writes in
// the index, and `git diff-files` lists a file that no longer matches them, including after a hand change
// of line endings that normalizes to the same blob. Left out: files Git is told not to check (assume-unchanged,
// skip-worktree), which `git diff-files` skips, and files with a filter driver, whose checkout can change more
// than line endings. A hand change that is staged afterwards counts as written by Git: the index then describes
// the file on disk, whose bytes are what a checkout of the same commit gives.
function writtenByGit(root, paths) {
  const written = new Set()
  if (!paths.length) return written
  // `check-attr` prints "unspecified" or "unset" for a path with no filter, and the same word for a driver that
  // really has that name. A word counts as "no filter" only while no such driver is configured.
  let drivers = ''
  try { drivers = git(root, ['config', '--get-regexp', '^filter\\.(unspecified|unset)\\.']) } catch { /* none */ }
  const noFilter = ['unspecified', 'unset'].filter(word =>
    !drivers.split('\n').some(line => line.startsWith(`filter.${word}.`)))
  for (const batch of chunks(paths)) {
    // `ls-files -v` tags a plain index entry H; assume-unchanged entries get lowercase tags, skip-worktree ones S.
    const checked = split(git(root, ['ls-files', '-v', '-z', '--', ...batch]))
      .filter(entry => entry.startsWith('H ')).map(entry => entry.slice(2))
    if (!checked.length) continue
    // Three fields per path. A value can be empty (`filter=`), so empty fields are kept.
    const attributes = git(root, ['check-attr', '-z', 'filter', '--', ...checked]).split('\0')
    const plain = []
    for (let i = 0; i + 2 < attributes.length; i += 3) {
      if (noFilter.includes(attributes[i + 2])) plain.push(attributes[i])
    }
    if (!plain.length) continue
    const edited = new Set(split(git(root, ['diff-files', '--name-only', '-z', '--', ...plain])))
    for (const path of plain) if (!edited.has(path)) written.add(path)
  }
  return written
}

// Outside Git every file is listed with its content id, skipping dependency and state folders.
function folder(root) {
  const files = Object.create(null)
  const walk = dir => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (['.git', 'node_modules', '.venv', '__pycache__', '.arnstack'].includes(entry.name)) continue
      const path = dir ? dir + '/' + entry.name : entry.name
      const full = join(root, path)
      if (entry.isDirectory()) walk(path)
      else if (entry.isSymbolicLink()) files[path] = '120000:' + blob(Buffer.from(readlinkSync(full)))
      else if (entry.isFile()) {
        const info = lstatSync(full)
        files[path] = info.size > 64 * 1024 * 1024 ? `large:${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
          : (info.mode & 0o100 ? '100755:' : '100644:') + blob(readFileSync(full))
      }
    }
  }
  walk('')
  return { tree: null, files }
}

export function snapshot(root) {
  if (!isGit(root)) return folder(root)
  const head = revision(root)
  const tree = head ? git(root, ['rev-parse', head + '^{tree}']).trim() : EMPTY_TREE
  return { tree, files: working(root, dirtyPaths(root, head), fileMode(root)) }
}

const legacy = new WeakMap()
// Returns the paths whose content differs between a stored snapshot and the current checkout.
// An empty list means the checkout holds exactly the verified files.
export function changedPaths(root, stored, current) {
  if (typeof stored === 'string' || typeof current === 'string') {
    if (typeof stored === typeof current) return stored === current ? [] : ['(checkout)']
    if (!legacy.has(current)) legacy.set(current, legacySnapshot(root))
    return stored === legacy.get(current) ? [] : ['(checkout)']
  }
  const track = current.tree === null || fileMode(root)
  const before = Object.assign(Object.create(null), stored.files)
  const after = Object.assign(Object.create(null), current.files)
  if (stored.tree !== current.tree) {
    // Raw diff-tree output carries both sides' modes and ids, so committed paths need no extra lookup.
    let rows
    try { rows = split(git(root, ['diff-tree', '-r', '-z', '--no-renames', stored.tree, current.tree])) }
    catch { return ['(history rewritten)'] }
    for (let i = 0; i + 1 < rows.length; i += 2) {
      const [modeA, modeB, idA, idB] = rows[i].slice(1).split(' ')
      const path = rows[i + 1]
      if (!Object.hasOwn(before, path)) before[path] = modeA === '000000' ? null : normal(modeA, track) + ':' + idA
      if (!Object.hasOwn(after, path)) after[path] = modeB === '000000' ? null : normal(modeB, track) + ':' + idB
    }
  }
  // A path listed on one side only is unchanged from that side's tree, which equals the other tree there.
  const lookup = (side, other, tree) => {
    const missing = Object.keys(other).filter(path => !Object.hasOwn(side, path))
    if (!missing.length) return
    if (tree === null) for (const path of missing) side[path] = null
    else Object.assign(side, committed(root, tree, missing, track))
  }
  lookup(before, after, stored.tree)
  lookup(after, before, current.tree)
  // A previously dirty file can now be clean because it was committed. Compare
  // the bytes still on disk, since Git may have normalized them in the tree.
  if (current.tree !== null) {
    const clean = Object.keys(stored.files).filter(path => !Object.hasOwn(current.files, path) &&
      /^100(644|755):/.test(stored.files[path]) && /^100(644|755):/.test(after[path]))
    const disk = working(root, clean, track)
    // Git also writes a committed file again on checkout, converting line endings for core.autocrlf and eol
    // attributes. When the commit holds the verified bytes and Git wrote the file on disk, it is unchanged.
    const id = value => value?.split(':')[1]
    const rewritten = clean.filter(path => disk[path] && id(disk[path]) !== id(stored.files[path]) &&
      id(after[path]) === id(stored.files[path]))
    const written = writtenByGit(root, rewritten)
    for (const path of clean) {
      after[path] = written.has(path) ? disk[path].split(':')[0] + ':' + id(stored.files[path]) : disk[path]
    }
  }
  const normalize = value => value && normal(value.split(':')[0], track) + ':' + value.split(':').slice(1).join(':')
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter(path => normalize(before[path]) !== normalize(after[path]))
}
