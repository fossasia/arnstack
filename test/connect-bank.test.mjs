import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('bank demo exercises real registry, team agent and migration with isolated credentials', () => {
  const demo = fileURLToPath(new URL('../docs/connect-bank.mjs', import.meta.url))
  const output = execFileSync(process.execPath, [demo], {
    encoding: 'utf8', timeout: 90000,
    env: { ...process.env, ARNSTACK_REGISTRY: 'invalid', ARNSTACK_CATALOG: 'invalid' },
  })
  assert.match(output, /Unauthorized removal audited/)
  assert.match(output, /confirmed cancellation/)
  assert.match(output, /rolled back the payments client/)
})
