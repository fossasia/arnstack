import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parseDocument } from 'yaml'
import { redact } from './providers.mjs'

const idPattern = /^[a-z][a-z0-9_-]{0,47}$/
const options = ['provider', 'reviewer', 'tests', 'retries']
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw Error('Expected an object with only these fields: ' + allowed.join(', '))
  }
}

function number(value, fallback, min, max, name) {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < min || value > max) throw Error(name + ' must be an integer from ' + min + ' to ' + max + '.')
  return value
}

function provider(value = 'codex') {
  if (!['codex', 'claude'].includes(value)) throw Error('Expected provider or reviewer codex or claude.')
  return value
}

function tests(commands) {
  if (!Array.isArray(commands) || !commands.length || commands.length > 8) throw Error('Provide 1–8 tests as argv arrays.')
  for (const argv of commands) {
    if (!Array.isArray(argv) || !argv.length || argv.length > 64 ||
        argv.some(arg => typeof arg !== 'string' || arg.length > 2048 || /[\x00-\x1f\x7f]/.test(arg)) ||
        !(isAbsolute(argv[0]) || /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(argv[0]))) {
      throw Error('Each test must be an argv array starting with a command name or absolute path.')
    }
  }
  if (JSON.stringify(commands).length > 8192) throw Error('Test arguments exceed 8192 characters.')
  return commands
}

// Dependency order is independent of declaration order. Scheduling breaks priority ties
// in declaration order. Git composition uses this same stable walk for each diamond.
export function ancestors(items, after) {
  const byId = new Map(items.map(item => [item.id, item]))
  const ordered = new Set()
  const visiting = new Set()
  function visit(id) {
    if (visiting.has(id)) throw Error('Dependency cycle at ' + id + '.')
    if (ordered.has(id)) return
    const item = byId.get(id)
    if (!item) throw Error('Unknown dependency ' + id + '.')
    visiting.add(id)
    item.after.forEach(visit)
    visiting.delete(id)
    ordered.add(id)
  }
  after.forEach(visit)
  return Array.from(ordered, id => byId.get(id))
}

function defaults(data, parent = {}) {
  return {
    provider: provider(data.provider === undefined ? parent.provider : data.provider),
    reviewer: provider(data.reviewer === undefined ? parent.reviewer : data.reviewer),
    retries: number(data.retries, parent.retries ?? 1, 0, 3, 'retries'),
    tests: data.tests === undefined ? parent.tests : tests(data.tests),
  }
}

export function parseQueue(source, json = false) {
  let data
  try {
    if (json) JSON.parse(source)
    const document = parseDocument(source, { prettyErrors: false, stringKeys: true, uniqueKeys: true })
    if (document.errors.length || document.warnings.length) throw Error()
    data = document.toJS({ maxAliasCount: 0 })
  } catch {
    // Parser diagnostics may contain a secret or terminal escape from the input.
    throw Error('Invalid YAML/JSON queue. Use one document without aliases, custom tags or duplicate keys.')
  }
  fields(data, ['version', 'parallel', 'timeoutMs', 'maxOutputBytes', 'maxWorktreeBytes', 'tasks', ...options])
  if (data.version !== 1) throw Error('Expected queue version 1.')
  if (!Array.isArray(data.tasks) || !data.tasks.length || data.tasks.length > 100) throw Error('Provide 1–100 tasks.')
  const common = defaults(data)
  const ids = new Set()
  const items = data.tasks.map(task => {
    fields(task, ['id', 'prompt', 'after', 'priority', ...options])
    const { id, prompt, after = [] } = task
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id)) throw Error('Use unique lowercase task IDs up to 48 characters.')
    ids.add(id)
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 16000 || prompt.includes('\0')) throw Error('Expected a task prompt of 1–16000 characters.')
    if (!Array.isArray(after) || after.length !== new Set(after).size ||
        after.some(dep => typeof dep !== 'string' || !idPattern.test(dep))) throw Error('Expected unique dependency IDs in after.')
    const config = defaults(task, common)
    if (!config.tests) throw Error('Provide tests for ' + id + ' or set queue defaults.')
    if ([prompt, ...config.tests.flat()].some(value => redact(value) !== value || /[\u200b-\u200f\u2028\u2029\u2060-\u206f]/.test(value))) throw Error('Remove sensitive or hidden text from task prompts and tests.')
    return { id, prompt, after, priority: number(task.priority, 0, 0, 100, 'priority'), ...config }
  })
  ancestors(items, [...ids])
  return {
    version: 1, parallel: number(data.parallel, 2, 1, 8, 'parallel'), retries: common.retries,
    timeoutMs: number(data.timeoutMs, 600000, 1000, 3600000, 'timeoutMs'),
    maxWorktreeBytes: number(data.maxWorktreeBytes, 536870912, 1024, 536870912, 'maxWorktreeBytes'),
    maxOutputBytes: number(data.maxOutputBytes, 1048576, 4096, 8388608, 'maxOutputBytes'), items,
  }
}

const digest = value => createHash('sha256').update(value).digest('hex')

// Bind approval to the source bytes AND the effective commands, including defaults.
export function fingerprint(root, plan) {
  const { base, sourceHash, version, parallel, retries, timeoutMs, maxWorktreeBytes, maxOutputBytes } = plan
  const items = plan.items.map(({ id, prompt, after, priority, provider, reviewer, retries, tests }) =>
    ({ id, prompt, after, priority, provider, reviewer, retries, tests }))
  return digest(JSON.stringify({ root, base, sourceHash, version, parallel, retries, timeoutMs, maxWorktreeBytes, maxOutputBytes, items }))
}

export function loadQueue(file, root, base) {
  const stat = lstatSync(file)
  if (!stat.isFile() || !stat.size || stat.size > 262144) throw Error('Expected a regular queue file up to 256 KiB.')
  const bytes = readFileSync(file)
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const plan = { ...parseQueue(source, /\.json$/i.test(file)), base, sourceHash: digest(bytes) }
  return { ...plan, approval: fingerprint(root, plan) }
}
