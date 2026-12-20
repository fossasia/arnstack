import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { registryClient, serveRegistry } from '../bin/connect/registry.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const owner = { id: 'accounts', team: 'Accounts', description: 'private metadata' }
const consumer = { id: 'payments', team: 'Payments', description: 'transfer', consumes: ['accounts'] }
const token = (key, team, scopes) => ({ sha256: hash(key), subject: team + '-ci', team, scopes })

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-'))
  const file = (name, obj) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(obj))
    return path
  }
  const config = {
    port: 0, database: 'registry.db',
    tokens: [token('owner-key', 'Accounts', ['read', 'write', 'audit']),
      token('consumer-key', 'Payments', ['read', 'write', 'check']),
      token('reader-key', 'Accounts', ['read'])],
    sso: { proxySha256: hash('proxy-key'), users: [{ subject: 'alice', team: 'Accounts', scopes: ['read'] }] },
  }
  let server
  const stop = () => new Promise(resolve => server ? server.close(resolve) : resolve())
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })
  async function start() {
    await stop()
    server = await serveRegistry(file('config.json', config))
    const url = 'http://127.0.0.1:' + server.address().port
    return { url, a: registryClient(url, 'owner-key'), b: registryClient(url, 'consumer-key') }
  }
  return { config, start, manifest: data => file('manifest.json', data) }
}

test('authenticated ownership, tombstones, visibility, explicit policy and strict publishing persist across restart', async t => {
  const { config, start, manifest } = fixture(t)
  let { a, b, url } = await start()
  await assert.rejects(registryClient(url, 'unknown-key').list(), /401/)
  await assert.rejects(registryClient(url, 'reader-key').publish(manifest(owner)), /403/)
  await assert.rejects(b.publish(manifest(owner)), /403/)
  const entry = await a.publish(manifest(owner))
  assert.deepEqual(entry, { ...owner, capabilities: [], consumes: [], policies: [], examples: [] })
  assert.deepEqual(await b.list(), [])
  await assert.rejects(b.publish(manifest({ ...owner, team: 'Payments' })), /403/)
  await assert.rejects(b.remove('accounts'), /403/)
  await b.publish(manifest(consumer))
  assert.deepEqual(await b.check('payments', 'accounts'), { allowed: false })
  config.strict = true
  config.grants = [{ from: 'Accounts', to: 'Payments', services: ['accounts'] }]
  ;({ a, b } = await start())
  assert.deepEqual((await b.list()).map(it => it.id), ['accounts', 'payments'])
  assert.deepEqual(await b.check('payments', 'accounts'), { allowed: false })
  await assert.rejects(b.publish(manifest(consumer)), /403/)
  config.allow = [{ consumer: 'payments', provider: 'accounts', consumerTeam: 'Payments', providerTeam: 'Accounts' }]
  ;({ a, b } = await start())
  await b.publish(manifest(consumer))
  assert.deepEqual(await b.check('payments', 'accounts'), { allowed: true })
  assert.deepEqual(await b.check('accounts', 'payments'), { allowed: false })
  await assert.rejects(b.audit(), /403/)
  assert.equal(await a.remove('accounts'), true)
  assert.equal(await a.remove('accounts'), false)
  await assert.rejects(b.publish(manifest({ ...owner, team: 'Payments' })), /403/)
  assert.deepEqual(await b.check('payments', 'accounts'), { allowed: false })
  const records = await a.audit()
  assert.ok(records.some(it => it.status === 401 && it.subject === null))
  assert.ok(records.some(it => it.action === 'check' && it.allowed === 1))
  assert.ok(records.some(it => it.action === 'publish' && it.status === 403))
  assert.doesNotMatch(JSON.stringify(records), /-key|private metadata|transfer/)
})

test('SSO requires a trusted proxy and mapped subject, independent of bearer auth', async t => {
  const { start, manifest } = fixture(t)
  const { a, url } = await start()
  await a.publish(manifest(owner))
  const headers = { 'x-arnstack-subject': 'alice', 'x-arnstack-proxy': 'proxy-key' }
  const get = h => fetch(url + '/services', { headers: h })
  assert.deepEqual(await (await get(headers)).json(), await a.list())
  for (const h of [{ 'x-arnstack-subject': 'alice' }, { ...headers, 'x-arnstack-proxy': 'owner-key' },
    { ...headers, authorization: 'Bearer owner-key' }, { ...headers, 'x-arnstack-subject': 'bob' }])
    assert.equal((await get(h)).status, 401)
  const post = body => fetch(url + '/services', { method: 'POST', headers: { authorization: 'Bearer owner-key' }, body })
  assert.equal((await post('x'.repeat(300000))).status, 413)
  assert.equal((await post(JSON.stringify({ ...owner, secret: 'never-log' }))).status, 400)
  assert.doesNotMatch(JSON.stringify(await a.audit()), /never-log|proxy-key/)
})

test('rejects unsafe transport and invalid policy configuration', async t => {
  for (const url of ['http://example.org', 'https://u:p@example.org', 'https://example.org?q=1', 'https://example.org#'])
    assert.throws(() => registryClient(url, 'key'), /HTTPS/)
  const { config, start } = fixture(t)
  config.strict = 'false'
  await assert.rejects(start(), /Invalid registry/)
  config.strict = false
  config.sso.proxySha256 = config.tokens[0].sha256
  await assert.rejects(start(), /Invalid registry/)
})
