import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { startDemo } from '../docs/connect-demo.mjs'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/arnstack.mjs', import.meta.url))
const example = id => new URL('../docs/connect/' + id + '.json', import.meta.url)
const ids = entries => entries.map(entry => entry.id)

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'connect-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const catalog = join(root, 'shared')
  const environment = { PATH: process.env.PATH, ARNSTACK_CATALOG: catalog }
  function run(args, { cwd = root, env = catalog, input, error, status = 0 } = {}) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd, input, encoding: 'utf8', env: { ...environment, ARNSTACK_CATALOG: env },
    })
    assert.doesNotMatch(result.stdout + result.stderr, /cli-test-(agent|registry)-key/)
    if (error) {
      assert.equal(result.status, 1)
      assert.match(result.stderr, error)
      assert.equal(result.stdout, '')
      return
    }
    assert.equal(result.status, status, result.stderr)
    return JSON.parse(result.stdout)
  }
  function start(args) {
    const child = spawn(process.execPath, [cli, ...args], { cwd: root, env: environment })
    t.after(() => child.kill())
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    return async message => {
      if (message) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
      if (message && message.id === undefined) return
      const { value } = await lines.next()
      return JSON.parse(value)
    }
  }
  return { root, catalog, run, start, environment }
}

test('Connect requires opt-in and never overwrites or auto-publishes a manifest', t => {
  const { root, catalog, run } = fixture(t)
  for (const env of ['', 'relative']) run(['org', 'init'], { env, error: /absolute/ })
  const result = run(['org', 'init', '--catalog', catalog], { env: '' })
  const path = join(root, result.created)
  assert.equal(JSON.parse(readFileSync(path)).id, 'example-service')
  writeFileSync(path, 'keep')
  run(['org', 'init'], { error: /EEXIST/ })
  assert.equal(readFileSync(path, 'utf8'), 'keep')
  assert.deepEqual(run(['org', 'list']), [])
})

test('banking repositories share snapshots through CLI and MCP', t => {
  const { root, run } = fixture(t)
  for (const id of ['mobile', 'payments', 'accounts']) {
    const cwd = join(root, id)
    mkdirSync(cwd)
    copyFileSync(example(id), join(cwd, 'arnstack.service.json'))
    assert.equal(run(['org', 'publish'], { cwd }).id, id)
  }
  assert.deepEqual(ids(run(['org', 'search', 'balance INR'])), ['accounts'])
  assert.deepEqual(ids(run(['org', 'impact', 'accounts'])), ['payments', 'mobile'])
  assert.deepEqual(ids(run(['agent', 'discover'])), ['accounts'])
  assert.deepEqual(run(['agent', 'discover', 'unrelated']), [])
  run(['agent', 'ask', 'accounts', 'Which units?'], { error: /URL/ })
  run(['agent', 'ask', 'accounts', 'Which units?', '--url', 'https://example.org'], { error: /URL/ })
  const input = [
    { id: 1, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/call', params: { name: 'impact', arguments: { id: 'accounts' } } },
  ].map(message => JSON.stringify({ jsonrpc: '2.0', ...message })).join('\n')
  const child = spawnSync(process.execPath, [cli, 'org', 'mcp', '--catalog', join(root, 'shared')], {
    cwd: root, input, encoding: 'utf8', env: {},
  })
  assert.equal(child.status, 0, child.stderr)
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(replies.length, 2)
  assert.deepEqual(ids(JSON.parse(replies[1].result.content[0].text)), ['payments', 'mobile'])
  run(['org', 'remove', 'payments', 'accounts'], { error: /Invalid arguments/ })
  assert.deepEqual(run(['org', 'remove', 'payments']), { id: 'payments', removed: true })
  assert.deepEqual(run(['org', 'impact', 'accounts']), [])
  assert.equal(run(['org', 'publish', fileURLToPath(example('payments'))]).id, 'payments')
})

test('agent ask returns the approved A2A result as JSON', async t => {
  const server = startDemo(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const { root, catalog, run } = fixture(t)
  const agent = 'http://127.0.0.1:' + server.address().port + '/a2a'
  const accounts = JSON.parse(readFileSync(example('accounts')))
  writeFileSync(join(root, 'arnstack.service.json'), JSON.stringify({ ...accounts, agent }))
  run(['org', 'publish'])
  const { stdout } = await promisify(execFile)(process.execPath, [
    cli, 'agent', 'ask', 'accounts', 'What is the contract?', '--url', agent, '--catalog', catalog,
  ], { cwd: root })
  const message = JSON.parse(stdout)
  assert.equal(message.kind, 'message')
  assert.ok(message.parts[0].text.includes(accounts.contract))
})

test('authorized inventory preview, sync, duplicate hints and reversible migration', t => {
  const { run, root, environment } = fixture(t)
  const repositories = ['accounts', 'payments'].map(id => {
    mkdirSync(join(root, id))
    copyFileSync(example(id), join(root, id, 'arnstack.service.json'))
    return { path: id }
  })
  writeFileSync(join(root, 'inventory.json'), JSON.stringify({ repositories }))
  assert.deepEqual(ids(run(['org', 'index', 'inventory.json']).entries), ['accounts', 'payments'])
  assert.deepEqual(run(['org', 'list']), [])
  run(['org', 'sync', 'inventory.json'])
  run(['org', 'sync', 'inventory.json'])
  writeFileSync(join(root, 'other.json'), JSON.stringify({
    id: 'second', team: 'test', description: 'Other service',
    capabilities: ['read  account balance', 'GET /v1/accounts/:account/balance'],
  }))
  run(['org', 'publish', 'other.json'])
  const hints = run(['org', 'duplicates'])
  assert.equal(hints.length, 2)
  for (const hint of hints) assert.deepEqual(hint.services, ['accounts', 'second'])
  const file = join(root, 'payments', 'client.js')
  writeFileSync(file, '/v1/accounts')
  writeFileSync(join(root, 'change.json'), JSON.stringify({
    provider: 'accounts', consumers: { payments: { checkout: 'payments', edits: [
      { file: 'client.js', from: '/v1/accounts', to: '/v2/accounts', count: 1 },
    ] } },
  }))
  const migrate = ['org', 'migrate', 'change.json']
  run([...migrate, '--apply', '--rollback'], { error: /Conflicting/ })
  for (const mode of ['plan', 'apply', 'rollback']) {
    if (mode === 'rollback') environment.ARNSTACK_REGISTRY = 'invalid'
    assert.equal(run(mode === 'plan' ? migrate : [...migrate, '--' + mode]).mode, mode)
    assert.equal(readFileSync(file, 'utf8'), mode === 'apply' ? '/v2/accounts' : '/v1/accounts')
  }
})

test('agent auth is explicit for serving, registration and the task lifecycle', async t => {
  const { run, start, environment, catalog } = fixture(t)
  const serve = ['agent', 'serve', fileURLToPath(example('accounts')), '--port', '0', '--auth']
  run(serve, { error: /ARNSTACK_AGENT_TOKEN/ })
  environment.ARNSTACK_AGENT_TOKEN = 'cli-test-agent-key'
  const { url } = await start(serve)()
  const register = ['agent', 'register', 'bank', 'Core Banking', '--url', url]
  run(register, { error: /401/ })
  for (let i = 0; i < 2; i++) assert.equal(run([...register, '--auth']).agent, url)
  const lock = join(catalog, 'agents', 'bank.json.lock')
  mkdirSync(lock)
  run([...register, '--auth'], { error: /Agent bank is locked at .*bank\.json\.lock\. If no registration is running, remove it with rmdir/ })
  rmdirSync(lock)
  const call = (action, text) => run(['agent', action, 'bank', text, '--url', url, '--auth'])
  assert.equal(call('ask', 'units').kind, 'message')
  const task = call('delegate', 'balance')
  assert.equal(task.status.state, 'submitted')
  assert.equal(call('cancel', task.id).status.state, 'canceled')
  assert.equal(call('status', task.id).status.state, 'canceled')
})

test('registry CLI and MCP use live scoped reads and report denied decisions', async t => {
  const { root, run, start, environment } = fixture(t)
  const key = 'cli-test-registry-key'
  writeFileSync(join(root, 'registry.json'), JSON.stringify({
    database: 'test.db', port: 0, tokens: [{
      team: 'Core Banking', subject: 'test', scopes: ['write', 'check', 'read', 'audit'],
      sha256: createHash('sha256').update(key).digest('hex'),
    }],
  }))
  environment.ARNSTACK_REGISTRY = (await start(['org', 'serve', 'registry.json'])()).url
  environment.ARNSTACK_REGISTRY_TOKEN = key
  const kb = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, method, params } = JSON.parse(body)
    if (method === 'initialize') return res.end(JSON.stringify({ id, result: { protocolVersion: params.protocolVersion } }))
    if (method === 'notifications/initialized') return res.writeHead(202).end()
    const text = JSON.stringify([{ name: params.arguments.pattern, source: 'private' }])
    res.end(JSON.stringify({ id, result: { content: [{ type: 'text', text }] } }))
  })
  kb.listen(0, '127.0.0.1')
  await once(kb, 'listening')
  t.after(() => kb.close())
  const url = 'http://127.0.0.1:' + kb.address().port
  writeFileSync(join(root, 'inventory.json'), JSON.stringify({ codekb: { url, space: 'core' } }))
  const { stdout } = await promisify(execFile)(process.execPath, [
    cli, 'org', 'codekb', 'inventory.json', 'Pay*',
  ], { cwd: root, env: {} })
  assert.deepEqual(JSON.parse(stdout), [{ name: 'core::Pay*' }])
  const rpc = start(['org', 'mcp', '--config', 'inventory.json'])
  await rpc({ id: 1, method: 'initialize', params: {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
  } })
  await rpc({ method: 'notifications/initialized' })
  const { result } = await rpc({ method: 'tools/list', id: 2 })
  assert.deepEqual(result.tools.map(tool => tool.name).sort(),
    ['codekb', 'discover', 'drift', 'duplicates', 'impact', 'policy', 'search'])
  async function lookup(name, args) {
    const reply = await rpc({ method: 'tools/call', id: 3, params: { name, arguments: args } })
    return JSON.parse(reply.result.content[0].text)
  }
  assert.deepEqual(await lookup('codekb', { query: 'Pay*' }), JSON.parse(stdout))
  assert.deepEqual(await lookup('discover', { query: 'balance' }), [])
  const agent = await start(['agent', 'serve', fileURLToPath(example('accounts'))])()
  const register = ['agent', 'register', 'accounts', 'Core Banking', '--url', agent.url]
  const original = { ...JSON.parse(readFileSync(example('accounts'))), consumes: ['risk'] }
  const file = join(root, 'service.json')
  writeFileSync(file, JSON.stringify(original))
  run(['org', 'publish', file])
  run(register, { error: /HTTP 409/ })
  assert.deepEqual(run(['org', 'list']), [original])
  const updated = { ...original, agent: agent.url }
  writeFileSync(file, JSON.stringify(updated))
  run(['org', 'publish', file])
  assert.deepEqual(run(['org', 'list']), [updated])
  assert.deepEqual(ids(await lookup('discover', { query: 'balance' })), ['accounts'])
  const denied = run(['org', 'check', 'accounts', 'payments'], { status: 1 })
  assert.deepEqual(denied, { allowed: false })
  assert.deepEqual(await lookup('policy', { consumer: 'accounts', provider: 'payments' }), denied)
  assert.ok(run(['org', 'audit']).some(item => item.action === 'check'))
  assert.equal(run(['org', 'remove', 'accounts']).removed, true)
  assert.deepEqual(await lookup('discover', { query: 'balance' }), [])
  run(register, { error: /HTTP 409/ })
  run(['agent', 'register', 'bank', 'Core Banking', '--url', agent.url])
  assert.deepEqual(ids(await lookup('discover', { query: 'balance' })), ['bank'])
})

test('duplicate hints group RFC 3986 routes from capabilities and contract prose', t => {
  const { run, root } = fixture(t)
  const service = (id, data) => {
    writeFileSync(join(root, id + '.json'), JSON.stringify({ id, team: 'test', description: id, ...data }))
    run(['org', 'publish', id + '.json'])
  }
  service('odata', { capabilities: ['POST /$batch', "GET /Products('{key}')"] })
  service('users', { contract: "POST /$batch, then\nGET /Products('{id}')." })
  service('other', { capabilities: ['GET /a?b', 'GET /a"b'] })
  // Exact capability routes keep trailing path characters; only contract prose drops punctuation.
  service('bang', { capabilities: ['GET /ping!'] })
  service('plain', { capabilities: ['GET /ping'], contract: 'GET /status.' })
  service('status', { capabilities: ['GET /status'] })
  assert.deepEqual(run(['org', 'duplicates']).map(hint => hint.hint).sort(),
    ["endpoint GET /Products('{}')", 'endpoint GET /status', 'endpoint POST /$batch'])
})
