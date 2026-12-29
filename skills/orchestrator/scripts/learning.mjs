import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

const secretPatterns = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\b(sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
  /\b(password|passwd|secret|api_?key|access_?token|private_?key|auth_?token)\s*[:=]\s*['"]?[A-Za-z0-9/+_.=-]{8,}/i,
]
const placeholderWords = /\b(example|placeholder|redacted|changeme|dummy|sample)\b/i

export function containsSecret(text) {
  if (typeof text !== 'string') return false
  for (const pattern of secretPatterns) {
    const match = text.match(pattern)
    if (match && !placeholderWords.test(match[0])) return true
  }
  return false
}

function cleanLine(text, limit = 240) {
  if (typeof text !== 'string' || !text.trim() || text.length > limit || /[\x00-\x1f]/.test(text)) {
    throw Error(`Expected a single non-empty line up to ${limit} characters.`)
  }
  if (containsSecret(text)) throw Error('Secrets and credentials cannot be stored in Arnstack memory.')
  return text.trim()
}

function digest(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex')
}

export function learnFact(root, dir, state, args, store) {
  if (state.learning === 'off') throw Error('Learning is off for this project.')
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      evidence: { type: 'string' }, kind: { type: 'string', default: 'command' }, approve: { type: 'string' },
    },
  })
  const [key, value, ...extra] = positionals
  if (!key || !value || extra.length || !values.evidence) {
    throw Error('Use memory learn <key> "<value>" --evidence "<proof>" [--kind command|convention].')
  }
  if (!/^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(key)) throw Error('Use a short identifier for the fact key.')
  if (!['command', 'convention'].includes(values.kind)) throw Error('Choose --kind from command or convention.')

  const entry = {
    kind: values.kind,
    value: cleanLine(value),
    evidence: cleanLine(values.evidence),
    revision: store.revision(root),
    observedAt: new Date().toISOString(),
  }
  const fingerprint = digest([root, key, entry.kind, entry.value, entry.evidence])
  if (state.learning === 'review' && !values.approve) {
    return { preview: true, key, entry, fingerprint }
  }
  if (values.approve && values.approve !== fingerprint) {
    throw Error('Review the current learned fact before approving.')
  }
  return store.update(dir, 'project.json', current => {
    const learned = { ...current?.learned, [key]: entry }
    return { ...current, learned }
  })
}

export function recordLesson(root, dir, state, args, store) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      scope: { type: 'string', default: 'project' }, kind: { type: 'string' }, approve: { type: 'string' },
    },
  })
  const [cause, rule, ...extra] = positionals
  if (!cause || !rule || extra.length) {
    throw Error('Use memory lesson "<cause>" "<rule>" [--scope project|global|team].')
  }
  if (!['project', 'global', 'team'].includes(values.scope)) throw Error('Choose --scope from project, global or team.')
  const defaultKind = values.scope === 'global' ? 'preference' : values.scope === 'team' ? 'guideline' : 'lesson'
  const kind = values.kind ?? defaultKind
  if (!['lesson', 'preference', 'guideline'].includes(kind)) throw Error('Choose --kind from lesson, preference or guideline.')

  const cleanCause = cleanLine(cause)
  const cleanRule = cleanLine(rule, 360)

  if (values.scope === 'project') {
    if (state.learning === 'off') throw Error('Learning is off for this project.')
    const entry = {
      id: randomUUID().slice(0, 8),
      kind,
      cause: cleanCause,
      rule: cleanRule,
      revision: store.revision(root),
      observedAt: new Date().toISOString(),
    }
    const fingerprint = digest([root, entry.kind, entry.cause, entry.rule])
    if (state.learning === 'review' && !values.approve) {
      return { preview: true, lesson: entry, fingerprint }
    }
    if (values.approve && values.approve !== fingerprint) {
      throw Error('Review the current lesson before approving.')
    }
    return store.update(dir, 'project.json', current => {
      const existing = (current?.lessons ?? []).filter(l => l.rule !== cleanRule)
      return { ...current, lessons: [...existing, entry].slice(-50) }
    })
  }

  const id = randomUUID().slice(0, 8)
  const candidate = {
    id,
    scope: values.scope,
    kind,
    cause: cleanCause,
    rule: cleanRule,
    ...(values.scope === 'team' && { projectRoot: root }),
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
  store.update(store.base, 'candidates.json', current => ({
    items: [...(current?.items ?? []), candidate],
  }))
  return {
    queued: true,
    candidate,
    target: values.scope === 'global' ? join(store.base, 'preferences.json') : join(root, 'AGENTS.md'),
  }
}

function resolveTeamTarget(root, fileArg = 'AGENTS.md') {
  if (!fileArg || fileArg.startsWith('/') || fileArg.includes('..') || !fileArg.endsWith('.md')) {
    throw Error('Choose a relative Markdown file inside the project for team instructions.')
  }
  const target = resolve(root, fileArg)
  const canonicalRoot = realpathSync(root)
  if (!target.startsWith(canonicalRoot + sep)) throw Error('Team instructions must stay inside the project root.')
  const stat = lstatSync(target, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) throw Error('Refusing to write through a symbolic link.')
  if (stat && !stat.isFile()) throw Error('Expected a regular Markdown file.')
  const parent = dirname(target)
  if (existsSync(parent) && !realpathSync(parent).startsWith(canonicalRoot)) {
    throw Error('Team instructions directory must stay inside the project root.')
  }
  return target
}

function atomicWriteRepoFile(target, content) {
  const dir = dirname(target)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const temp = target + '.arnstack-' + randomUUID()
  writeFileSync(temp, content, { flag: 'wx' })
  try {
    renameSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

function appendTeamRule(previous, rule) {
  const heading = '## Arnstack team notes'
  const bullet = `- ${rule}`
  if (!previous) return `${heading}\n\n${bullet}\n`
  if (previous.includes(bullet)) return previous
  if (previous.includes(heading)) {
    // A function keeps "$" sequences in the rule from being read as replacement patterns.
    return previous.replace(heading, () => `${heading}\n\n${bullet}`).replace(/\n{3,}/g, '\n\n')
  }
  const sepNl = previous.endsWith('\n') ? '\n' : '\n\n'
  return `${previous}${sepNl}${heading}\n\n${bullet}\n`
}

export function managePromotion(root, action, args, store) {
  if (action === 'candidates') {
    if (args.length) throw Error('Unexpected arguments for memory candidates.')
    const items = store.read(join(store.base, 'candidates.json'))?.items ?? []
    return {
      pending: items.filter(i => i.status === 'pending'),
      resolved: items.filter(i => i.status !== 'pending'),
    }
  }

  if (action === 'reject') {
    const [id, ...extra] = args
    if (!id || extra.length) throw Error('Use memory reject <id>.')
    let rejected
    store.update(store.base, 'candidates.json', current => {
      const items = (current?.items ?? []).map(item => {
        if (item.id !== id) return item
        if (item.status !== 'pending') throw Error('Candidate is not pending.')
        rejected = { ...item, status: 'rejected', rejectedAt: new Date().toISOString() }
        return rejected
      })
      if (!rejected) throw Error('Unknown candidate ID.')
      return { items }
    })
    return rejected
  }

  if (action === 'undo') {
    const [id, ...extra] = args
    if (!id || extra.length) throw Error('Use memory undo <id>.')
    let undone
    store.update(store.base, 'promotions.json', current => {
      const items = (current?.items ?? []).map(entry => {
        if (entry.id !== id) return entry
        if (entry.status !== 'applied') throw Error('Promotion was already reverted.')
        if (entry.scope === 'global') {
          store.update(store.base, 'preferences.json', () => entry.previousPrefs)
        } else {
          if (entry.previousExisted) atomicWriteRepoFile(entry.targetPath, entry.previousContent)
          else rmSync(entry.targetPath, { force: true })
        }
        undone = { ...entry, status: 'reverted', revertedAt: new Date().toISOString() }
        return undone
      })
      if (!undone) throw Error('Unknown promotion ID.')
      return { items }
    })
    store.update(store.base, 'candidates.json', current => ({
      items: (current?.items ?? []).map(item => item.id === id ? { ...item, status: 'pending' } : item),
    }))
    return { undone: true, id, scope: undone.scope, targetPath: undone.targetPath }
  }

  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      yes: { type: 'boolean', short: 'y' }, 'dry-run': { type: 'boolean' }, file: { type: 'string' },
    },
  })
  const [id, ...extra] = positionals
  if (!id || extra.length) throw Error('Use memory promote <id> [--dry-run | --yes] [--file path].')

  const candidates = store.read(join(store.base, 'candidates.json'))?.items ?? []
  const candidate = candidates.find(c => c.id === id)
  if (!candidate) throw Error('Unknown candidate ID.')
  if (candidate.status !== 'pending') throw Error('Candidate is not pending.')
  if (candidate.scope === 'team' && candidate.projectRoot !== root) {
    throw Error('Promote team instructions from the originating project root.')
  }

  const targetPath = candidate.scope === 'global'
    ? join(store.base, 'preferences.json')
    : resolveTeamTarget(root, values.file)

  const previousContent = candidate.scope === 'team' && existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : ''
  const nextContent = candidate.scope === 'team' ? appendTeamRule(previousContent, candidate.rule) : null

  if (values['dry-run'] || !values.yes) {
    return {
      preview: true,
      requiresApproval: true,
      id: candidate.id,
      scope: candidate.scope,
      targetPath,
      addition: candidate.rule,
      ...(nextContent !== null && { proposedContent: nextContent }),
    }
  }

  let promotionRecord
  if (candidate.scope === 'global') {
    const previousPrefs = store.read(targetPath) ?? { rules: [], models: {} }
    promotionRecord = {
      id: candidate.id, scope: 'global', targetPath, status: 'applied',
      appliedAt: new Date().toISOString(), previousPrefs,
    }
    store.update(store.base, 'preferences.json', current => {
      const basePrefs = current ?? { rules: [], models: {} }
      const rules = (basePrefs.rules ?? []).filter(r => r.rule !== candidate.rule)
      rules.push({ id: candidate.id, kind: candidate.kind, rule: candidate.rule, promotedAt: promotionRecord.appliedAt })
      return { ...basePrefs, rules }
    })
  } else {
    const previousExisted = existsSync(targetPath)
    promotionRecord = {
      id: candidate.id, scope: 'team', targetPath, status: 'applied',
      appliedAt: new Date().toISOString(), previousExisted, previousContent,
    }
    atomicWriteRepoFile(targetPath, nextContent)
  }

  store.update(store.base, 'promotions.json', current => ({
    items: [...(current?.items ?? []).filter(p => p.id !== candidate.id), promotionRecord],
  }))
  store.update(store.base, 'candidates.json', current => ({
    items: (current?.items ?? []).map(item =>
      item.id === candidate.id ? { ...item, status: 'promoted', promotedAt: promotionRecord.appliedAt } : item
    ),
  }))

  return { promoted: true, id: candidate.id, scope: candidate.scope, targetPath }
}

export function recallContext(root, state, store, maxChars = 6000) {
  const prefs = store.read(join(store.base, 'preferences.json')) ?? { rules: [], models: {} }
  const globalPreferences = (prefs.rules ?? [])
    .filter(r => r?.rule && !containsSecret(r.rule))
    .map(r => ({ id: r.id, kind: r.kind, rule: r.rule }))

  const head = store.revision(root)
  const verifiedFacts = []
  const lessons = []
  if (state?.learning !== 'off') {
    for (const [key, entry] of Object.entries(state?.learned ?? {})) {
      if (!entry || containsSecret(entry.value) || containsSecret(entry.evidence)) continue
      if (head && entry.revision && entry.revision !== head) continue
      verifiedFacts.push({ key, kind: entry.kind, value: entry.value, evidence: entry.evidence })
    }
    const seenRules = new Set(globalPreferences.map(g => g.rule))
    for (const entry of state?.lessons ?? []) {
      if (!entry?.rule || containsSecret(entry.rule) || seenRules.has(entry.rule)) continue
      seenRules.add(entry.rule)
      lessons.push({ id: entry.id, kind: entry.kind, cause: entry.cause, rule: entry.rule })
    }
  }

  const out = { globalPreferences: [], verifiedFacts: [], lessons: [], truncated: false }
  const tryPush = (bucket, item) => {
    bucket.push(item)
    if (JSON.stringify(out).length > maxChars) {
      bucket.pop()
      out.truncated = true
      return false
    }
    return true
  }

  for (const item of globalPreferences) if (!tryPush(out.globalPreferences, item)) break
  for (const item of verifiedFacts) if (!tryPush(out.verifiedFacts, item)) break
  for (const item of lessons) if (!tryPush(out.lessons, item)) break

  return out
}
