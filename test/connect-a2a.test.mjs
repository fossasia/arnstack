import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { cancelTask, delegate, registerCard, serveAgent, taskStatus } from '../bin/connect/a2a.mjs'
import { ask } from '../bin/connect/protocols.mjs'

const service = {
  id: 'accounts', team: 'Finance', description: 'Read balances', capabilities: ['balance'],
  examples: ['USD 1.23'], policies: ['Never log account IDs'], contract: 'amountMinor in cents',
}

test('authenticated agent advertises skills and serves approved guidance and tasks', async t => {
  const token = 'local-test-only'
  const server = await serveAgent(service, { token })
  t.after(() => server.close())
  const url = server.agentUrl
  const source = { id: 'bank', team: 'Trusted team', url }
  await assert.rejects(registerCard(source), /401/)
  const entry = await registerCard({ ...source, token })
  assert.deepEqual(entry, {
    id: source.id, team: source.team, description: service.description, version: '1.0.0',
    capabilities: service.capabilities, examples: service.examples, consumes: [], policies: [], agent: url,
  })
  await assert.rejects(ask(entry, 'balance', url, 'wrong'), /401/)
  const answer = await ask(entry, 'balance', url, token)
  assert.match(answer.parts[0].text, /Never log account IDs/)
  assert.match(answer.parts[0].text, /amountMinor in cents/)
  await assert.rejects(delegate(entry, 'balance', url + '/', token), /exact/)
  await assert.rejects(delegate(entry, ' ', url, token), /nonempty/)
  const first = await delegate(entry, 'balance', url, token)
  assert.equal(first.status.state, 'submitted')
  const second = await delegate(entry, 'balance', url, token)
  await assert.rejects(cancelTask(entry, '', url, token), /explicit task/)
  await assert.rejects(cancelTask(entry, second.id, undefined, token), /exact/)
  await assert.rejects(taskStatus(entry, first.id, url + '/', token), /exact/)
  await assert.rejects(taskStatus(entry, 'unknown', url, token), /-32001/)
  assert.equal((await cancelTask(entry, second.id, url, token)).status.state, 'canceled')
  await delay(3050)
  const done = await taskStatus(entry, first.id, url, token)
  assert.equal(done.status.state, 'completed')
  assert.match(done.artifacts[0].parts[0].text, /USD 1.23/)
  assert.equal((await taskStatus(entry, second.id, url, token)).status.state, 'canceled')
  await assert.rejects(cancelTask(entry, first.id, url, token), /-32002/)
})

test('rejects redirected or substituted cards and mismatched tasks', async t => {
  let card
  const seen = []
  const server = createServer(async (req, res) => {
    seen.push(req.url)
    if (req.method === 'GET') {
      if (!card) return res.writeHead(302, { location: '/other' }).end()
      return res.end(JSON.stringify(card))
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { id } = JSON.parse(body)
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: {
      kind: 'task', id: 'wrong', contextId: 'c', status: { state: 'completed' },
    } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/rpc'
  const read = () => registerCard({ id: 'a', team: 't', url, token: 'test' })
  await assert.rejects(read())
  card = { url: url + '/other' }
  await assert.rejects(read(), /exact/)
  card = { url, protocolVersion: '1.0' }
  await assert.rejects(read(), /Invalid/)
  assert.deepEqual(seen, Array(3).fill('/.well-known/agent-card.json'))
  await assert.rejects(taskStatus({ agent: url }, 'expected', url), /matching/)
})

test('loopback agents accept the Host header clients send for their own port only', async t => {
  const status = (port, host) => new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', path: '/.well-known/agent-card.json', headers: { host } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject).end()
  })
  const server = await serveAgent(service)
  t.after(() => server.close())
  const { port } = server.address()
  assert.equal(await status(port, '127.0.0.1:' + port), 200)
  for (const host of ['127.0.0.1', '127.0.0.1:80', 'localhost:' + port, '127.0.0.1:' + port + '.evil', 'evil.example'])
    assert.equal(await status(port, host), 403, host)
  // Clients omit the default port, so an agent on port 80 sees Host: 127.0.0.1.
  let standard
  try {
    standard = await serveAgent(service, { port: 80 })
  } catch (error) {
    if (!['EACCES', 'EADDRINUSE'].includes(error.code)) throw error
    return t.skip('port 80 unavailable')
  }
  t.after(() => standard.close())
  assert.equal(standard.agentUrl, 'http://127.0.0.1/a2a')
  for (const host of ['127.0.0.1', '127.0.0.1:80']) assert.equal(await status(80, host), 200, host)
  assert.equal(await status(80, '127.0.0.1:8080'), 403)
  const entry = await registerCard({ id: 'bank', team: 'Core', url: standard.agentUrl })
  assert.match((await ask(entry, 'balance', standard.agentUrl)).parts[0].text, /Read balances/)
})
