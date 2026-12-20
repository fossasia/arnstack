import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { codekbSearch, indexServices, syncServices } from '../bin/connect/indexer.mjs'
import { publish, list } from '../bin/connect/catalog.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return (name, data) => {
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
    return file
  }
}

const accounts = { id: 'accounts', team: 'Core', description: 'Balances' }

test('index links declared SDK and HTTP consumers with evidence and safe schema clues', async t => {
  const save = fixture(t)
  save('accounts/connect.json', accounts)
  save('accounts/openapi.yaml', 'openapi: 3.0.0\npaths:\n  /accounts/{id}:\n    get: {}')
  save('accounts/db.sql', "CREATE TABLE balances (id INT DEFAULT 'PRIVATE');")
  save('client/package.json', { name: 'mobile', description: 'App', dependencies: { '@team/sdk': 'PRIVATE' } })
  save('client/src/app.ts', "import { read } from '@team/sdk'\nfetch('/accounts/PRIVATE?token=PRIVATE')")
  save('client/secrets.ts', "fetch('/accounts/1')")
  save('client/.env', 'PRIVATE')
  symlinkSync(save('external.ts', "fetch('/accounts/1')"), join(dirname(save('client/x', '')), 'link.ts'))
  const file = save('org.json', { repositories: [{ path: 'client', team: 'Apps' }, { path: 'accounts', packages: ['@team/sdk'] }] })
  const result = await indexServices(file)
  assert.deepEqual(result.entries[0].consumes, ['accounts'])
  assert.deepEqual(result.entries[1].capabilities, ['GET /accounts/{id}'])
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http'), [
    { id: 'mobile', kind: 'http', file: 'src/app.ts', line: 2, target: 'accounts', route: '/accounts/{id}' },
  ])
  assert.equal(result.evidence.filter(e => e.kind === 'sdk').length, 2)
  assert.ok(result.evidence.some(e => e.kind === 'schema' && e.name === 'balances'))
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  await assert.rejects(indexServices(save('bad.json', { repositories: [{ path: 'client', manifest: '../accounts/connect.json' }] })), /Unsafe/)
})

test('repeat sync updates its own files and respects duplicate ownership', async t => {
  const save = fixture(t)
  save('accounts/connect.json', accounts)
  const file = save('org.json', { repositories: [{ path: 'accounts' }] })
  const dir = join(dirname(file), 'catalog')
  const sync = () => syncServices(file, (_, path) => publish(dir, path))
  await sync()
  save('accounts/connect.json', { ...accounts, description: 'Updated' })
  const { entries } = await sync()
  assert.deepEqual(list(dir), entries)
  assert.equal(entries[0].description, 'Updated')
  const other = save('other.json', { repositories: [{ path: 'accounts' }] })
  await assert.rejects(syncServices(other, (_, path) => publish(dir, path)), /Duplicate/)
  save('org.json', { repositories: [{ path: 'accounts' }, { path: 'accounts' }] })
  await assert.rejects(sync(), /Duplicate/)
  assert.deepEqual(list(dir), entries)
})

test('Kong and AWS exports ignore credentials and ambiguous routes', async t => {
  const save = fixture(t)
  save('kong.yaml', 'services:\n  - name: edge\n    routes:\n      - paths: [/shared]\n    password: PRIVATE')
  save('aws.json', { Items: [{ RouteKey: 'GET /shared' }, { RouteKey: 'POST /checkout' }] })
  save('client/a.py', 'requests.get("/shared")\nrequests.post("/checkout")')
  const result = await indexServices(save('org.json', {
    repositories: [{ path: 'client', ...accounts }],
    gateways: [{ type: 'kong', team: 'Edge', file: 'kong.yaml' }, { type: 'aws', id: 'payments', team: 'Core', file: 'aws.json' }],
  }))
  assert.deepEqual(result.entries[0].consumes, ['payments'])
  assert.deepEqual(result.entries[1].capabilities, ['ANY /shared'])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
})

test('live Kong pagination and CodeKB Streamable HTTP session and projection', async t => {
  const save = fixture(t)
  const seen = []
  const server = createServer(async (req, res) => {
    seen.push(req.url)
    if (req.url === '/services') return res.end(JSON.stringify({ data: [], offset: 'more', next: 'https://invalid.example' }))
    if (req.url === '/services?offset=more') return res.end(JSON.stringify({ data: [{ id: '123', name: 'edge' }] }))
    if (req.url === '/services/123/routes') return res.end(JSON.stringify({ data: [{ paths: ['/live'] }] }))
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, method, params } = JSON.parse(body)
    if (method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'session')
      return res.end(JSON.stringify({ id, result: { protocolVersion: params.protocolVersion } }))
    }
    assert.equal(req.headers['mcp-session-id'], 'session')
    if (method === 'notifications/initialized') return res.writeHead(202).end()
    assert.deepEqual(params, { name: 'search_components', arguments: { pattern: 'core::Pay*', raw_output: true } })
    const text = JSON.stringify([{ name: 'Payment', type: 'class', source: 'PRIVATE' }])
    res.setHeader('content-type', 'text/event-stream')
    res.end('data: ' + JSON.stringify({ id, result: { content: [{ type: 'text', text }] } }) + '\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const file = save('org.json', { gateways: [{ type: 'kong', team: 'Edge', url }], codekb: { url: url + '/mcp/mcp', space: 'core' } })
  assert.deepEqual((await indexServices(file)).entries[0].capabilities, ['ANY /live'])
  const result = await codekbSearch(file, 'Pay*')
  assert.equal(result[0].name, 'Payment')
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  assert.equal(seen.length, 6)
  await assert.rejects(codekbSearch(file, 'other::Pay*'), /unqualified/)
})

test('manifest-only contracts and database imports with a simulated live AWS CLI', async t => {
  const save = fixture(t)
  save('accounts/arnstack.service.json', { ...accounts, contract: 'GET /accounts/{id} returns balance' })
  save('client/app.ts', "import pg from 'pg'\nfetch('/accounts/1')\naxios.post('/pay')")
  const file = save('org.json', {
    repositories: [{ path: 'accounts' }, { path: 'client', ...accounts, id: 'client' }],
    gateways: [{ type: 'aws', team: 'Edge', id: 'edge', apiId: 'abc123' }],
  })
  const cli = save('aws', `#!/bin/sh
[ "$*" = 'apigatewayv2 get-routes --api-id abc123 --output json --no-cli-pager' ] || exit 1
echo '{"Items":[{"RouteKey":"POST /pay"}]}'
`)
  chmodSync(cli, 0o700)
  const original = process.env.PATH
  process.env.PATH = dirname(cli)
  t.after(() => { process.env.PATH = original })
  const result = await indexServices(file)
  assert.deepEqual(result.entries[1].consumes, ['accounts', 'edge'])
  assert.ok(result.evidence.some(e => e.kind === 'database' && e.engine === 'pg'))
})

test('duplicate YAML keys fail before the first publication without leaking input', async t => {
  const save = fixture(t)
  save('accounts/connect.json', accounts)
  save('client/service.yaml', 'id: client\nteam: Core\nteam: PRIVATE\ndescription: Client')
  const config = save('org.yaml', 'repositories:\n  - path: accounts\n  - path: client\n    manifest: service.yaml')
  const published = []
  await assert.rejects(syncServices(config, entry => published.push(entry)), { message: 'Invalid inventory document' })
  assert.deepEqual(published, [])
})

test('consumer-first inventory syncs inferred dependencies into an empty strict registry', async t => {
  const { createHash } = await import('node:crypto')
  const { registryClient, serveRegistry } = await import('../bin/connect/registry.mjs')
  const save = fixture(t)
  save('accounts/connect.json', { ...accounts, contract: 'GET /balances' })
  save('client/app.ts', "fetch('/balances')")
  const file = save('org.json', { repositories: [{ path: 'client', ...accounts, id: 'client' }, { path: 'accounts' }] })
  const server = await serveRegistry(save('registry.json', {
    database: 'registry.db', port: 0, strict: true,
    tokens: [{ subject: 'ci', team: 'Core', scopes: ['read', 'write'], sha256: createHash('sha256').update('key').digest('hex') }],
    allow: [{ consumer: 'client', consumerTeam: 'Core', provider: 'accounts', providerTeam: 'Core' }],
  }))
  try {
    const client = registryClient('http://127.0.0.1:' + server.address().port, 'key')
    const result = await syncServices(file, (_, path) => client.publish(path))
    assert.deepEqual(result.entries.map(entry => entry.id), ['client', 'accounts'])
    assert.deepEqual((await client.list()).find(entry => entry.id === 'client').consumes, ['accounts'])
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('cyclic dependencies publish once in deterministic order and retain external dependencies', async t => {
  const save = fixture(t)
  save('a/connect.json', { ...accounts, id: 'a', consumes: ['b', 'external'] })
  save('b/connect.json', { ...accounts, id: 'b', consumes: ['a'] })
  const file = save('org.json', { repositories: [{ path: 'a' }, { path: 'b' }] })
  const published = []
  await syncServices(file, entry => published.push([entry.id, entry.consumes]))
  assert.deepEqual(published, [['b', ['a']], ['a', ['b', 'external']]])
})

test('OpenAPI server paths, fetch methods and greedy AWS routes distinguish providers', async t => {
  const save = fixture(t)
  save('accounts/openapi.json', {
    servers: [{ url: 'https://bank.example/{version}/', variables: { version: { default: 'v1' } } }],
    paths: { 'x-info': null, '/accounts': { post: {} } },
  })
  save('aws.json', { Items: [{ RouteKey: 'GET /v1/accounts' }, { RouteKey: 'GET /files/{proxy+}' }] })
  save('client/a.js', "fetch('/v1/accounts', {method:'POST'})\nfetch('/files/a/b')")
  const result = await indexServices(save('org.json', {
    repositories: [{ path: 'accounts', ...accounts }, { path: 'client', ...accounts, id: 'app' }],
    gateways: [{ type: 'aws', id: 'edge', team: 'Core', file: 'aws.json' }],
  }))
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => e.target), ['accounts', 'edge'])
})

test('RFC 3986 path characters in OpenAPI, gateway and contract routes index and match', async t => {
  const save = fixture(t)
  save('odata/openapi.json', { paths: { '/$batch': { post: {} }, "/Products('{key}')": { get: {} }, '/a;v=1/~x,y!*&=': { get: {} } } })
  save('users/connect.json', { ...accounts, id: 'users', contract: 'GET /users/@me returns the caller.\nPOST /bad"quote' })
  save('kong.yaml', 'services:\n  - name: edge\n    routes:\n      - paths: [/legacy/\\d+, /ok/(v1)]')
  save('client/a.ts', "fetch('/$batch', { method: 'POST' })\nfetch('/users/%40me')\nfetch(\"/Products('7')\")")
  const result = await indexServices(save('org.json', {
    repositories: [{ path: 'odata', ...accounts, id: 'odata' }, { path: 'users' }, { path: 'client', ...accounts, id: 'client' }],
    gateways: [{ type: 'kong', team: 'Edge', file: 'kong.yaml' }],
  }))
  assert.deepEqual(result.entries[0].capabilities, ["GET /Products('{key}')", 'GET /a;v=1/~x,y!*&=', 'POST /$batch'])
  assert.deepEqual(result.entries.find(e => e.id === 'edge').capabilities, ['ANY /ok/(v1)'])
  assert.deepEqual(result.entries.find(e => e.id === 'client').consumes, ['odata', 'users'])
  // Each call resolves on its own, including a parameter embedded inside a segment.
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => [e.line, e.target, e.route]), [
    [1, 'odata', '/$batch'], [2, 'users', '/users/@me'], [3, 'odata', "/Products('{key}')"],
  ])
  for (const path of ['/a b', '/a"b', '/a\\b', '/a?b', '/a#b', '/a\u0000', '/%zz', '/a\u00e9']) {
    save('bad/openapi.json', { paths: { [path]: { get: {} } } })
    await assert.rejects(indexServices(save('bad.json', { repositories: [{ path: 'bad', ...accounts }] })), /Invalid inventory route/, path)
  }
})

test('inventory tokens with header-breaking characters fail without echoing the value', async t => {
  const save = fixture(t)
  const file = save('org.json', {
    codekb: { url: 'http://127.0.0.1:9/mcp', space: 'core', tokenEnv: 'CONNECT_TEST_TOKEN' },
    gateways: [{ type: 'kong', team: 'Edge', url: 'http://127.0.0.1:9', tokenEnv: 'CONNECT_TEST_TOKEN' }],
  })
  t.after(() => { delete process.env.CONNECT_TEST_TOKEN })
  for (const value of ['PRIVATE\r\nX-Injected: 1', 'PRIVATE\nx', 'PRIVATE\t', 'PRIVATE\u007f', 'PRIVATE \u00e9', 'PRIVATE\u2028']) {
    process.env.CONNECT_TEST_TOKEN = value
    for (const run of [() => codekbSearch(file, 'Pay*'), () => indexServices(file)]) {
      await assert.rejects(run(), error => {
        assert.equal(error.message, 'Invalid inventory token in CONNECT_TEST_TOKEN')
        return true
      })
    }
  }
})

test('fetch options without a method default to GET and unknown methods stay ambiguous', async t => {
  const save = fixture(t)
  save('getter/connect.json', { ...accounts, id: 'getter', contract: 'GET /x' })
  save('poster/connect.json', { ...accounts, id: 'poster', contract: 'POST /x' })
  save('client/a.js', [
    "fetch('/x', {})", "fetch('/x', { headers: { accept: 'json' } })", "fetch('/x', options)",
    "fetch('/x', { method: verb })", "fetch('/x', { ...options })", "fetch('/x', { headers: { method: 'POST' } })",
    "fetch(`/x`, { method: 'post' })", "fetch('/x', {", "fetch('/x', { method })",
  ].join('\n'))
  const result = await indexServices(save('org.json', {
    repositories: [{ path: 'getter' }, { path: 'poster' }, { path: 'client', ...accounts, id: 'client' }],
  }))
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => [e.line, e.target]),
    [[1, 'getter'], [2, 'getter'], [6, 'getter'], [7, 'poster']])
})

test('HTTP calls built from a base URL in JS and Python match templated routes', async t => {
  const save = fixture(t)
  save('accounts/connect.json', { ...accounts, contract: 'GET /v1/accounts/{id}\nPOST /v1/transfers\nGET /health\nGET /v1/users/:user' })
  save('payments/connect.json', { ...accounts, id: 'payments', contract: 'GET /v1/payments/{id}\nGET /health' })
  save('client/a.ts', [
    'fetch(`${ACCOUNTS_URL}/v1/accounts/${id}`)', 'axios.get(`${base}/v1/payments/${p.id}?expand=1`)',
    'got(`${base}/v1/accounts/${id}`)', 'ky.post(`${base}/v1/transfers`, { json })', 'fetch(`${base}/health`)',
    'config.get("key")', 'fetch(`${base}/v1/accounts`)', "fetch('${base}/v1/accounts/1')", 'got.post(`${base}/v1/transfers`)',
    "ky(`${base}/v1/accounts/${id}`, { method: 'DELETE' })", 'fetch(`http://${HOST}:8080/v1/payments/${id}`)',
    'fetch(`${base}/v1/${kind}/1`)', 'got(`${base}/v1/users/${user}`, { headers })',
  ].join('\n'))
  save('client/b.py', [
    'requests.get(f"{BASE}/v1/accounts/{account_id}")', "httpx.post(f'{self.base_url}/v1/transfers', json=body)",
    "session.get(rf'{BASE}/v1/payments/{pid}')", 'requests.get("{BASE}/v1/accounts/1")', 'config.get("key")',
    'settings.get(key, "/v1/accounts/1")', 'requests.get(F"{BASE}/v1/payments/{pid}?q={q}")', 'requests.get(f"{BASE}/health")',
    'cache.get(f"{prefix}:{key}")', "requests.get(f'http://{HOST}/v1/accounts/{a}')",
  ].join('\n'))
  const result = await indexServices(save('org.json', {
    repositories: [{ path: 'accounts' }, { path: 'payments' }, { path: 'client', ...accounts, id: 'client' }],
  }))
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => [e.file, e.line, e.target]), [
    ['a.ts', 1, 'accounts'], ['a.ts', 2, 'payments'], ['a.ts', 3, 'accounts'], ['a.ts', 4, 'accounts'],
    ['a.ts', 9, 'accounts'], ['a.ts', 11, 'payments'], ['a.ts', 13, 'accounts'],
    ['b.py', 1, 'accounts'], ['b.py', 2, 'accounts'], ['b.py', 3, 'payments'], ['b.py', 7, 'payments'], ['b.py', 10, 'accounts'],
  ])
})

test('a stale sync lock fails with its path and recovery step and is kept', async t => {
  const save = fixture(t)
  save('accounts/connect.json', accounts)
  const file = save('org.json', { repositories: [{ path: 'accounts' }] })
  const lock = join(realpathSync(file) + '.index', '.lock')
  mkdirSync(lock, { recursive: true })
  const published = []
  await assert.rejects(syncServices(file, entry => published.push(entry)), error => {
    assert.equal(error.message, `Sync lock ${lock} exists. If no sync is running for this inventory, remove it with rmdir and retry.`)
    return true
  })
  assert.ok(lstatSync(lock).isDirectory())
  assert.deepEqual(published, [])
})

test('unterminated template literals are scanned in linear time', { timeout: 5000 }, async t => {
  const save = fixture(t)
  save('accounts/connect.json', { ...accounts, contract: 'GET /x/{id}\nPOST /y/{id}' })
  save('client/a.js', 'fetch(`/x/1 ' + '${a}'.repeat(40) + "\nfetch('/y/${a}', { method: 'POST' })")
  const result = await indexServices(save('org.json', { repositories: [{ path: 'accounts' }, { path: 'client', ...accounts, id: 'client' }] }))
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => [e.line, e.route]), [[1, '/x/{id}'], [2, '/y/{id}']])
})

test('known contract routes resolve across teams without claiming third party URLs', async t => {
  const save = fixture(t)
  save('client/app.ts', 'fetch("/balances/1")\nfetch("https://external.example/balances/2")')
  const config = save('org.json', { repositories: [{ path: 'client', ...accounts, id: 'client' }] })
  const result = await indexServices(config, { known: [{ ...accounts, contract: 'GET /balances/{id} returns amount' }] })
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => e.line), [1])
  assert.deepEqual(result.entries[0].consumes, ['accounts'])
})

test('calls to internal domains resolve while third party hosts stay unclaimed', async t => {
  const save = fixture(t)
  save('client/app.ts', [
    'fetch("https://accounts.bank.example/balances/1")', 'fetch("http://accounts.svc.cluster.local:8080/balances/2")',
    'fetch("https://ledger.corp.internal/balances/3")', 'fetch("http://10.2.0.7:8080/balances/4")',
    'fetch("https://api.payments-vendor.com/balances/5")', 'fetch("https://bank.example.evil.com/balances/6")',
    'fetch("http://8.8.8.8/balances/7")', 'fetch("https://BANK.EXAMPLE./balances/8")',
  ].join('\n'))
  const known = [{ ...accounts, contract: 'GET /balances/{id} returns amount' }]
  const config = save('org.json', { internalHosts: ['bank.example'], repositories: [{ path: 'client', ...accounts, id: 'client' }] })
  const result = await indexServices(config, { known })
  assert.deepEqual(result.evidence.filter(e => e.kind === 'http').map(e => e.line), [1, 2, 3, 4, 8])
  assert.deepEqual(result.entries[0].consumes, ['accounts'])
  // Without the setting the org's own public domain is treated like any third party.
  const plain = await indexServices(save('plain.json', { repositories: [{ path: 'client', ...accounts, id: 'client' }] }), { known })
  assert.deepEqual(plain.evidence.filter(e => e.kind === 'http').map(e => e.line), [2, 3, 4])
  for (const internalHosts of ['bank.example', ['https://bank.example'], ['bank example'], [7]])
    await assert.rejects(indexServices(save('bad.json', { internalHosts, repositories: [{ path: 'client', ...accounts, id: 'client' }] })),
      /Expected internalHosts to list domain names/)
})
