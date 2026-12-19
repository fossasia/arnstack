// Exercise the packaged CLI in disposable repositories without using caller credentials.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('../bin/arnstack.mjs', import.meta.url))
const cwd = mkdtempSync(join(tmpdir(), 'connect-bank-'))
const json = (file, value) => writeFileSync(join(cwd, file), JSON.stringify(value))
const servers = []
const key = () => randomBytes(32).toString('hex')
const env = { HOME: cwd, ARNSTACK_AGENT_TOKEN: key() }
const keys = {}

async function serve(...args) {
  const child = spawn(process.execPath, [cli, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
  servers.push(child)
  const lines = createInterface({ input: child.stdout })
  const timeout = setTimeout(() => child.kill(), 15000)
  try {
    let response = ''
    for await (const line of lines) {
      response += line
      if (line.endsWith('}')) return JSON.parse(response).url
    }
    throw Error(args.join(' ') + ' stopped before listening')
  } finally {
    clearTimeout(timeout)
  }
}

async function run(subject, ...args) {
  const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], {
    cwd, timeout: 20000, env: { ...env, ARNSTACK_REGISTRY_TOKEN: keys[subject] },
  })
  return JSON.parse(stdout)
}

async function bank() {
  const ids = ['accounts', 'payments', 'mobile']
  const services = ids.map(id => JSON.parse(readFileSync(new URL('./connect/' + id + '.json', import.meta.url))))
  const [accounts, payments, mobile] = services
  const tokens = [...services, { id: 'auditor', team: 'Compliance' }].map(({ id, team }) => ({
    subject: id, team, sha256: createHash('sha256').update(keys[id] = key()).digest('hex'),
    scopes: id === 'auditor' ? ['audit'] : ['read', 'write', 'check'],
  }))
  const grant = (service, viewer) => ({ from: service.team, to: viewer.team, services: [service.id] })
  const allow = (a, b) => ({ consumer: a.id, consumerTeam: a.team, provider: b.id, providerTeam: b.team })
  json('registry.json', {
    database: 'bank.db', port: 0, strict: true, tokens,
    grants: [grant(accounts, payments), grant(payments, mobile), grant(payments, accounts), grant(mobile, accounts)],
    allow: [allow(payments, accounts), allow(mobile, payments)],
  })
  env.ARNSTACK_REGISTRY = await serve('org', 'serve', 'registry.json')
  const url = await serve('agent', 'serve', fileURLToPath(new URL('./connect/accounts.json', import.meta.url)), '--auth', '--port', '0')
  accounts.agent = url
  for (const service of services) {
    mkdirSync(join(cwd, service.id))
    json(service.id + '/arnstack.service.json', service)
    json(service.id + '.json', { repositories: [{ path: service.id, id: service.id, team: service.team }] })
  }
  json('accounts/openapi.json', { paths: { '/v1/accounts/{id}/balance': { get: {} } } })
  writeFileSync(join(cwd, 'accounts/schema.sql'), 'CREATE TABLE balances (amount_minor INTEGER);\n')
  const client = join(cwd, 'payments/client.js')
  const original = "export const balance = () => fetch('/v1/accounts/demo/balance')\n"
  writeFileSync(client, original)
  json('preview.json', { repositories: ids.map(path => ({ path })) })
  const { evidence } = await run('accounts', 'org', 'index', 'preview.json')
  assert(evidence.some(e => e.kind === 'schema' && e.name === 'balances'))
  assert(evidence.some(e => e.kind === 'http' && e.id === 'payments' && e.target === 'accounts'))
  console.log('Indexed the balances schema and traced payments/client.js to the accounts API.')

  for (const id of ids) await run(id, 'org', 'sync', id + '.json')
  accounts.version = '1.3.0'
  json('accounts/arnstack.service.json', accounts)
  await run('accounts', 'org', 'sync', 'accounts.json')
  const view = await run('payments', 'org', 'list')
  assert.deepEqual(view.map(e => e.id), ['accounts', 'payments'])
  assert.equal(view[0].version, accounts.version)
  await assert.rejects(run('payments', 'org', 'remove', 'accounts'), /403/)
  assert.equal((await run('payments', 'org', 'check', 'payments', 'accounts')).allowed, true)
  await assert.rejects(run('accounts', 'org', 'check', 'accounts', 'payments'),
    error => error.code === 1 && JSON.parse(error.stdout).allowed === false)
  const audit = await run('auditor', 'org', 'audit')
  assert(audit.some(e => e.subject === 'payments' && e.action === 'remove' && e.status === 403))
  console.log('Synced accounts twice. Payments can call accounts. Reverse call denied. Unauthorized removal audited.')

  const impact = await run('accounts', 'org', 'impact', 'accounts')
  assert.deepEqual(impact.map(e => e.id), ['payments', 'mobile'])
  console.log('Changing accounts affects payments and then mobile.')
  const [agent] = await run('payments', 'agent', 'discover', 'balance')
  assert.equal(agent.agent, url)
  const ask = (...args) => run('payments', 'agent', ...args, '--url', url, '--auth')
  const reply = await ask('ask', 'accounts', 'What units does amountMinor use?')
  assert.match(reply.parts[0].text, /amountMinor/)
  console.log(reply.parts[0].text)
  const task = await ask('delegate', 'accounts', 'Show a balance example')
  assert.equal((await ask('cancel', 'accounts', task.id)).status.state, 'canceled')
  assert.equal((await ask('status', 'accounts', task.id)).status.state, 'canceled')
  console.log('Delegated an A2A task and confirmed cancellation.')

  json('migration.json', {
    provider: 'accounts',
    consumers: { payments: { checkout: './payments', edits: [
      { file: 'client.js', from: '/v1/accounts', to: '/v2/accounts', count: 1 },
    ] } },
  })
  const migrate = (...flags) => run('accounts', 'org', 'migrate', 'migration.json', ...flags)
  await migrate()
  assert.equal(readFileSync(client, 'utf8'), original)
  await migrate('--apply')
  assert.equal(readFileSync(client, 'utf8'), original.replace('v1', 'v2'))
  await migrate('--rollback')
  assert.equal(readFileSync(client, 'utf8'), original)
  console.log('Planned, applied and rolled back the payments client migration.')
}

try {
  await bank()
} finally {
  await Promise.all(servers.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'close')
    child.kill()
    await closed
  }))
  rmSync(cwd, { recursive: true, force: true })
}
