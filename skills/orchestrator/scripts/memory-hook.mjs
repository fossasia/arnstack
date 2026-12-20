#!/usr/bin/env node
// Entry point that coding agents call: node memory-hook.mjs <agent> <event>
// Reads the hook payload on stdin and prints what the agent expects. Always exits 0 so a
// memory problem never blocks the agent. `--maintain` runs the daily store compaction in the background.
const [agent, event] = process.argv.slice(2)
try {
  if (agent === '--maintain') {
    const { runMaintenance } = await import('./memory-hooks.mjs')
    runMaintenance()
  } else {
    const { runHook } = await import('./memory-hooks.mjs')
    const output = await runHook(agent, event)
    if (output) process.stdout.write(output + '\n')
  }
} catch (error) {
  try {
    const { logError } = await import('./memory-store.mjs')
    logError(error)
  } catch {}
  if (/^gemini/i.test(agent ?? '')) process.stdout.write('{}\n')
}
process.exitCode = 0
