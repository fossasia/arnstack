import { lstatSync, readFileSync } from 'node:fs'
import { line } from './dispatch.mjs'

// Source IDs belong to the goal. Never infer the denominator from submitted work.
export function sourceRequirements(path) {
  const ids = readFileSync(path, 'utf8').match(/\b(?:R\d+|(?:REQ|FR|NFR|SC)-\d+)(?:\.\d+)*\b/g) ?? []
  return Object.fromEntries(ids.map(id => [id, null]))
}

export function flowInput(file) {
  if (file === undefined) {
    if (process.stdin.isTTY) throw Error('Pipe JSON on stdin or use --file <path>.')
    return readFileSync(0, 'utf8')
  }
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error('Use a regular JSON file up to 4 MiB.')
  return readFileSync(file, 'utf8')
}

function entries(file) {
  const data = JSON.parse(flowInput(file))
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
    throw Error('Expected a nonempty requirement map.')
  return Object.entries(data).map(([id, text]) => {
    if (id !== line(id, 160) || id === '__proto__') throw Error('Invalid requirement ID.')
    return [id, line(text)]
  })
}

// Replacing the plan would discard even unattached reservations and their receipts.
export function canRevise(run, review = run.items.find(i => i.id === 'plan-review')) {
  return review?.failures && review.status === 'queued' && !run.authors.length &&
    !run.items.some(i => i.id !== 'plan-review' && i.attempt > 0)
}

export function scope(run, file) {
  if (run.items.length && !canRevise(run))
    throw Error('Set scope before planning or while revising a rejected plan.')
  for (const [id, criterion] of entries(file)) {
    if (Object.hasOwn(run.requirements, id) && run.requirements[id] !== null && run.requirements[id] !== criterion)
      throw Error('Cannot replace an existing goal criterion: ' + id)
    run.requirements[id] = criterion
  }
}

export function coverage(run, items) {
  const ids = Object.keys(run.requirements)
  if (!ids.length) throw Error('Record the original criteria with flow scope before planning.')
  const mapped = new Set(items.filter(i => !i.gate).map(i => i.requirement))
  const missing = ids.filter(id => !mapped.has(id))
  if (missing.length) throw Error('Uncovered requirements: ' + missing.join(', '))
  for (const id of mapped) {
    if (!Object.hasOwn(run.requirements, id)) throw Error('Unknown requirement: ' + id)
  }
}

export function audit(run, file) {
  if (!run.items.length || run.items.some(i => i.status !== 'accepted') || run.deliveryEvidence)
    throw Error('Audit the complete, accepted plan before delivery.')
  coverage(run, run.items)
  const evidence = Object.fromEntries(entries(file))
  for (const id of Object.keys(run.requirements)) {
    if (!Object.hasOwn(evidence, id)) throw Error('Missing audit evidence for ' + id)
  }
  for (const id of Object.keys(evidence)) {
    if (!Object.hasOwn(run.requirements, id)) throw Error('Unknown audit requirement: ' + id)
  }
  run.audit = evidence
}
