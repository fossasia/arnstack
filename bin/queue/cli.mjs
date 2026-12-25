import { existsSync, realpathSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { projectRoot, revision } from '../../skills/orchestrator/scripts/project.mjs'
import { record } from '../../skills/orchestrator/scripts/dispatch.mjs'
import { dashboard, summary } from './dashboard.mjs'
import { loadQueue } from './plan.mjs'
import { probe, redact } from './providers.mjs'
import { schedule, stopped } from './scheduler.mjs'
import { list, loadRun, newRun, save, withWriter } from './state.mjs'
import { cleanup, initRepo } from './worktrees.mjs'

// Establish the boundary before invoking Git or resolving a provider via PATH.
// Only the queue subcommand enters this process environment.
function checkout() {
  if (process.platform === 'win32') throw Error('Queue requires POSIX process groups. Use a Linux or macOS checkout.')
  let root = realpathSync(process.cwd())
  while (!existsSync(join(root, '.git'))) {
    if (root === dirname(root)) throw Error('Run queue inside a Git checkout.')
    root = dirname(root)
  }
  const home = homedir()
  if (!isAbsolute(home) || realpathSync(home) === root || realpathSync(home).startsWith(root + sep)) {
    throw Error('Use an absolute home directory outside the source checkout.')
  }
  process.env.HOME = realpathSync(home)
  const path = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).flatMap(dir => {
    try { return [realpathSync(dir)] } catch { return [] }
  }).filter(dir => dir !== root && !dir.startsWith(root + sep))
  if (!path.length) throw Error('Set PATH to trusted absolute command directories outside the project.')
  process.env.PATH = path.join(delimiter)
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  process.env.GIT_CONFIG_GLOBAL = '/dev/null'
  process.env.GIT_TERMINAL_PROMPT = '0'
  process.env.GIT_NO_REPLACE_OBJECTS = '1'
  if (projectRoot(root) !== root) throw Error('Expected a Git project root.')
  process.chdir(root)
  return root
}

function preview(plan) {
  const { base, approval, parallel, timeoutMs, maxWorktreeBytes, maxOutputBytes } = plan
  const tasks = plan.items.map(({ id, after, priority, retries, provider, reviewer, prompt, tests }) =>
    ({ id, after, priority, retries, provider, reviewer, prompt, tests }))
  const text = JSON.stringify({ base, approval, parallel, timeoutMs, maxWorktreeBytes, maxOutputBytes, tasks }, null, 2)
  if (redact(text) !== text) throw Error('Cannot preview all queue arguments safely.')
  return text
}

// Approvals never come from the queue, repository metadata or a model verdict.
async function approve(plan, supplied) {
  if (supplied === plan.approval) return
  if (supplied !== undefined || !process.stdin.isTTY || !process.stderr.isTTY) {
    throw Error('Run queue plan and review the checkout, providers and host tests. Supply the matching --approve fingerprint.')
  }
  console.error(preview(plan))
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    const answer = await rl.question('Share code with these providers and run trusted tests (including generated code) with your OS permissions? [y/N] ')
    if (!/^y(es)?$/i.test(answer.trim())) throw Error('Queue declined.')
  } finally { rl.close() }
}

const doctor = plan => [...new Set(plan.items.flatMap(i => [i.provider, i.reviewer]))].map(probe)
const json = value => console.log(JSON.stringify(value, null, 2))

async function monitor(run, values, observe) {
  const controller = new AbortController()
  const stop = () => controller.abort()
  const interactive = values.watch || (!values.json && process.stdin.isTTY && process.stderr.isTTY)
  const view = interactive ? dashboard(stop, Boolean(observe)) : null
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  process.on('SIGHUP', stop)
  try {
    if (observe) {
      while (!controller.signal.aborted) {
        view.draw(run)
        if (run.status !== 'running') break
        await delay(500)
        run = observe()
      }
    } else {
      console.error('Queue ' + run.runId + ' · inspect with arnstack queue status ' + run.runId)
      await schedule(run, controller, view?.draw)
      if (run.status !== 'completed') process.exitCode = run.status === 'cancelled' ? 130 : 1
    }
  } finally {
    view?.close()
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
    process.off('SIGHUP', stop)
  }
  return run
}

function clean(run) {
  stopped(run)
  const preserved = []
  for (const item of run.items) {
    for (let n = 1; n <= item.attempt; n++) {
      try {
        if (cleanup(run.dir, item.id, n)) record(item, 'cleanup', { attempt: n })
      } catch (error) {
        preserved.push(item.id + '#' + n + ': ' + redact(error.message))
      }
    }
  }
  save(run)
  if (preserved.length) {
    console.error('Preserved worktrees:\n' + preserved.join('\n'))
    process.exitCode = 1
  }
  return run
}

export async function queue([action, ...args]) {
  const actions = {
    plan: {}, doctor: {}, list: {}, status: { watch: { type: 'boolean' } },
    run: { approve: { type: 'string' } }, resume: { approve: { type: 'string' } },
    cleanup: { confirm: { type: 'string' } },
  }
  if (!Object.hasOwn(actions, action)) throw Error('Expected queue plan, doctor, run, list, status, resume or cleanup.')
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { json: { type: 'boolean' }, ...actions[action] },
  })
  if (positionals.length !== (action === 'list' ? 0 : 1) || (values.watch && values.json)) throw Error('Check queue arguments with arnstack --help.')
  const [target] = positionals
  const file = target && resolve(target)
  const root = checkout()
  if (action === 'list') return json(list(root))
  let plan
  if (['run', 'doctor', 'plan'].includes(action)) {
    const base = revision(root)
    if (!base) throw Error('Commit a base revision before planning a queue.')
    plan = loadQueue(file, root, base)
    if (action === 'plan') {
      if (values.json) return json(plan)
      console.log(preview(plan))
      console.log('Only committed HEAD is copied. Review all provider access and host test commands before approval.')
      return
    }
    if (action === 'doctor') return json(doctor(plan))
  }
  const load = () => loadRun(root, target)
  const display = run => values.json ? json(run) : console.log(summary(run) + '\n' + redact(run.dir))
  if (action === 'status') return display(values.watch ? await monitor(load(), values, load) : load())
  if (action === 'cleanup') {
    if (values.confirm !== target) throw Error('To remove clean managed worktrees, pass --confirm with this run ID.')
    return display(await withWriter(root, () => clean(load())))
  }
  const proposed = plan ?? load()
  await approve(proposed, values.approve)
  const providers = doctor(proposed)
  const result = await withWriter(root, async path => {
    const run = plan ? newRun(path, plan) : load()
    if (run.approval !== proposed.approval) throw Error('Queue changed during approval.')
    if (plan) {
      try { initRepo(root, run.dir, run.base, run.maxWorktreeBytes) } catch (error) {
        // Only our newly allocated scratch directory, before dispatch.
        rmSync(run.dir, { recursive: true, force: true })
        throw error
      }
    }
    run.providers = providers
    return monitor(run, values)
  })
  display(result)
}
