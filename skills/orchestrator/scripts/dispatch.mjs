// Adapted from Orca's dispatch lifecycle and decision gate tests. See NOTICE.md.
import { randomUUID } from 'node:crypto'
import { revision } from './project.mjs'
import { REASONING, TIERS } from './routing.mjs'

const DISPATCH_CIRCUIT_BREAK_FAILURES = 3
export const active = item => ['launching', 'unknown', 'running', 'reported'].includes(item.status)
export const pending = item => (item.decisions ?? []).filter(d => !d.answer)
export const hasDownstreamAttempts = run => run.items.some(i => i.id !== 'plan-review' && i.attempt > 0)
// Older runs could mark a reopened plan for replacement after an unattached launch.
const needsRevision = (run, item) => item.needsRevision && !hasDownstreamAttempts(run)
// Local phases depend directly on the preceding review and test.
const opened = (run, item) => !item.phase || run.delivery === 'local' ||
  run.phases.slice(0, run.phases.findIndex(p => p.id === item.phase)).every(p => p.status === 'shipped')
export const ready = (run, item) => item.status === 'queued' && !needsRevision(run, item) && !pending(item).length && opened(run, item) &&
  item.after.every(id => run.items.some(other => other.id === id && other.status === 'accepted')) &&
  (!item.lead || run.items.some(lead => lead.id === item.lead && (lead.status === 'accepted' ||
    (lead.status === 'running' && lead.delegation && !pending(lead).length))))
export const exhausted = run => run.budget && run.used >= run.budget
const fail = message => { throw Error(message) }

export function line(text, limit = 360) {
  if (typeof text !== 'string' || !text.trim() || text.length > limit || /[\x00-\x1f]/.test(text)) {
    fail('Expected one non-empty line of at most ' + limit + ' characters.')
  }
  return text.trim()
}

export function integer(value, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 1 || n > max) fail('Expected a positive integer up to ' + max + '.')
  return n
}

export function decision(item, action, key, text) {
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(key ?? '')) fail('Use a lowercase decision ID.')
  const decisions = item.decisions ??= []
  const existing = decisions.find(d => d.key === key)
  const note = line(text)
  if (action === 'answer') {
    if (!existing) fail('Unknown decision.')
    if (existing.answer && existing.answer !== note) fail('Conflicting answer.')
    existing.answer = note
  } else if (existing) {
    if (existing.question !== note) fail('Conflicting question.')
  } else {
    if (!['queued', 'blocked', 'running'].includes(item.status)) fail('Cannot gate this item.')
    decisions.push({ key, question: note })
  }
}

// The parent writes one append-only history per item. Current state stays small for briefs.
export function record(item, event, details = {}) {
  const history = item.history ??= []
  history.push({ attempt: item.attempt, event, at: new Date().toISOString(), ...details })
}

// Resource evidence belongs to an attempt even after the item has moved on.
export function resources(item) {
  const attempts = new Map()
  for (const entry of item.history ?? []) {
    const { attempt, event } = entry
    if (event === 'launching') attempts.set(attempt, { id: item.id, attempt, request: entry.request, workspace: entry.workspace })
    const resource = attempts.get(attempt)
    if (!resource) continue
    if (event === 'running') resource.handle = entry.handle
    if (event === 'resource') resource.liveness = entry.liveness
    if (event === 'cleanup') resource.cleaned = true
    if (event === 'abandon') resource.liveness ??= 'unknown'
    if (event === 'cancel' || (event === 'failed' && entry.failure === 'exit')) resource.liveness = 'stopped'
  }
  return [...attempts.values()].filter(r => r.liveness || r.cleaned)
}

export function observe(item, [event, , value, state, proof]) {
  const attempt = integer(value)
  if (!item.history?.some(e => e.attempt === attempt && e.event === 'launching')) fail('Unknown resource attempt.')
  if (event === 'resource') {
    if (!['live', 'unknown', 'stopped'].includes(state)) fail('Use live, unknown or stopped.')
    record(item, event, { attempt, liveness: state, note: line(proof) })
  } else {
    if (proof !== undefined) fail('Supply one cleanup proof.')
    record(item, event, { attempt, note: line(state) })
  }
}

function bind(run, item, value) {
  const handle = line(value, 128)
  if (item.handle && item.handle !== handle) fail('Reconcile the original handle first.')
  if (run.items.some(i => i !== item && active(i) && i.handle === handle)) fail('This session is already assigned.')
  if (run.items.some(i => resources(i).some(r => r.handle === handle && ['live', 'unknown'].includes(r.liveness) &&
      (i !== item || r.attempt !== item.attempt)))) fail('Confirm the earlier resource stopped before reusing this handle.')
  if (!item.handle) {
    if (['review', 'test'].includes(item.mode)) {
      if (run.authors.includes(handle) || run.checkers.includes(handle)) fail('Use an independent session for this check.')
      run.checkers.push(handle)
    } else if (!run.authors.includes(handle)) {
      if (run.checkers.includes(handle)) fail('Keep check sessions independent.')
      run.authors.push(handle)
    }
  }
  item.handle = handle
  item.status = 'running'
  item.launchFailures = 0
  record(item, 'running', { handle })
}

export function begin(run, item, root, options, handle, snapshot) {
  if (!ready(run, item) || exhausted(run) || run.items.filter(active).length >= run.parallel)
    fail('Item is waiting, already assigned, or over budget.')
  const placement = {}
  for (const k of ['provider', 'model', 'workspace', 'tier', 'reasoning']) {
    if (options[k] !== undefined) placement[k] = line(options[k], 160)
  }
  if (placement.tier && !TIERS.includes(placement.tier)) fail(`Choose --tier from ${TIERS.join(', ')}.`)
  if (placement.reasoning && !REASONING.includes(placement.reasoning)) fail(`Choose --reasoning from ${REASONING.join(', ')}.`)
  const previous = item.attempt
  delete item.handle
  delete item.report
  delete item.delegation
  if (placement.tier) item.tierPlacement = placement.tier
  else delete item.tierPlacement
  if (placement.reasoning) item.reasoningPlacement = placement.reasoning
  else delete item.reasoningPlacement
  item.attempt++
  item.request = randomUUID()
  item.status = 'launching'
  if (item.check || ['review', 'test'].includes(item.id)) item.snapshot = snapshot(root)
  const owner = run.items.find(i => i.id === item.lead)
  record(item, 'launching', {
    owner: owner && { id: owner.id, attempt: owner.attempt },
    request: item.request, previous: previous || null, base: revision(root), ...placement,
  })
  if (handle !== undefined) bind(run, item, handle)
}

export function recover(run, item, action, note, tokens, cachedTokens) {
  if (action === 'attach' && ['launching', 'unknown'].includes(item.status)) {
    bind(run, item, note)
    return
  }
  if (action === 'lost' && ['launching', 'running'].includes(item.status)) {
    item.status = 'unknown'
  } else if (action === 'failed' && ['launching', 'unknown', 'running'].includes(item.status)) {
    // Only confirmed launch failures count toward the launch breaker.
    if (!item.handle) item.launchFailures = (item.launchFailures ?? 0) + 1
    item.status = item.launchFailures >= DISPATCH_CIRCUIT_BREAK_FAILURES ? 'halted' : 'failed'
    delete item.snapshot
  } else if (['cancel', 'abandon'].includes(action) && active(item)) {
    item.status = action === 'cancel' ? 'cancelled' : 'abandoned'
    delete item.snapshot
  } else if (action === 'retry' && item.status === 'failed') {
    item.status = 'queued'
  } else if (action === 'reset' && ['halted', 'cancelled', 'abandoned'].includes(item.status)) {
    item.launchFailures = 0
    item.status = 'queued'
  } else fail('Invalid recovery transition. Inspect flow history before retrying.')
  const failure = action === 'failed' ? (item.handle ? 'exit' : 'launch') : undefined
  record(item, action, {
    note, failure,
    ...(tokens && { tokens: Number(tokens) }),
    ...(cachedTokens && { cachedTokens: Number(cachedTokens) }),
  })
}

function unknownAttempts(run) {
  const missing = []
  for (const item of run.items) {
    const history = item.history ?? []
    const byAttempt = new Map()
    for (const entry of history) {
      if (!entry.attempt) continue
      const cur = byAttempt.get(entry.attempt) ?? { settled: false, hasHandle: false, hasTokens: false }
      if (['accept', 'reject', 'block'].includes(entry.event) || (entry.event === 'failed' && entry.failure === 'exit')) {
        cur.settled = true
      }
      if (entry.event === 'running' || entry.handle) cur.hasHandle = true
      if (entry.tokens || entry.cachedTokens) cur.hasTokens = true
      byAttempt.set(entry.attempt, cur)
    }
    for (const [attempt, info] of byAttempt) {
      if (info.settled && info.hasHandle && !info.hasTokens) missing.push(`${item.id}#${attempt}`)
    }
  }
  return missing
}

export function compact(run) {
  const outstanding = run.items.flatMap(resources).filter(r => !r.cleaned || (r.liveness && r.liveness !== 'stopped'))
  const busy = run.items.filter(active)
  const free = exhausted(run) ? 0 : Math.max(0, run.parallel - busy.length)
  const reconcile = busy.filter(i => ['unknown', 'launching'].includes(i.status)).map(i => i.id)
  const stale = busy.filter(i => i.stale).map(i => ({ id: i.id, attempt: i.attempt, changed: i.stale }))
  const questions = run.items.flatMap(i => pending(i).map(d => i.id + '/' + d.key))
  const blocked = run.items.filter(i => ['blocked', 'rejected', 'failed', 'halted', 'cancelled', 'abandoned'].includes(i.status))
  const recommendations = { failed: 'check cause before retry', halted: 'request restart authorization',
    abandoned: 'reconcile resources before authorized reset', cancelled: 'leave stopped', rejected: 'report unmet condition', blocked: 'resolve blocker before reopening' }
  const accepted = items => items.every(i => i.status === 'accepted')
  const complete = p => run.delivery === 'local' ? accepted(run.items.filter(i => i.phase === p.id)) : p.status === 'shipped'
  const current = run.phases?.find(p => !complete(p))
  const missing = run.track === 'github' && [...(run.epic ? [] : ['epic']),
    ...(run.phases ?? []).filter(p => !p.issue).map(p => p.id)]
  const trackedUsage = !!(run.budget || run.used > 0 || (run.cachedUsed ?? 0) > 0)
  const unknownUsage = trackedUsage ? unknownAttempts(run) : []
  return {
    goal: run.goal, phase: run.deliveryEvidence ? 'delivered' : !run.items.length ? 'plan' :
      run.items.some(i => needsRevision(run, i)) ? 'revise' :
      accepted(run.items) && !run.audit ? 'audit' :
      current && accepted(run.items.filter(i => i.phase === current.id)) ? 'ship' :
      accepted(run.items) && !current ? 'delivery' : 'work',
    ...(run.phases && { current: current?.id, completed: run.phases.filter(complete).length, shipped: run.phases.filter(p => p.status === 'shipped').length, phases: run.phases.length }),
    ...(run.phases && run.track === 'ask' && { track: 'ask' }),
    ...(missing?.length && { track: missing }),
    accepted: run.items.filter(i => i.status === 'accepted').length, total: run.items.length,
    next: run.items.filter(i => ready(run, i)).slice(0, free).map(i => i.id),
    active: busy.map(({ id, handle, attempt, status, request }) => ({ id, handle, attempt, status, request })),
    ...(outstanding.length && { resources: outstanding }),
    ...(reconcile.length && { reconcile }),
    ...(stale.length && { stale }),
    blocked: blocked.map(i => i.id),
    ...(blocked.length && { reasons: blocked.map(i => [i.id, i.status, recommendations[i.status]]) }),
    ...(questions.length && { questions }),
    ...(run.budget && { reportedTokens: run.used, budget: run.budget, paused: !!exhausted(run) }),
    ...(run.cachedUsed && { cachedTokens: run.cachedUsed }),
    ...(run.usageByTier && Object.keys(run.usageByTier).length && { usageByTier: run.usageByTier }),
    ...(unknownUsage.length && { unknownUsage }),
  }
}
