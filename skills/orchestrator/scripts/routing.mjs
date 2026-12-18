// Model routing is advisory. Arnstack never selects a live model or host.
// Sources for the design: Claude Code and Codex subagents default to inheriting the parent model;
// Orca, pstack and Codex pair a model with a reasoning effort per role; Superpowers reserves the
// most capable model for judgment-heavy work such as whole-branch review. The failure escalation
// threshold below is an unbenchmarked heuristic. Measure it with benchmark.mjs before relying on it.
export const TIERS = ['strongest', 'standard', 'fast', 'inherit']
export const REASONING = ['low', 'medium', 'high']
export const ROLES = ['plan-review', 'review', 'build', 'debug', 'design', 'test', 'team-lead']
const modelPattern = /^[A-Za-z0-9][\w./:@-]{0,99}$/

export const roleOf = item => item.id === 'plan-review' ? 'plan-review' : item.mode

export function validateRole(role, entry) {
  if (!ROLES.includes(role)) throw Error(`Choose a role from ${ROLES.join(', ')}.`)
  const { tier, model, reasoning, ...rest } = entry ?? {}
  if (Object.keys(rest).length) throw Error('A role takes only tier, model and reasoning.')
  if (tier !== undefined && !TIERS.includes(tier)) throw Error(`Choose a tier from ${TIERS.join(', ')}.`)
  if (reasoning !== undefined && !REASONING.includes(reasoning)) throw Error(`Choose reasoning from ${REASONING.join(', ')}.`)
  if (model !== undefined && !modelPattern.test(model)) throw Error('Use a plain model ID.')
  if (tier === undefined && model === undefined && reasoning === undefined) throw Error('Set at least a tier, model or reasoning.')
  return { ...(tier && { tier }), ...(model && { model }), ...(reasoning && { reasoning }) }
}

/**
 * Recommend routing for a work item. Precedence: tier recorded at reserve, failure escalation,
 * the project's role map, then the built-in default. Test work is never routed to `fast` by default.
 */
export function recommend(item, roles = {}) {
  const recorded = { ...(item.reasoningPlacement && { reasoning: item.reasoningPlacement }) }
  if (item.tierPlacement) {
    return { tier: item.tierPlacement, ...recorded, source: 'reserve', reason: 'recorded at reserve' }
  }
  if ((item.failures ?? 0) >= 2) {
    return { tier: 'strongest', ...recorded, source: 'escalation', reason: 'escalated after repeated failures (unbenchmarked heuristic)' }
  }
  const role = roleOf(item)
  const configured = roles?.[role]
  if (configured) {
    return { tier: configured.tier ?? 'inherit', ...(configured.model && { model: configured.model }),
      ...(configured.reasoning && { reasoning: configured.reasoning }), ...recorded, source: 'role', reason: `project role map: ${role}` }
  }
  if (role === 'plan-review' || role === 'review') {
    return { tier: 'strongest', ...recorded, source: 'default', reason: 'judgment-heavy independent review' }
  }
  return { tier: 'inherit', ...recorded, source: 'default', reason: 'inherit the parent model unless configured' }
}
