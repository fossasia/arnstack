export const TIERS = ['strongest', 'standard', 'fast']
const escalationGates = new Set(['plan-review', 'review'])

/**
 * Recommend a model tier for a work item without overriding explicit user choices.
 * Escalates after repeated failures and keeps a standard floor for unstructured work.
 */
export function recommendTier(item, state = {}) {
  if ((item.failures ?? 0) >= 2) {
    return { tier: 'strongest', escalated: true, reason: 'escalated after repeated failures' }
  }
  if (escalationGates.has(item.id) || item.mode === 'review') {
    return { tier: 'strongest', escalated: false, reason: 'independent architecture or diff review' }
  }
  if (item.tier && TIERS.includes(item.tier)) {
    return { tier: item.tier, escalated: false, reason: 'explicitly planned tier' }
  }
  if (item.mode === 'test') {
    return { tier: 'fast', escalated: false, reason: 'deterministic acceptance and regression checks' }
  }
  if (item.mode === 'team-lead' || (state.effort === 'thorough' && (item.after?.length ?? 0) >= 2)) {
    return { tier: 'strongest', escalated: false, reason: 'multi-dependency coordination' }
  }
  return { tier: 'standard', escalated: false, reason: 'implementation or diagnosis floor' }
}

export function resolveModel(tier, projectModels = {}, globalModels = {}) {
  const model = projectModels?.[tier] ?? globalModels?.[tier]
  return typeof model === 'string' && model.trim() ? model.trim() : undefined
}
