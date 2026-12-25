#!/usr/bin/env node
// Deterministic CLI stand-ins for queue-demo.mjs. No model, account or network.
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

const codex = basename(process.argv[1]) === 'codex'
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('offline-demo 1.0')
  process.exit(0)
}
if (args.includes('--help')) {
  console.log(codex
    ? '--json --sandbox workspace-write read-only --ephemeral --ignore-user-config --ignore-rules --config'
    : '--print --output-format json --restricted --safe-mode --permission-mode dontAsk --tools --allowedTools --disallowedTools --no-session-persistence --strict-mcp-config')
  process.exit(0)
}

const changes = {
  positive: [
    `export const positive = n => Number.isSafeInteger(n) && n > 0`,
    `assert.equal(positive(1), true)
  for (const n of [0, -1, 1.5, Infinity, 2 ** 53, '1']) assert.equal(positive(n), false)`,
  ],
  offset: [
    `import { positive } from './positive.mjs'

export function offset(page, size) {
  if (!positive(page) || !positive(size)) throw RangeError('invalid page or size')
  const from = (page - 1) * size
  if (!Number.isSafeInteger(from)) throw RangeError('unsafe offset')
  return from
}`,
    `assert.equal(offset(2, 20), 20)
  assert.throws(() => offset(0, 5), RangeError)
  assert.throws(() => offset(Number.MAX_SAFE_INTEGER, 2), RangeError)`,
  ],
  limit: [
    `import { positive } from './positive.mjs'

export function limit(size = 20) {
  if (!positive(size)) throw RangeError('invalid size')
  return Math.min(size, 100)
}`,
    `assert.equal(limit(), 20)
  assert.equal(limit(101), 100)
  assert.throws(() => limit('10'), RangeError)`,
  ],
  paginate: [
    `import { offset } from './offset.mjs'
import { limit } from './limit.mjs'

export function paginate(rows, page, size) {
  const count = limit(size)
  const from = offset(page, count)
  return rows.slice(from, from + count)
}`,
    `const rows = Object.freeze(Array.from({ length: 202 }, (_, i) => i))
  assert.deepEqual(paginate(rows, 2), rows.slice(20, 40))
  assert.deepEqual(paginate(rows, 2, 250), rows.slice(100, 200))
  assert.deepEqual(paginate(rows, 4, 100), [])`,
  ],
}

const prompt = readFileSync(0, 'utf8')
const [, role, id] = prompt.match(/\b(Task|Review) (positive|offset|limit|paginate)\b/) ?? []
if (!id) throw Error('Expected a pagination assignment')
const [source, assertions] = changes[id]
const spec = `import assert from 'node:assert/strict'
import test from 'node:test'
import { ${id} } from './${id}.mjs'

test('pagination contract for ${id}', () => {
  ${assertions}
})`
let text
if (role === 'Task') {
  writeFileSync(id + '.mjs', source + '\n', { flag: 'wx' })
  writeFileSync(id + '.test.mjs', spec + '\n', { flag: 'wx' })
  text = 'Added ' + id + ' with regression coverage.'
} else {
  // Fresh process. Require both file additions and evidence from the actual test command.
  const start = prompt.indexOf('\ndiff --git ')
  const patch = prompt.slice(start)
  const matches = start > 0 && prompt.slice(0, start).includes('pagination contract for ' + id) &&
    [[id + '.mjs', source], [id + '.test.mjs', spec]].every(([path, contents]) =>
      patch.includes('+++ b/' + path + '\n') &&
      patch.includes(contents.split('\n').map(line => '+' + line).join('\n')))
  text = JSON.stringify(matches
    ? { verdict: 'approve', reason: 'Implementation matches the reference and the contract test ran.' }
    : { verdict: 'reject', reason: 'Missing implementation, regression coverage or test evidence.' })
}
const send = value => console.log(JSON.stringify(value))
if (codex) {
  send({ type: 'item.completed', item: { type: 'agent_message', text } })
  send({ type: 'turn.completed' })
} else {
  send({ type: 'result', subtype: 'success', is_error: false, result: text })
}
