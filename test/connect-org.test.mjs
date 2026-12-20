import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('org demo indexes branches per environment, reports drift and enforces registry ownership', () => {
  const demo = fileURLToPath(new URL('../docs/connect-org.mjs', import.meta.url))
  const env = { ...process.env, ARNSTACK_REGISTRY: 'invalid', ARNSTACK_CATALOG: 'invalid', ARNSTACK_ENV: 'invalid' }
  const output = execFileSync(process.execPath, [demo], { encoding: 'utf8', timeout: 120000, env })
  assert.doesNotMatch(output, /^FAIL/m)
  assert.match(output, /23\/23 checks passed/)
})
