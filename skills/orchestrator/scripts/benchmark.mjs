import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * Summarize reported token usage across runs without counting absent data as zero.
 * Cached tokens are tracked separately and failed attempts remain in the totals.
 */
export function summarizeBenchmark(runs) {
  if (!Array.isArray(runs) || !runs.length) throw Error('Supply a non-empty list of run records.')
  let inputTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let cachedTokens = 0
  let completed = 0
  let failed = 0
  let settledItems = 0
  let firstPassItems = 0
  const byTier = {}
  const missingUsage = []

  for (const [index, run] of runs.entries()) {
    if (!run || typeof run !== 'object') throw Error('Expected run objects.')
    const label = run.goal ?? `run-${index + 1}`
    const isDelivered = !!(run.deliveryEvidence || run.phase === 'delivered' || run.completed === true)
    if (isDelivered) completed++
    else failed++

    const used = Number(run.used ?? 0)
    const cached = Number(run.cachedUsed ?? run.cachedTokens ?? 0)
    inputTokens += Number(run.inputTokens ?? 0)
    outputTokens += Number(run.outputTokens ?? 0)
    totalTokens += used
    cachedTokens += cached

    for (const [tier, stats] of Object.entries(run.usageByTier ?? {})) {
      const bucket = byTier[tier] ??= { tokens: 0, cachedTokens: 0, attempts: 0 }
      bucket.tokens += Number(stats.tokens ?? 0)
      bucket.cachedTokens += Number(stats.cachedTokens ?? 0)
      bucket.attempts += Number(stats.attempts ?? 0)
    }

    const items = run.items ?? []
    for (const item of items) {
      if (['accepted', 'rejected', 'blocked', 'failed'].includes(item.status)) {
        settledItems++
        if (item.status === 'accepted' && !(item.failures ?? 0) && !(item.launchFailures ?? 0)) {
          firstPassItems++
        }
      }
      const byAttempt = new Map()
      for (const entry of item.history ?? []) {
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
        if (info.settled && info.hasHandle && !info.hasTokens) missingUsage.push(`${label}:${item.id}#${attempt}`)
      }
    }
    if (Array.isArray(run.unknownUsage)) {
      for (const entry of run.unknownUsage) missingUsage.push(`${label}:${entry}`)
    }
    if (run.missingUsage === true) missingUsage.push(label)
  }

  const dedupedMissing = [...new Set(missingUsage)]
  const incomplete = dedupedMissing.length > 0
  return {
    runs: runs.length,
    completed,
    failed,
    incomplete,
    ...(incomplete && { missingUsage: dedupedMissing }),
    tokens: {
      total: totalTokens,
      cached: cachedTokens,
      ...(inputTokens > 0 && { input: inputTokens }),
      ...(outputTokens > 0 && { output: outputTokens }),
      byTier,
    },
    tokensPerSuccess: completed > 0 && !incomplete ? Math.round(totalTokens / completed) : null,
    firstPassRate: settledItems > 0 ? Number((firstPassItems / settledItems).toFixed(3)) : null,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const runs = Array.isArray(payload) ? payload : payload?.runs
  const summary = summarizeBenchmark(runs)
  console.log(JSON.stringify(summary, null, 2))
  if (summary.incomplete || !summary.completed) process.exitCode = 1
}
