import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { projectPath, read } from '../../skills/orchestrator/scripts/project.mjs'
import { fingerprint } from './plan.mjs'

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function directory(root, create = false) {
  const home = join(homedir(), '.arnstack')
  // The project helper may have loaded before HOME was canonicalized (macOS /var).
  const project = join(home, 'projects', basename(projectPath(root)))
  const queues = join(project, 'queues')
  for (const path of [home, join(home, 'projects'), project, queues]) {
    if (create) {
      try { mkdirSync(path, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) return
    if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid()) {
      throw Error('Expected private queue directories owned by the current user (mode 700).')
    }
  }
  return queues
}

export function live(pid) {
  try { process.kill(pid, 0); return true } catch (e) {
    if (e.code !== 'ESRCH') throw e
    return false
  }
}

// Publish a unique claim *before* checking contenders. Simultaneous claims may
// both back off, but cannot both enter. Never unlink a shared lock by stale PID.
export async function withWriter(root, fn) {
  const path = directory(root, true)
  const claim = 'writer-' + process.pid + '-' + randomUUID()
  const file = join(path, claim)
  writeFileSync(file, '', { mode: 0o600, flag: 'wx' })
  try {
    for (const name of readdirSync(path)) {
      const match = /^writer-([1-9]\d*)-([0-9a-f-]+)$/.exec(name)
      if (!match || name === claim) continue
      if (live(Number(match[1]))) throw Error('Another queue writer is active in this project.')
      rmSync(join(path, name), { force: true })
    }
    return await fn(path)
  } finally {
    rmSync(file, { force: true })
  }
}

export function newRun(path, plan) {
  const runId = randomUUID()
  const dir = join(path, runId)
  mkdirSync(dir, { mode: 0o700 })
  return {
    ...plan, runId, dir, status: 'running', created: new Date().toISOString(),
    items: plan.items.map(item => ({ ...item, status: 'queued', attempt: 0, failures: 0, history: [] })),
    authors: [], checkers: [], used: 0, unknownUsage: 0,
  }
}

export function save(run) {
  run.updated = new Date().toISOString()
  const temp = join(run.dir, 'state-' + randomUUID())
  writeFileSync(temp, JSON.stringify(run) + '\n', { mode: 0o600, flag: 'wx', flush: true })
  renameSync(temp, join(run.dir, 'state.json'))
  const fd = openSync(run.dir, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

export function loadRun(root, id) {
  if (!idPattern.test(id)) throw Error('Expected a queue run ID.')
  const parent = directory(root)
  const dir = parent && join(parent, id)
  const stat = dir && lstatSync(dir, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid()) throw Error('Unknown or unsafe queue run.')
  const run = read(join(dir, 'state.json'))
  if (!run || run.version !== 1 || run.dir !== dir || run.runId !== id || !sha.test(run.base) ||
      run.approval !== fingerprint(root, run) || !run.items.every(item =>
        /^[a-z][a-z0-9_-]{0,47}$/.test(item.id) && Number.isInteger(item.attempt) && item.attempt >= 0 && item.attempt <= 100 &&
        (!item.pid || (Number.isSafeInteger(item.pid) && item.pid > 1)) &&
        (item.status !== 'accepted' || (sha.test(item.start) && sha.test(item.commit))))) {
    throw Error('Missing, modified or incompatible queue state.')
  }
  if (run.status === 'running' && Number.isSafeInteger(run.owner) && run.owner > 0 && !live(run.owner)) {
    run.status = 'interrupted'
  }
  return run
}

export function list(root) {
  const parent = directory(root)
  if (!parent) return []
  return readdirSync(parent).filter(id => idPattern.test(id)).map(runId => {
    try {
      const { updated, status } = loadRun(root, runId)
      return { runId, updated, status }
    } catch {
      return { runId, status: 'unreadable' }
    }
  }).sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
}
