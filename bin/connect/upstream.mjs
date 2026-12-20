import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { document } from './indexer.mjs'

// Git output is handled as latin1 "byte strings" so paths and messages round-trip exactly.
const bytes = value => Buffer.from(value, 'utf8').toString('latin1')
const text = value => Buffer.from(value, 'latin1').toString('utf8')
const MiB = 1024 * 1024
const limits = { files: 50, dropped: 20, message: 4096, hunkLines: 120, commitBrief: 16384, briefs: 256 * 1024 }
const scratch = {
  GIT_AUTHOR_NAME: 'Arnstack Connect', GIT_AUTHOR_EMAIL: 'connect@arnstack.invalid', GIT_AUTHOR_DATE: '@0 +0000',
  GIT_COMMITTER_NAME: 'Arnstack Connect', GIT_COMMITTER_EMAIL: 'connect@arnstack.invalid', GIT_COMMITTER_DATE: '@0 +0000',
}
const settings = {
  'core.quotePath': 'false', 'core.fsmonitor': 'false', 'merge.conflictStyle': 'diff3', 'diff.noprefix': 'false',
  'diff.mnemonicPrefix': 'false', 'diff.relative': 'false', 'color.ui': 'false', 'log.showSignature': 'false',
  'gc.auto': '0', 'maintenance.auto': 'false', 'i18n.logOutputEncoding': 'UTF-8', 'core.commentChar': '#',
}
const redirect = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|QUARANTINE_PATH|REPLACE_REF_BASE|GRAFT_FILE|SHALLOW_FILE|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|AUTHOR_\w+|EXTERNAL_DIFF|DIFF_OPTS)$/

function environment(extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !redirect.test(key)))
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', LC_ALL: 'C', LANGUAGE: 'C' })
  Object.entries(settings).forEach(([key, value], index) => {
    env['GIT_CONFIG_KEY_' + index] = key
    env['GIT_CONFIG_VALUE_' + index] = value
  })
  env.GIT_CONFIG_COUNT = String(Object.keys(settings).length)
  return Object.assign(env, extra)
}

export function runner(cwd, extra) {
  const env = environment(extra)
  return (args, { input, ok = [0], raw, stdio, env: more } = {}) => {
    const result = spawnSync('git', ['-C', cwd, ...args], {
      env: more ? { ...env, ...more } : env, stdio, maxBuffer: 512 * MiB,
      input: typeof input === 'string' ? Buffer.from(input, 'latin1') : input,
    })
    if (result.error) throw Error('git ' + args[0] + ' failed: ' + (result.error.code ?? 'error'))
    if (!ok.includes(result.status)) {
      const detail = String(result.stderr ?? '').split('\n').find(line => line.trim()) ?? ''
      throw Error('git ' + args.find(arg => !arg.startsWith('-')) + ' failed' + (detail ? ': ' + detail.slice(0, 200) : ''))
    }
    return raw ? result : result.stdout ? result.stdout.toString('latin1') : ''
  }
}

// Config validation ---------------------------------------------------------

const known = (value, keys, what) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected ' + what + ' object')
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw Error('Unknown ' + what + ' field: ' + key)
  return value
}

function ref(value, what) {
  if (value === undefined) return 'HEAD'
  if (typeof value !== 'string' || !/^[^\s\x00-\x1f\x7f:\\-][^\s\x00-\x1f\x7f:\\]{0,255}$/.test(value)) throw Error('Invalid ' + what)
  return value
}

function relative(value, what, empty = false) {
  if (typeof value !== 'string') throw Error('Invalid ' + what)
  const path = value.replace(/\/+$/, '')
  if (path === '' && empty) return ''
  if (path.startsWith('/') || /[\\\0]/.test(path) || path.split('/').some(part => ['', '.', '..'].includes(part) || /^\.git$/i.test(part)))
    throw Error('Unsafe ' + what + ': ' + value)
  return bytes(path)
}

// Supports *, ** and ?. A pattern without a slash matches a file name at any depth.
function glob(pattern) {
  if (typeof pattern !== 'string' || !pattern || pattern.startsWith('/') || /[\\\0]/.test(pattern) ||
      pattern.split('/').some(part => part === '..' || part === '.'))
    throw Error('Invalid path pattern: ' + pattern)
  let source = ''
  pattern = bytes(pattern)
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '*' && pattern[i + 1] === '*' && (i === 0 || pattern[i - 1] === '/')) {
      if (pattern[i + 2] === '/') { source += '(?:[^/]*/)*'; i += 2; continue }
      if (i + 2 === pattern.length) { source += '.*'; i++; continue }
    }
    source += char === '*' ? '[^/]*' : char === '?' ? '[^/]' : char.replace(/[.+^${}()|[\]]/g, '\\$&')
  }
  const regex = new RegExp('^' + source + '$', 's')
  return pattern.includes('/') ? path => regex.test(path) : path => regex.test(path.slice(path.lastIndexOf('/') + 1))
}

function repository(base, value, what) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw Error('Invalid ' + what + ' path')
  const path = fs.realpathSync(resolve(base, value))
  if (!fs.statSync(path).isDirectory()) throw Error('Expected ' + what + ' directory')
  return path
}

function load(configFile) {
  const file = fs.realpathSync(configFile)
  const source = fs.readFileSync(file)
  const spec = known(document(file), ['fork', 'upstreams'], 'upstream config')
  const base = dirname(file)
  const fork = known(spec.fork, ['path', 'ref'], 'fork')
  if (!Array.isArray(spec.upstreams) || !spec.upstreams.length) throw Error('Expected a nonempty upstreams list')
  const names = new Set()
  const upstreams = spec.upstreams.map(item => {
    const up = known(item, ['name', 'path', 'ref', 'since', 'pathMap', 'include', 'exclude', 'skip', 'firstParent', 'limit', 'keepDeleted'], 'upstream')
    if (typeof up.name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(up.name) || names.has(up.name))
      throw Error('Expected a unique upstream name')
    names.add(up.name)
    const pathMap = (up.pathMap ?? []).map(entry => {
      known(entry, ['from', 'to'], 'pathMap entry')
      return { from: relative(entry.from, 'pathMap from', true), to: relative(entry.to, 'pathMap to', true) }
    }).sort((a, b) => b.from.length - a.from.length)
    if (new Set(pathMap.map(entry => entry.from)).size !== pathMap.length) throw Error('Duplicate pathMap source')
    const list = (value, what) => {
      if (value === undefined) return []
      if (!Array.isArray(value)) throw Error('Expected ' + what + ' list')
      return value.map(glob)
    }
    const skip = up.skip ?? []
    if (!Array.isArray(skip) || skip.some(sha => typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/.test(sha))) throw Error('Expected skip commit IDs')
    if (up.limit !== undefined && (!Number.isSafeInteger(up.limit) || up.limit < 1)) throw Error('Invalid upstream limit')
    for (const key of ['firstParent', 'keepDeleted'])
      if (up[key] !== undefined && typeof up[key] !== 'boolean') throw Error('Invalid upstream ' + key)
    return {
      name: up.name, path: repository(base, up.path, 'upstream'), ref: ref(up.ref, 'upstream ref'),
      since: up.since === undefined ? undefined : ref(up.since, 'since'), pathMap, skip,
      include: list(up.include, 'include'), exclude: list(up.exclude, 'exclude'),
      firstParent: up.firstParent === true, limit: up.limit ?? 5000, keepDeleted: up.keepDeleted === true,
    }
  })
  return { file, digest: createHash('sha256').update(source).digest('hex'),
    fork: { path: repository(base, fork.path, 'fork'), ref: ref(fork.ref, 'fork ref') }, upstreams }
}

// Session: a scratch object directory with the fork and upstreams as alternates ---------

function commitOf(git, value, what) {
  const sha = git(['rev-parse', '--verify', '--quiet', '--end-of-options', value + '^{commit}'], { ok: [0, 1] }).trim()
  if (!sha) throw Error('Unknown ' + what + ': ' + value)
  return sha
}

function objectsOf(git) {
  const path = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trim()
  if (!path || path.includes(delimiter) || path.startsWith('"')) throw Error('Unsupported repository path')
  return text(path)
}

function open(config) {
  const fork = runner(config.fork.path)
  const format = fork(['rev-parse', '--show-object-format']).trim()
  const check = (git, what) => {
    if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'false') throw Error('Unshallow the ' + what + ' clone first')
    if (git(['rev-parse', '--show-object-format']).trim() !== format) throw Error('Object format differs for ' + what)
  }
  check(fork, 'fork')
  const heads = config.upstreams.map(up => {
    const git = runner(up.path)
    check(git, up.name)
    return { head: commitOf(git, up.ref, up.name + ' ref'), since: up.since && commitOf(git, up.since, up.name + ' since'), objects: objectsOf(git) }
  })
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'arnstack-upstream-'))
  try {
    for (const sub of ['pack', 'info']) fs.mkdirSync(join(dir, 'objects', sub), { recursive: true })
    const git = runner(config.fork.path, {
      GIT_INDEX_FILE: join(dir, 'index'), GIT_OBJECT_DIRECTORY: join(dir, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objectsOf(fork), ...heads.map(item => item.objects)].join(delimiter),
    })
    const tip = commitOf(fork, config.fork.ref, 'fork ref')
    return { dir, git, fork, heads, tip, zero: '0'.repeat(tip.length) }
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

// Trees ---------------------------------------------------------------------

function listTree(git, tree) {
  return git(['ls-tree', '-r', '-z', '--full-tree', tree]).split('\0').filter(Boolean).map(record => {
    const tab = record.indexOf('\t')
    const [mode, type, oid] = record.slice(0, tab).split(' ')
    return { mode, type, oid, path: record.slice(tab + 1) }
  })
}

// Mode 0 removes a path; update-index still expects a well-formed object ID there.
const entry = change => (change.delete ? '0' : change.mode) + ' ' + change.oid + '\t' + change.path + '\0'

// update-index --index-info always replaces: adding a/b silently removes a file a and the reverse.
// Paths written together must not collide, and every path removed from the base must be an explicit
// deletion, so a filtered deletion or a mapped path can never remove a file implicitly.
function writeTree(git, base, changes) {
  if (base && !changes.length) return base
  const adds = new Set(changes.filter(c => !c.delete).map(c => c.path))
  for (const path of adds) {
    const clash = ancestors(path).find(dir => adds.has(dir))
    if (clash !== undefined) throw Error('path collision at ' + text(clash))
  }
  git(base ? ['read-tree', base] : ['read-tree', '--empty'])
  const ordered = [...changes.filter(c => c.delete), ...changes.filter(c => !c.delete)]
  if (ordered.length) git(['update-index', '-z', '--index-info'], { input: ordered.map(entry).join('') })
  const tree = git(['write-tree']).trim()
  if (base) {
    const deletes = new Set(changes.filter(c => c.delete).map(c => c.path))
    const parts = git(['diff-tree', '-r', '-z', '--no-renames', '--diff-filter=D', '--name-only', base, tree]).split('\0')
    const removed = parts.find(path => path && !deletes.has(path))
    if (removed !== undefined) throw Error('path collision at ' + text(removed))
  }
  return tree
}

function diffRaw(git, parent, commit) {
  const parts = git(['diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', '--raw', ...(parent ? [parent] : ['--root']), commit]).split('\0')
  const changes = []
  for (let i = 0; i + 1 < parts.length && parts[i].startsWith(':'); i += 2) {
    const [, mode, before, oid, status] = parts[i].slice(1).split(' ')
    changes.push(status === 'D' ? { path: parts[i + 1], delete: true, oid: before } : { path: parts[i + 1], mode, oid })
  }
  return changes
}

function patchId(git, from, to) {
  if (from === to) return []
  const diff = git(['diff-tree', '-p', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', from, to], { raw: true }).stdout
  if (!diff.length) return []
  return [git(['patch-id', '--stable'], { input: diff }).split(' ')[0]].filter(Boolean)
}

// Patch IDs of one upstream diff under several path variants, e.g. before and after fork renames.
// Each variant maps an upstream path to a fork path, or to undefined to leave the file out.
function patchIds(git, parent, sha, variants) {
  const diff = git(['diff-tree', '-p', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', ...(parent ? [parent] : ['--root']), sha])
  const sections = diff.split(/^(?=diff --git )/m).filter(section => section.startsWith('diff --git '))
  const parsed = sections.map(section => {
    const first = section.slice(0, section.indexOf('\n'))
    const size = (first.length - 16) / 2
    const path = first.slice(13, 13 + size)
    return Number.isInteger(size) && first === 'diff --git a/' + path + ' b/' + path ? { path, section } : undefined
  })
  if (parsed.some(item => !item)) return
  const texts = new Set(variants.map(map => parsed.map(({ path, section }) => {
    const target = map(path)
    if (target === undefined) return ''
    const body = section.search(/^(?:@@|GIT binary patch|Binary files)/m)
    const header = (body === -1 ? section : section.slice(0, body)).split('\n').map(line =>
      line === 'diff --git a/' + path + ' b/' + path ? 'diff --git a/' + target + ' b/' + target
        : line === '--- a/' + path ? '--- a/' + target : line === '+++ b/' + path ? '+++ b/' + target : line).join('\n')
    return header + (body === -1 ? '' : section.slice(body))
  }).join('')).filter(Boolean))
  if (!texts.size) return []
  const input = [...texts].map((patch, index) => 'commit ' + String(index).padStart(sha.length, '0') + '\n' + patch).join('')
  return git(['patch-id', '--stable'], { input }).split('\n').map(line => line.split(' ')[0]).filter(Boolean)
}

// Path mapping ----------------------------------------------------------------

function mapPath(pathMap, path) {
  for (const { from, to } of pathMap) {
    if (from !== '' && path !== from && !path.startsWith(from + '/')) continue
    const rest = from === '' ? path : path.slice(from.length + 1)
    return to === '' ? rest : rest === '' ? to : to + '/' + rest
  }
  return path
}

const ancestors = path => {
  const dirs = []
  for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) dirs.push(path.slice(0, i))
  return dirs
}

// File renames from diff -M plus directory renames they imply where the old directory is gone.
// Tiny or duplicated files (empty __init__.py, license stubs) pair up by accident in large refactors,
// so they never count as renames, and a directory moves only when most of its files moved together.
function forkRenames(git, fromTree, toTree, tipFiles) {
  const result = git(['diff-tree', '-r', '-z', '-M', '--raw', '--no-abbrev', fromTree, toTree], { raw: true })
  const parts = result.stdout.toString('latin1').split('\0')
  const before = listTree(git, fromTree).filter(item => item.type === 'blob')
  const copies = new Map()
  for (const { oid } of before) copies.set(oid, (copies.get(oid) ?? 0) + 1)
  const raw = []
  for (let i = 0; i < parts.length && parts[i];) {
    const meta = parts[i].split(' ')
    if (meta[4]?.startsWith('R')) { raw.push({ oid: meta[2], score: Number(meta[4].slice(1)), old: parts[i + 1], now: parts[i + 2] }); i += 3 } else i += 2
  }
  const sizes = new Map()
  if (raw.length) {
    const out = git(['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: [...new Set(raw.map(item => item.oid))].join('\n') + '\n' })
    for (const line of out.split('\n')) {
      const [oid, size] = line.split(' ')
      if (size) sizes.set(oid, Number(size))
    }
  }
  const files = new Map()
  for (const { oid, score, old, now } of raw) {
    const name = path => path.slice(path.lastIndexOf('/') + 1)
    if ((sizes.get(oid) ?? 0) < 32 || (copies.get(oid) ?? 0) > 1) continue
    if (name(old) !== name(now) && score < 90) continue
    files.set(old, now)
  }
  const tipDirs = new Set([...tipFiles].flatMap(ancestors))
  const population = new Map()
  for (const { path } of before) for (const dir of ancestors(path)) population.set(dir, (population.get(dir) ?? 0) + 1)
  const candidates = new Map()
  for (const [old, now] of files) {
    const a = old.split('/'), b = now.split('/')
    let same = 0
    while (same < Math.min(a.length, b.length) - 1 && a.at(-1 - same) === b.at(-1 - same)) same++
    if (a.at(-1) !== b.at(-1)) continue
    for (let drop = 1; drop <= same && drop < a.length && drop < b.length; drop++) {
      const from = a.slice(0, -drop).join('/'), to = b.slice(0, -drop).join('/')
      if (from === to) break
      if (!candidates.has(from)) candidates.set(from, new Map())
      const targets = candidates.get(from)
      targets.set(to, (targets.get(to) ?? 0) + 1)
    }
  }
  const dirs = []
  for (const [from, targets] of candidates) {
    if (targets.size !== 1 || tipDirs.has(from)) continue
    const [[to, support]] = targets
    if (support >= 2 ? support * 2 >= (population.get(from) ?? 0) : population.get(from) === 1) dirs.push({ from, to })
  }
  dirs.sort((a, b) => b.from.length - a.from.length)
  return { files, dirs, limited: /inexact rename detection was skipped/.test(String(result.stderr)) }
}

function renamer({ files, dirs }) {
  return (path, used) => {
    if (files.has(path)) {
      used?.set(path, files.get(path))
      return files.get(path)
    }
    for (const { from, to } of dirs) {
      if (!path.startsWith(from + '/')) continue
      used?.set(from + '/', to + '/')
      return to + path.slice(from.length)
    }
    return path
  }
}

// Fork point ------------------------------------------------------------------

function estimate(git, up, head, tip) {
  const firstParents = git(['rev-list', '--first-parent', '--reverse', tip]).split('\n').filter(Boolean)
  const early = firstParents.slice(0, 20).map(sha => ({ sha, files: listTree(git, sha).filter(e => e.type === 'blob') }))
  const most = Math.max(...early.map(item => item.files.length))
  const forkBase = early.find(item => item.files.length * 2 >= most)
  const exact = new Set(forkBase.files.map(e => e.path + '\0' + e.oid))
  const blobs = new Set(forkBase.files.map(e => e.oid))
  const line = git(['rev-list', '--first-parent', '--reverse', head]).split('\n').filter(Boolean)
  const scores = new Map()
  const score = index => {
    if (!scores.has(index)) {
      let matched = 0, shared = 0
      for (const e of listTree(git, line[index])) {
        if (e.type !== 'blob') continue
        if (exact.has(mapPath(up.pathMap, e.path) + '\0' + e.oid)) matched++
        if (blobs.has(e.oid)) shared++
      }
      scores.set(index, { matched, shared })
    }
    return scores.get(index)
  }
  const better = (a, b) => {
    const x = score(a), y = score(b)
    return x.matched !== y.matched ? x.matched > y.matched : x.shared !== y.shared ? x.shared > y.shared : a < b
  }
  const sample = (lo, hi, best) => {
    const step = Math.max(1, Math.ceil((hi - lo) / 64))
    for (let i = lo; i <= hi; i += step) if (best === undefined || better(i, best)) best = i
    if (better(hi, best)) best = hi
    return { best, step }
  }
  let { best, step } = sample(0, line.length - 1)
  while (step > 1) ({ best, step } = sample(Math.max(0, best - step), Math.min(line.length - 1, best + step), best))
  const { matched, shared } = score(best)
  if (!matched) throw Error('No ' + up.name + ' commit shares files with the fork. Set since or pathMap.')
  return { sha: line[best], method: 'estimate', score: { matched, shared, forkFiles: forkBase.files.length }, forkBase: forkBase.sha, sampled: scores.size }
}

// Fork commits since the fork point: patch IDs and cherry-pick provenance.
function forkIndex(session, range) {
  const { git, dir } = session
  const file = join(dir, 'fork.patch')
  const out = fs.openSync(file, 'w')
  try {
    git(['log', '--no-merges', '--no-renames', '--no-ext-diff', '--no-textconv', '--binary', '--src-prefix=a/', '--dst-prefix=b/', '-p', '--format=commit %H', ...range],
      { stdio: ['ignore', out, 'pipe'] })
  } finally { fs.closeSync(out) }
  const input = fs.openSync(file, 'r')
  let ids
  try {
    ids = git(['patch-id', '--stable'], { stdio: [input, 'pipe', 'pipe'] })
  } finally {
    fs.closeSync(input)
    fs.rmSync(file, { force: true })
  }
  const messages = git(['log', '-z', '--format=%B', ...range])
  return {
    patches: new Set(ids.split('\n').map(line => line.split(' ')[0]).filter(Boolean)),
    picked: new Set([...messages.matchAll(/\(cherry picked from commit ([0-9a-f]{40,64})\)/g)].map(match => match[1])),
  }
}

// Commits and conflicts -------------------------------------------------------

function parseCommit(raw) {
  const split = raw.indexOf('\n\n')
  const headers = (split === -1 ? raw : raw.slice(0, split)).split('\n')
  const author = /^author (.*) <(.*)> (\d+) ([+-]\d{4})$/.exec(headers.find(line => line.startsWith('author ')) ?? '')
  if (!author) throw Error('Unsupported commit author')
  const encoding = headers.find(line => line.startsWith('encoding '))?.slice(9)
  return { author, encoding: /^[\w.:-]{1,40}$/.test(encoding ?? '') ? encoding : undefined, message: split === -1 ? '' : raw.slice(split + 2) }
}

function provenance(message, sha) {
  const body = message.replace(/\s+$/, '')
  const last = body.slice(body.lastIndexOf('\n\n') + 2).split('\n')
  const trailers = body.includes('\n\n') && last.every(line => /^[\w-]+: /.test(line))
  return body + (trailers ? '\n' : '\n\n') + '(cherry picked from commit ' + sha + ')\n'
}

function parseMerge(output) {
  const parts = output.split('\0')
  const stages = new Map(), types = new Map()
  let i = 1
  for (; i < parts.length && parts[i] !== ''; i++) {
    const tab = parts[i].indexOf('\t')
    const path = parts[i].slice(tab + 1)
    if (!stages.has(path)) stages.set(path, new Set())
    stages.get(path).add(parts[i].slice(0, tab).split(' ')[2])
  }
  for (i++; i < parts.length && /^\d+$/.test(parts[i]);) {
    const count = Number(parts[i++])
    const paths = parts.slice(i, i + count)
    i += count
    const type = parts[i]
    i += 2
    if (!type?.startsWith('CONFLICT')) continue
    for (const path of paths) {
      if (!types.has(path)) types.set(path, new Set())
      types.get(path).add(type.replace(/^CONFLICT \((.*)\)$/, '$1'))
    }
  }
  return { tree: parts[0], files: [...new Set([...stages.keys(), ...types.keys()])].sort(), stages, types }
}

const relabel = line => line.replace(/^<{7} .*/, '<<<<<<< fork').replace(/^\|{7} .*/, '||||||| upstream-parent').replace(/^>{7} .*/, '>>>>>>> upstream')

function hunks(content) {
  const lines = content.split('\n'), found = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('<<<<<<< ')) continue
    let end = i
    while (end < lines.length - 1 && !lines[end].startsWith('>>>>>>> ')) end++
    const from = Math.max(0, i - 3)
    let chunk = lines.slice(from, Math.min(lines.length, end + 4)).map(relabel).map(line => line.length > 400 ? line.slice(0, 400) + ' [cut]' : line)
    if (chunk.length > limits.hunkLines) {
      const half = limits.hunkLines / 2
      chunk = [...chunk.slice(0, half), '[' + (chunk.length - limits.hunkLines) + ' lines omitted]', ...chunk.slice(-half)]
    }
    found.push({ line: from + 1, text: chunk.join('\n') })
    i = end
  }
  return found
}

// Briefs are measured as compact JSON in UTF-8 bytes, all fields included.
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value))

function cut(value, max) {
  const buffer = Buffer.from(value, 'utf8')
  if (buffer.length <= max) return value
  let end = max
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end--
  return buffer.subarray(0, end).toString('utf8')
}

// Fills a brief up to cap bytes: the message first, then each file, then its hunks while they fit.
// Anything left out marks the brief truncated. Returns nothing when not even the bare brief fits.
function conflictBrief(head, conflicts, cap) {
  const brief = { ...head, message: cut(head.message, limits.message), files: [], truncated: true }
  if (jsonBytes(brief) > cap) brief.message = ''
  if (jsonBytes(brief) > cap) return
  let truncated = brief.message !== head.message, total = jsonBytes(brief)
  for (const { file, type, hunks: found } of conflicts) {
    const item = { file, type, hunks: [] }
    const extra = jsonBytes(item) + (brief.files.length ? 1 : 0)
    if (total + extra > cap) { truncated = true; break }
    brief.files.push(item)
    total += extra
    for (const hunk of found ?? []) {
      const more = jsonBytes(hunk) + (item.hunks.length ? 1 : 0)
      if (total + more > cap) { truncated = true; continue }
      item.hunks.push(hunk)
      total += more
    }
  }
  if (!truncated) delete brief.truncated
  return brief
}

// Analysis --------------------------------------------------------------------

function analyze(config, session, { strict = false, record = false } = {}) {
  const { git, tip: forkTip } = session
  const forkTree = git(['rev-parse', forkTip + '^{tree}']).trim()
  const tipFiles = new Set(listTree(git, forkTree).map(e => e.path))
  const wrapped = new Map()
  const wrap = tree => {
    if (!wrapped.has(tree)) wrapped.set(tree, git(['commit-tree', '--no-gpg-sign', tree], { input: 'arnstack scratch\n', env: scratch }).trim())
    return wrapped.get(tree)
  }
  const emptyTree = writeTree(git, undefined, [])
  const indexes = new Map()
  const rows = [], bySha = new Map(), byPatch = new Map(), briefs = [], applied = [], reports = []
  const conflicted = new Map()
  // briefBytes counts the briefs array as compact JSON, brackets and commas included.
  let tip = forkTip, tipTree = forkTree, briefBytes = 2, omitted = 0

  config.upstreams.forEach((up, position) => {
    const { head, since } = session.heads[position]
    const mergeBase = git(['merge-base', forkTip, head], { ok: [0, 1] }).trim() || undefined
    if (since && git(['merge-base', '--is-ancestor', since, head], { ok: [0, 1], raw: true }).status !== 0)
      throw Error(up.name + ' since is not an ancestor of its ref')
    const forkPoint = since ? { sha: since, method: 'since' } : mergeBase ? { sha: mergeBase, method: 'merge-base' } : estimate(git, up, head, forkTip)
    const range = mergeBase ? ['^' + mergeBase, forkTip] : [forkTip]
    const key = range.join(' ')
    if (!indexes.has(key)) indexes.set(key, forkIndex(session, range))
    const index = indexes.get(key)

    // Map the fork point with pathMap, then follow the fork's own renames from there.
    const pointFiles = listTree(git, forkPoint.sha)
    const mapped = pointFiles.map(e => ({ ...e, path: mapPath(up.pathMap, e.path) }))
    const renames = forkRenames(git, writeTree(git, undefined, unique(mapped)), forkTree, tipFiles)
    const rename = renamer(renames)
    const identity = !up.pathMap.length && !renames.files.size && !renames.dirs.length
    const mapFull = path => rename(mapPath(up.pathMap, path))
    const pointMapped = new Set(pointFiles.map(e => mapFull(e.path)))
    const tipDirs = new Set([...tipFiles].flatMap(ancestors))
    const deletedDirs = new Set([...pointMapped].flatMap(ancestors).filter(dir => !tipDirs.has(dir)))
    const dropped = path => !up.keepDeleted && ((pointMapped.has(path) && !tipFiles.has(path)) || ancestors(path).some(dir => deletedDirs.has(dir)))
    const selected = (source, path) => (!up.include.length || up.include.some(match => match(source) || match(path))) &&
      !up.exclude.some(match => match(source) || match(path))
    const cache = new Map()
    const mappedTree = (sha, tree) => {
      if (!sha) return emptyTree
      if (identity) return tree ?? git(['rev-parse', sha + '^{tree}']).trim()
      if (!cache.has(sha)) {
        const entries = unique(listTree(git, sha).map(e => ({ ...e, path: mapFull(e.path) })))
        cache.set(sha, writeTree(git, undefined, entries))
      }
      return cache.get(sha)
    }

    // With firstParent, a merge on the main line is replayed as its first-parent diff, like cherry-pick -m 1,
    // because its second-parent commits are never listed.
    const log = git(['log', '-z', '--topo-order', '--reverse', ...(up.firstParent ? ['--first-parent'] : ['--no-merges']),
      '--format=%H%x1f%T%x1f%P%x1f%aI%x1f%s', '^' + forkPoint.sha, ...(mergeBase ? ['^' + forkTip] : []), head]).split('\0').filter(Boolean)
    const candidates = log.slice(0, up.limit)
    const counts = {}
    for (const line of candidates) {
      const [sha, tree, parents, date, ...subject] = line.split('\x1f')
      const parent = parents.split(' ')[0] || undefined
      if (bySha.has(sha)) {
        bySha.get(sha).alsoIn.push(up.name)
        continue
      }
      const row = { upstream: up.name, sha, subject: text(subject.join('\x1f')).slice(0, 300), date, alsoIn: [] }
      rows.push(row)
      bySha.set(sha, row)
      const status = (value, extra) => {
        Object.assign(row, { status: value }, extra)
        counts[value] = (counts[value] ?? 0) + 1
      }
      if (up.skip.some(prefix => sha.startsWith(prefix))) { status('skipped'); continue }
      if (index.picked.has(sha)) { status('present', { via: 'trailer' }); continue }
      let base, full, theirs, kept, all, used = new Map()
      try {
        base = mappedTree(parent)
        all = diffRaw(git, parent, sha).map(change => ({ ...change, source: change.path, path: identity ? change.path : rename(mapPath(up.pathMap, change.path), used) }))
        if (new Set(all.map(change => change.path)).size !== all.length) throw Error('path collision')
        full = identity ? tree : writeTree(git, base, all)
        if (!identity) cache.set(sha, full)
        kept = all.filter(change => selected(change.source, change.path) && !dropped(change.path))
        theirs = kept.length === all.length ? full : writeTree(git, base, kept)
      } catch (error) {
        status('unsupported', { reason: error.message.slice(0, 200) })
        continue
      }
      const files = kept.map(change => text(change.path))
      const areas = Map.groupBy(files, file => file.includes('/') ? file.slice(0, file.indexOf('/')) : '.')
      Object.assign(row, {
        files: files.slice(0, limits.files), fileCount: files.length,
        area: [...areas].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0]?.[0] ?? '.',
      })
      const lost = all.filter(change => selected(change.source, change.path) && dropped(change.path))
      if (lost.length) row.dropped = lost.slice(0, limits.dropped).map(change => text(change.path))
      if (all.length - kept.length - lost.length) row.excluded = all.length - kept.length - lost.length
      if (used.size) row.renames = [...used].map(([from, to]) => ({ from: text(from), to: text(to) }))
      if (!all.length) { status('empty'); continue }
      if (!kept.length) { status('filtered'); continue }
      const target = new Map(all.map(change => [change.source, change]))
      const keep = new Set(kept.map(change => change.source))
      const variants = [path => target.get(path)?.path, path => keep.has(path) ? target.get(path).path : undefined]
      if (!identity && (renames.files.size || renames.dirs.length)) variants.push(
        path => mapPath(up.pathMap, path), path => keep.has(path) ? mapPath(up.pathMap, path) : undefined)
      const ids = patchIds(git, parent, sha, variants) ?? [...patchId(git, base, full), ...(theirs === full ? [] : patchId(git, base, theirs))]
      if (ids.some(id => index.patches.has(id))) { status('present', { via: 'patch-id' }); continue }
      // Only an earlier upstream makes a duplicate. A patch repeated within one upstream, e.g. a fix
      // reapplied after its revert, is merged again because the commits between them may undo it.
      const twin = ids.map(id => byPatch.get(id)).find(item => item && item.upstream !== up.name)
      if (twin) { status('duplicate', { duplicateOf: twin.sha }); continue }
      for (const id of ids) if (!byPatch.has(id)) byPatch.set(id, { upstream: up.name, sha })

      const paths = kept.map(change => change.path)
      const overlaps = [...new Set(paths.flatMap(path => conflicted.get(path) ?? []))]
      if (overlaps.length) row.overlaps = overlaps
      if (strict && overlaps.length) {
        for (const path of paths) conflicted.set(path, [...(conflicted.get(path) ?? []), sha])
        status('blocked')
        continue
      }
      const merge = git(['merge-tree', '-z', '--write-tree', '--merge-base=' + wrap(base), tip, wrap(theirs)], { ok: [0, 1], raw: true })
      const result = parseMerge(merge.stdout.toString('latin1'))
      if (merge.status === 0) {
        if (result.tree === tipTree) { status('present', { via: 'content' }); continue }
        const { author, encoding, message } = parseCommit(git(['cat-file', 'commit', sha]))
        const identityEnv = {
          GIT_AUTHOR_NAME: text(author[1]), GIT_AUTHOR_EMAIL: text(author[2]), GIT_AUTHOR_DATE: '@' + author[3] + ' ' + author[4],
          ...(record ? {} : { GIT_COMMITTER_NAME: scratch.GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL: scratch.GIT_COMMITTER_EMAIL, GIT_COMMITTER_DATE: scratch.GIT_COMMITTER_DATE }),
        }
        const args = [...(encoding ? ['-c', 'i18n.commitEncoding=' + encoding] : []), 'commit-tree', ...(record ? [] : ['--no-gpg-sign']), result.tree, '-p', tip]
        tip = git(args, { input: provenance(message, sha), env: identityEnv }).trim()
        tipTree = result.tree
        applied.push({ upstream: up.name, sha, commit: tip })
        status('clean')
        continue
      }
      const conflicts = result.files.map(path => {
        const stages = result.stages.get(path) ?? new Set()
        const item = { file: text(path), type: [...(result.types.get(path) ?? ['contents'])].join(', ') }
        if (stages.has('2') && stages.has('3')) {
          // Paths are latin1 byte strings, which argv would re-encode, so name the blob on stdin.
          const out = path.includes('\n') ? Buffer.alloc(0) : git(['cat-file', '--batch'], { input: result.tree + ':' + path + '\n', raw: true }).stdout
          const header = /^[0-9a-f]+ blob (\d+)\n/.exec(out.subarray(0, 200).toString('latin1'))
          const blob = header ? out.subarray(header[0].length, header[0].length + Number(header[1])) : Buffer.alloc(0)
          if (blob.length <= 2 * MiB && !blob.includes(0)) item.hunks = hunks(blob.toString('utf8'))
        }
        return item
      })
      for (const path of paths) conflicted.set(path, [...(conflicted.get(path) ?? []), sha])
      row.conflicts = conflicts.map(({ file, type, hunks }) => ({ file, type, ...(hunks && { hunks: hunks.length }) }))
      status('conflict')
      const { message } = parseCommit(git(['cat-file', 'commit', sha]))
      const brief = conflictBrief({ upstream: up.name, sha, subject: row.subject, message: text(message) }, conflicts,
        Math.min(limits.commitBrief, limits.briefs - briefBytes - (briefs.length ? 1 : 0)))
      if (!brief) { omitted++; continue }
      briefBytes += jsonBytes(brief) + (briefs.length ? 1 : 0)
      briefs.push(brief)
    }
    reports.push({
      name: up.name, ref: up.ref, head, forkPoint,
      renames: { files: renames.files.size, directories: renames.dirs.map(({ from, to }) => ({ from: text(from), to: text(to) })), ...(renames.limited && { limited: true }) },
      candidates: log.length, ...(log.length > candidates.length && { truncated: log.length - candidates.length }), counts,
    })
  })
  for (const row of rows) if (!row.alsoIn.length) delete row.alsoIn
  const summary = {}, areas = {}
  for (const row of rows) {
    summary[row.status] = (summary[row.status] ?? 0) + 1
    if (row.area) (areas[row.area] ??= {})[row.status] = (areas[row.area][row.status] ?? 0) + 1
  }
  // A named since ref can move independently of the upstream tip. Bind the
  // reviewed commit selection and resulting tree, excluding synthetic commit dates.
  const inputs = [config.digest, forkTip, session.heads.map(({ head, since }) => [head, since]), strict,
    applied.map(({ upstream, sha }) => [upstream, sha]), tipTree]
  const fingerprint = createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
  return { forkTree, tip, tipTree, applied, plan: {
    format: 'arnstack-upstream-v1', fingerprint, strict,
    fork: { path: config.fork.path, ref: config.fork.ref, head: forkTip },
    upstreams: reports, summary, areas, commits: rows, briefs, ...(omitted && { briefsOmitted: omitted }),
    resolve: 'Resolve each conflict on the applied branch and commit it with the line "(cherry picked from commit <sha>)" so the next plan marks it present.',
  } }
}

function unique(entries) {
  const seen = new Set()
  for (const { path } of entries) {
    if (seen.has(path)) throw Error('Path map collision at ' + text(path))
    seen.add(path)
  }
  return entries
}

function withSession(configFile, work) {
  const config = load(configFile)
  const session = open(config)
  try {
    return work(config, session)
  } finally {
    fs.rmSync(session.dir, { recursive: true, force: true })
  }
}

export function upstreamPlan(configFile, { strict = false } = {}) {
  return withSession(configFile, (config, session) => analyze(config, session, { strict }).plan)
}

// Writes only a pack of the new objects and one new branch ref. The fork's HEAD, index and files stay untouched.
export function upstreamApply(configFile, branch, { strict = false, expect } = {}) {
  if (typeof branch !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(branch) || /\.\.|\/\/|\.lock(?:\/|$)|\/$|\.$|@\{/.test(branch))
    throw Error('Invalid branch name')
  if (expect !== undefined && !/^[0-9a-f]{64}$/.test(expect)) throw Error('Invalid plan fingerprint')
  return withSession(configFile, (config, session) => {
    const { fork, git, dir, zero } = session
    fork(['check-ref-format', 'refs/heads/' + branch])
    if (fork(['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch], { ok: [0, 1] }).trim()) throw Error('Branch already exists: ' + branch)
    const { tip, plan, applied } = analyze(config, session, { strict, record: true })
    if (expect !== undefined && plan.fingerprint !== expect) throw Error('Upstream plan drift: rerun plan and review it')
    if (!applied.length) throw Error('No clean upstream commits to apply')
    const pack = join(dir, 'transfer.pack')
    const output = fs.openSync(pack, 'w')
    try {
      git(['pack-objects', '--revs', '--stdout', '--quiet'], { input: tip + '\n^' + plan.fork.head + '\n', stdio: ['pipe', output, 'pipe'] })
    } finally { fs.closeSync(output) }
    const input = fs.openSync(pack, 'r')
    try {
      fork(['index-pack', '--stdin'], { stdio: [input, 'pipe', 'pipe'] })
    } finally { fs.closeSync(input) }
    fork(['rev-list', '--objects', '--quiet', tip, '--not', plan.fork.head])
    fork(['update-ref', '-m', 'arnstack upstream apply', 'refs/heads/' + branch, tip, zero])
    return { branch, base: plan.fork.head, head: tip, fingerprint: plan.fingerprint, applied, summary: plan.summary }
  })
}
