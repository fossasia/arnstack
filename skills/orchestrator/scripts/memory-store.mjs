// Storage, privacy and text helpers for Arnstack memory.
// Everything here uses Node built-ins only so hooks start fast and keep working
// from the private runtime copy in ~/.arnstack/runtime.
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, sep } from 'node:path'
import { projectPath, projectRoot } from './project.mjs'

export const base = () => join(homedir(), '.arnstack')
export const globalDir = () => join(base(), 'global')
export const hash = data => createHash('sha256').update(data).digest('hex')
export const shortId = () => randomUUID().replace(/-/g, '').slice(0, 10)
export const now = () => new Date().toISOString()

export const defaultConfig = Object.freeze({
  enabled: true,
  capturePrompts: true,
  captureOutcomes: true,
  injectOnStart: true,
  injectOnPrompt: true,
  startBudget: 6000,
  promptBudget: 1500,
  maxPromptChars: 280,
  promptsPerSession: 12,
  sessionsPerProject: 40,
  notesPerProject: 300,
  globalNotes: 500,
  workspaceProjects: 12,
  excludePaths: [],
})

const numericKeys = ['startBudget', 'promptBudget', 'maxPromptChars', 'promptsPerSession', 'sessionsPerProject',
  'notesPerProject', 'globalNotes', 'workspaceProjects']
const limits = {
  startBudget: [500, 9500], promptBudget: [200, 4000], maxPromptChars: [40, 1000], promptsPerSession: [1, 50],
  sessionsPerProject: [5, 500], notesPerProject: [20, 5000], globalNotes: [20, 5000], workspaceProjects: [0, 50],
}

// ---------------------------------------------------------------------------
// Private directories and locked JSON files

function ensurePrivateDir(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o077))) {
    throw Error(`Expected a private directory at ${path} (mode 700).`)
  }
}

export function ensureDir(dir) {
  const root = base()
  if (dir !== root && !dir.startsWith(root + sep)) throw Error('Memory must stay inside the private store.')
  ensurePrivateDir(root)
  let current = root
  for (const part of dir.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, part)
    ensurePrivateDir(current)
  }
}

export function readJson(path, fallback) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return fallback
  if (!stat.isFile()) throw Error('Expected a regular arnstack memory file.')
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Keep a corrupt file for inspection rather than silently losing it, then start fresh.
    try { renameSync(path, path + '.corrupt-' + Date.now()) } catch {}
    return fallback
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4))
function pause(ms) { Atomics.wait(sleeper, 0, 0, ms) }

function acquire(lock) {
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock, { mode: 0o700 })
      return
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        // A crashed writer leaves its lock behind. Locks are held for milliseconds.
        if (Date.now() - statSync(lock).mtimeMs > 10000) {
          rmSync(lock, { recursive: true, force: true })
          continue
        }
      } catch {}
      if (attempt > 400) throw Error('Arnstack memory is busy. Try again.')
      pause(5 + Math.min(attempt, 20))
    }
  }
}

export function updateJson(dir, name, transform, fallback = {}) {
  ensureDir(dir)
  const path = join(dir, name)
  const lock = path + '.lock'
  acquire(lock)
  const temp = path + '.' + randomUUID()
  try {
    const current = readJson(path, fallback)
    const next = transform(structuredClone(current))
    if (next === undefined) return current
    writeFileSync(temp, JSON.stringify(next, null, 1) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
    return next
  } finally {
    rmSync(temp, { force: true })
    rmSync(lock, { recursive: true, force: true })
  }
}

export function writePrivateText(path, content) {
  ensureDir(dirname(path))
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, content, { flag: 'wx', mode: 0o600 })
  renameSync(temp, path)
}

export function logError(error) {
  try {
    ensureDir(globalDir())
    const path = join(globalDir(), 'hook-errors.log')
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat && stat.size > 64 * 1024) rmSync(path, { force: true })
    appendFileSync(path, `${now()} ${redact(String(error?.stack ?? error)).slice(0, 2000)}\n`, { mode: 0o600 })
  } catch {}
}

// ---------------------------------------------------------------------------
// Configuration

export function readConfig() {
  const stored = readJson(join(globalDir(), 'config.json'), {})
  const config = { ...defaultConfig, ...stored }
  if (/^(0|off|false|no)$/i.test(process.env.ARNSTACK_MEMORY ?? '')) config.enabled = false
  return config
}

export function setConfig(key, value) {
  if (!(key in defaultConfig)) throw Error(`Unknown memory setting. Choose from ${Object.keys(defaultConfig).join(', ')}.`)
  let parsed
  if (value === undefined) throw Error('Provide a value.')
  if (key === 'excludePaths') {
    parsed = value === '' ? [] : String(value).split(',').map(s => s.trim()).filter(Boolean)
  } else if (numericKeys.includes(key)) {
    parsed = Number(value)
    const [min, max] = limits[key]
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw Error(`Choose ${key} from ${min} to ${max}.`)
  } else {
    if (!/^(true|false|on|off)$/i.test(value)) throw Error(`Use true or false for ${key}.`)
    parsed = /^(true|on)$/i.test(value)
  }
  return updateJson(globalDir(), 'config.json', current => ({ ...current, [key]: parsed }))
}

// ---------------------------------------------------------------------------
// Privacy: strip private blocks, our own injected context and secrets.

const secretRules = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED:private-key]'],
  [/\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,})\b/g, '[REDACTED:token]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED:jwt]'],
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, '$1 [REDACTED]'],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi, '$1[REDACTED]@'],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|api[_-]?secret|secret[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|auth[_-]?token|client[_-]?secret)(["']?\s*[:=]\s*)(["']?)[^\s"',;]{6,}\3/gi, '$1$2[REDACTED]'],
]
const placeholder = /\b(?:example|placeholder|redacted|changeme|dummy|sample|x{4,})\b|\byour[_-]?(?:api[_-]?)?(?:key|token|secret|password)/i

export function stripPrivate(text) {
  return String(text ?? '')
    .replace(/<private>[\s\S]*?<\/private>/gi, '[private]')
    .replace(/<private>[\s\S]*$/i, '[private]')
    .replace(/<arnstack-memory>[\s\S]*?<\/arnstack-memory>/gi, '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
}

export function redact(text) {
  let out = stripPrivate(text)
  for (const [pattern, replacement] of secretRules) {
    out = out.replace(pattern, (match, ...groups) => {
      if (placeholder.test(match)) return match
      return replacement.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? '')
    })
  }
  return out
}

export function hasSecret(text) {
  return redact(text) !== stripPrivate(text)
}

export function oneLine(text, limit = 280) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? flat.slice(0, limit - 1).trimEnd() + '…' : flat
}

export function cleanCapture(text, limit) {
  return oneLine(redact(text), limit)
}

// ---------------------------------------------------------------------------
// Search helpers: tokenizer and BM25

const stop = new Set(('a an and are as at be but by for from has have i if in into is it its me my of on or our so that the ' +
  'their them then there these they this to was we were what when where which who will with you your can do does did not no ' +
  'yes just please make use using want need like also get set how why should would could about let lets now ok okay hi hey here again thing things some any').split(' '))

function stem(word) {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 5 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 4 && word.endsWith('es') && !word.endsWith('ses')) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

export function tokens(text) {
  const words = String(text ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  return words.filter(w => w.length > 1 && !stop.has(w)).map(stem)
}

export function similarity(a, b) {
  const left = new Set(tokens(a))
  const right = new Set(tokens(b))
  if (!left.size || !right.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0
  let shared = 0
  for (const t of left) if (right.has(t)) shared++
  return shared / (left.size + right.size - shared)
}

// Okapi BM25 over small in-memory corpora. Returns documents with a score > 0, best first.
export function rank(documents, query, { k1 = 1.2, b = 0.75 } = {}) {
  const terms = [...new Set(tokens(query))]
  if (!terms.length || !documents.length) return []
  const docs = documents.map(doc => {
    const list = tokens(doc.text)
    const tf = new Map()
    for (const t of list) tf.set(t, (tf.get(t) ?? 0) + 1)
    return { doc, tf, length: list.length }
  })
  const avg = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1
  const df = new Map(terms.map(t => [t, docs.filter(d => d.tf.has(t)).length]))
  const scored = []
  for (const d of docs) {
    let score = 0
    let matched = 0
    for (const t of terms) {
      const f = d.tf.get(t)
      if (!f) continue
      matched++
      const n = df.get(t)
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.length / avg))
    }
    if (score > 0) scored.push({ ...d.doc, score: score * (d.doc.boost ?? 1), matched, coverage: matched / terms.length })
  }
  return scored.sort((x, y) => y.score - x.score)
}

// ---------------------------------------------------------------------------
// Project identity and profile

function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim()
  } catch {
    return ''
  }
}

export function resolveProject(cwd = process.cwd()) {
  let start
  try { start = realpathSync(cwd) } catch { return null }
  let root
  try {
    root = projectRoot(start)
  } catch {
    const top = git(start, ['rev-parse', '--show-toplevel'])
    try { root = top ? realpathSync(top) : undefined } catch {}
  }
  if (!root) return null
  const home = (() => { try { return realpathSync(homedir()) } catch { return homedir() } })()
  if (root === home || root === parse(root).root || root === base() || root.startsWith(base() + sep)) return null
  const dir = projectPath(root)
  return { root, dir, id: basename(dir) }
}

export function excluded(root, config) {
  return (config.excludePaths ?? []).some(prefix => {
    const p = prefix.replace(/^~(?=$|[\\/])/, homedir()).replace(/[\\/]+$/, '')
    return p && (root === p || root.startsWith(p + sep))
  })
}

export function projectSettings(project) {
  return readJson(join(project.dir, 'project.json'), null)
}

export function sanitizeRemote(url) {
  if (!url) return ''
  let out = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\/[^@/]*@/i, m => m.replace(/\/\/[^@/]*@/, '//'))
  out = out.replace(/^git@([^:]+):/, '$1/').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\.git$/, '')
  return redact(out).slice(0, 200)
}

const manifests = ['package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'Gemfile', 'composer.json', 'pubspec.yaml', 'Package.swift', 'tsconfig.json', 'Dockerfile',
  'deno.json', 'bun.lockb', 'pnpm-lock.yaml', 'README.md', 'readme.md']
const nodeStack = {
  react: 'react', next: 'next.js', vue: 'vue', svelte: 'svelte', '@angular/core': 'angular', express: 'express', fastify: 'fastify',
  hono: 'hono', '@nestjs/core': 'nestjs', electron: 'electron', 'react-native': 'react-native', vite: 'vite', tailwindcss: 'tailwind',
  prisma: 'prisma', 'drizzle-orm': 'drizzle', typescript: 'typescript', vitest: 'vitest', jest: 'jest', three: 'three.js',
  '@supabase/supabase-js': 'supabase', firebase: 'firebase', mongoose: 'mongodb', astro: 'astro', remix: 'remix', expo: 'expo',
}

function readSmall(path, limit = 256 * 1024) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.size > limit) return null
  try { return readFileSync(path, 'utf8') } catch { return null }
}

export function manifestStamp(root) {
  return hash(manifests.map(name => {
    const stat = lstatSync(join(root, name), { throwIfNoEntry: false })
    return stat ? `${name}:${stat.size}:${Math.floor(stat.mtimeMs)}` : ''
  }).join('|') + '|' + git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).slice(0, 16)
}

export function buildProfile(root) {
  const stack = new Set()
  let name = basename(root)
  let description = ''
  const scripts = []
  const pkgText = readSmall(join(root, 'package.json'))
  if (pkgText) {
    stack.add('node')
    try {
      const pkg = JSON.parse(pkgText)
      if (typeof pkg.name === 'string' && pkg.name) name = pkg.name
      if (typeof pkg.description === 'string') description = pkg.description
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      for (const [dep, label] of Object.entries(nodeStack)) if (deps[dep]) stack.add(label)
      for (const key of ['dev', 'build', 'test', 'lint', 'typecheck', 'start']) if (typeof pkg.scripts?.[key] === 'string') scripts.push(key)
    } catch {}
  }
  const tomlName = text => text?.match(/^\s*name\s*=\s*["']([^"'\n]{1,80})["']/m)?.[1]
  const py = readSmall(join(root, 'pyproject.toml')) ?? readSmall(join(root, 'requirements.txt'))
  if (!pkgText) name = tomlName(readSmall(join(root, 'pyproject.toml'))) ?? tomlName(readSmall(join(root, 'Cargo.toml')))
    ?? readSmall(join(root, 'go.mod'))?.match(/^module\s+(\S+)/m)?.[1]?.split('/').pop() ?? name
  if (py) {
    stack.add('python')
    for (const lib of ['django', 'fastapi', 'flask', 'pytorch', 'torch', 'tensorflow', 'qiskit', 'pandas', 'langchain', 'streamlit']) {
      if (new RegExp(`\\b${lib}\\b`, 'i').test(py)) stack.add(lib === 'pytorch' ? 'torch' : lib)
    }
  }
  const simple = { 'Cargo.toml': 'rust', 'go.mod': 'go', 'pom.xml': 'java', 'build.gradle': 'jvm', 'build.gradle.kts': 'kotlin',
    Gemfile: 'ruby', 'composer.json': 'php', 'pubspec.yaml': 'flutter', 'Package.swift': 'swift', 'tsconfig.json': 'typescript',
    Dockerfile: 'docker', 'deno.json': 'deno', 'bun.lockb': 'bun' }
  for (const [file, label] of Object.entries(simple)) if (existsSync(join(root, file))) stack.add(label)
  if (!description) {
    const readme = readSmall(join(root, 'README.md')) ?? readSmall(join(root, 'readme.md'))
    if (readme) {
      const line = readme.split(/\r?\n/).map(l => l.trim())
        .find(l => l && !/^(#|!\[|\[!\[|<|```|\||-{3,}|={3,})/.test(l))
      if (line) description = line.replace(/[*_`]/g, '')
    }
  }
  return {
    name: oneLine(redact(name), 80),
    root,
    remote: sanitizeRemote(git(root, ['config', '--get', 'remote.origin.url'])),
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    stack: [...stack].slice(0, 12),
    scripts,
    description: cleanCapture(description, 220),
    stamp: manifestStamp(root),
    updatedAt: now(),
  }
}

export function relativePath(root, file) {
  if (typeof file !== 'string' || !file || file.length > 400 || /[\x00-\x1f]/.test(file)) return null
  let path = file.replace(/\\/g, '/')
  const normalizedRoot = root.replace(/\\/g, '/')
  if (path.startsWith(normalizedRoot + '/')) path = path.slice(normalizedRoot.length + 1)
  else if (/^([a-z]:)?\//i.test(path)) return null
  path = path.replace(/^\.\//, '')
  if (!path || path.split('/').includes('..')) return null
  return path
}
