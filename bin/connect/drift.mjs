import { declaredRoutes, envName, segmentFits } from './catalog.mjs'

const diff = (before = [], after = []) => {
  const old = new Set(before), now = new Set(after)
  return { added: after.filter(item => !old.has(item)), removed: before.filter(item => !now.has(item)) }
}
const split = call => {
  const [provider, method, path] = call.split(' ')
  return { provider, method, path }
}
// A template matches a concrete or normalized ({}) path segment by segment.
const fits = (template, path) => {
  if (!template || !path) return false
  const a = template.split('/'), b = path.split('/')
  const greedy = /^\{[^}]+\+\}$/.test(a.at(-1))
  return (greedy ? b.length >= a.length : a.length === b.length) && a.every((part, i) => segmentFits(part, b[i]))
}
// A recorded call is "<provider> <METHOD|ANY> <route template>", or "* <METHOD|ANY> <path>" when unresolved.
const serves = (entry, { method, path }) => !!entry && entry.routes.some(route =>
  (route.method === method || route.method === 'ANY' || method === 'ANY') && fits(route.path, path))
// ANY on either side might still be the same request, so it counts as remaining.
const sameMethod = (a, b) => a === b || a === 'ANY' || b === 'ANY'
const still = (entry, provider, need) => (entry?.calls ?? []).some(call => {
  const own = split(call)
  return sameMethod(own.method, need.method) &&
    ((own.provider === provider && own.path === need.path) || (own.provider === '*' && fits(need.path, own.path)))
})

// Compare a candidate environment (e.g. dev) with a target (e.g. production) and
// report what promoting each candidate service on its own would break in the target.
export function drift(fromName, fromEntries, toName, toEntries) {
  envName(fromName)
  envName(toName)
  const indexed = entries => new Map(entries.map(entry => [entry.id, { ...entry, routes: declaredRoutes(entry) }]))
  const from = indexed(fromEntries), to = indexed(toEntries)
  const changed = [], risks = []
  for (const [id, next] of from) {
    const live = to.get(id)
    if (!live) continue
    const change = { id }
    for (const field of ['version', 'ref', 'commit', 'contract']) {
      if (live[field] !== next[field]) change[field] = { [toName]: live[field] ?? null, [fromName]: next[field] ?? null }
    }
    for (const field of ['capabilities', 'consumes', 'calls', 'datastores']) {
      const delta = diff(live[field], next[field])
      if (delta.added.length || delta.removed.length) change[field] = delta
    }
    if (Object.keys(change).length > 1) changed.push(change)
  }

  // A call stored unresolved may match a route published since. Attribute it only to a single owner.
  function resolve(need, consumer) {
    if (need.provider !== '*') return need
    const owners = [...to.values()].filter(entry => entry.id !== consumer && serves(entry, need))
    return owners.length === 1 ? { ...need, provider: owners[0].id } : need
  }

  for (const [id, next] of from) {
    // The candidate needs something the target does not offer yet.
    for (const call of next.calls ?? []) {
      const need = split(call)
      if (need.provider === '*') {
        // Nothing in the candidate environment serves this call. Name who serves it in the target.
        // Only owners that also exist in the candidate environment can be promoted over the live route.
        const owners = [...to.values()].filter(entry => entry.id !== id && from.has(entry.id) && serves(entry, need)).map(entry => entry.id)
        if (owners.length && !owners.some(owner => serves(from.get(owner), need)))
          risks.push({ kind: 'unserved-call', service: id, provider: owners.join(','), call: need.method + ' ' + need.path,
            advice: `${owners.join(', ')} serves this in ${toName} but not in ${fromName}; ${id} breaks once ${owners.join(', ')} is promoted` })
        continue
      }
      if (need.provider === id || serves(to.get(need.provider), need)) continue
      const ready = serves(from.get(need.provider), need)
      risks.push({
        kind: 'needs-provider', service: id, provider: need.provider, call: need.method + ' ' + need.path,
        advice: ready ? `Promote ${need.provider} before ${id}` : `${need.provider} does not serve this in ${fromName} either`,
      })
    }
    for (const provider of next.consumes) {
      if (!to.has(provider) && provider !== id && !(next.calls ?? []).some(call => split(call).provider === provider))
        risks.push({ kind: 'missing-provider', service: id, provider,
          advice: from.has(provider) ? `Promote ${provider} before ${id}` : `${provider} is not published in ${fromName} or ${toName}` })
    }
    // The candidate drops something target consumers still call.
    const live = to.get(id)
    if (!live) continue
    for (const [consumer, entry] of to) {
      if (consumer === id) continue
      for (const call of entry.calls ?? []) {
        const need = resolve(split(call), consumer)
        if (need.provider !== id || !serves(live, need) || serves(next, need)) continue
        const migrated = from.has(consumer) && !still(from.get(consumer), id, need)
        const where = from.has(consumer) ? 'both environments' : toName
        risks.push({
          kind: 'breaks-consumer', service: id, consumer, call: need.method + ' ' + need.path,
          advice: migrated ? `Promote ${consumer} first or together with ${id}`
            : `${consumer} still calls this in ${where}; keep the route or migrate ${consumer} first`,
        })
      }
    }
  }

  // Providers first, so each promotion step only depends on what is already live.
  const pending = new Set([...from.keys()].filter(id => !to.has(id) || changed.some(change => change.id === id)))
  const order = [], visiting = new Set()
  function visit(id) {
    if (!pending.has(id) || visiting.has(id)) return
    visiting.add(id)
    const entry = from.get(id)
    for (const provider of new Set([...entry.consumes, ...(entry.calls ?? []).map(call => split(call).provider)])) {
      if (provider !== '*') visit(provider)
    }
    pending.delete(id)
    order.push(id)
  }
  for (const id of [...pending].sort()) visit(id)

  return {
    from: fromName, to: toName,
    added: [...from.keys()].filter(id => !to.has(id)).sort(),
    removed: [...to.keys()].filter(id => !from.has(id)).sort(),
    changed, order,
    risks: risks.sort((a, b) => (a.service + ' ' + a.kind + ' ' + a.call).localeCompare(b.service + ' ' + b.kind + ' ' + b.call, 'en')),
  }
}
