import { execFileSync, spawnSync } from 'node:child_process'

function skip(reason) {
  console.log(`CodeRabbit skipped — ${reason}`)
  process.exit(0)
}

const [base, mode] = process.argv.slice(2)
if (!base || (mode && mode !== '--check')) {
  throw new Error('Expected a target branch and optional --check')
}

const env = { ...process.env, NO_COLOR: '1' }
if (env.CODERABBIT_API_KEY) skip('API key overrides browser login')

function probe(...args) {
  try {
    return execFileSync('coderabbit', args, {
      env, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    skip(`cannot check ${args[0]} with the local CLI`)
  }
}

// The CLI currently omits the plan from auth status --agent.
const auth = probe('auth', 'status')
if (!/^Plan[ \t]*:[ \t]*Free[ \t]*$/m.test(auth)) skip('Free plan unconfirmed')
const org = auth.match(/^Organization\s*:\s*(\S+)/m)?.[1]
let usage
try {
  usage = JSON.parse(probe('usage', '--agent'))
} catch {
  skip('unrecognized usage response')
}
const { organization, includedReviews, billingPeriod } = usage ?? {}
// Credit balances can be hidden even when billing and included quota are known.
if (!org || org !== organization || billingPeriod?.state !== 'available' ||
    billingPeriod.usageBillingStatus !== 'inactive') skip('inactive billing unconfirmed')
if (includedReviews?.state !== 'available' || !Number.isInteger(includedReviews.remaining) ||
    includedReviews.remaining < 1) skip('no confirmed included reviews')

if (mode === '--check') {
  console.log(`CodeRabbit Free — ${includedReviews.remaining} included reviews remaining`)
} else {
  const sha = execFileSync('git', ['merge-base', '--', 'HEAD', base], { encoding: 'utf8' }).trim()
  const result = spawnSync('coderabbit', [
    'review', '--agent', '--fresh', '--committed', '--base-commit', sha,
  ], { env, stdio: ['ignore', 'inherit', 'inherit'], timeout: 30 * 60_000 })
  if (result.status !== 0) skip('review incomplete or unavailable')
}
