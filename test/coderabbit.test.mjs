import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('file-pr only starts an included Free review after checking access', t => {
  const dir = mkdtempSync(join(tmpdir(), 'arn-review-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'calls')
  const usage = {
    organization: 'example',
    includedReviews: { state: 'available', remaining: 1 },
    billingPeriod: { state: 'available', usageBillingStatus: 'inactive' },
  }
  function run(overrides = {}, mode = []) {
    writeFileSync(log, '')
    const env = {
      PATH: dir, LOG: log, AUTH: 'Organization : example (2 available)\nPlan : Free',
      USAGE: JSON.stringify(usage), ...overrides,
    }
    const out = execFileSync(process.execPath, ['skills/file-pr/scripts/coderabbit.mjs', 'origin/main', ...mode],
      { env, encoding: 'utf8' })
    return { out, calls: readFileSync(log, 'utf8') }
  }
  assert.match(run().out, /skipped/)
  writeFileSync(join(dir, 'coderabbit'), `#!/bin/sh
echo "$*" >> "$LOG"
case "$1" in
  auth) echo "$AUTH" ;;
  usage) echo "$USAGE" ;;
  review) exit "${'$'}{RESULT:-0}" ;;
esac
`, { mode: 0o755 })
  writeFileSync(join(dir, 'git'), '#!/bin/sh\necho abc123\n', { mode: 0o755 })
  for (const overrides of [
    { AUTH: 'signed out' }, { AUTH: 'Organization : example\nPlan : Advanced' },
    { USAGE: 'invalid' }, { CODERABBIT_API_KEY: 'override' },
    ...[{ organization: 'other' }, { billingPeriod: null },
      { billingPeriod: { state: 'available', usageBillingStatus: 'active' } },
      { includedReviews: { state: 'available', remaining: 0 } },
      { includedReviews: { state: 'unavailable', remaining: 1 } },
    ].map(change => ({ USAGE: JSON.stringify({ ...usage, ...change }) })),
  ]) {
    const { out, calls } = run(overrides)
    assert.match(out, /skipped/)
    assert.doesNotMatch(calls, /^review/m)
  }
  const checks = 'auth status\nusage --agent\n'
  assert.equal(run({}, ['--check']).calls, checks)
  const expected = checks + 'review --agent --fresh --committed --base-commit abc123\n'
  assert.equal(run().calls, expected)
  const limited = run({ RESULT: '1' })
  assert.match(limited.out, /incomplete/)
  assert.equal(limited.calls, expected)
})
