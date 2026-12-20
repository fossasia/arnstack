import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { ask } from '../bin/connect/protocols.mjs'

test('MCP stdio negotiates, lists only read-only tools and recovers from errors', () => {
  const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
  const call = (id, name, args) => rpc(id, 'tools/call', { name, arguments: args })
  const input = [
    '{', 'null', rpc(0, 'tools/list'),
    rpc(1, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    }),
    rpc(undefined, 'notifications/initialized'), rpc(2, 'tools/list'),
    call(3, 'search', { query: 'foo' }), call(4, 'impact', { id: 'bar' }),
    call('five', 'discover', { query: 'baz' }), call(6, 'constructor', {}),
    call(7, 'impact', { id: 'bar', extra: true }), rpc(8, 'ask'),
    call(9, 'search', { query: 'error' }), rpc(10, 'ping'),
  ].join('\n')
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { serveMcp } from './bin/connect/protocols.mjs'
    await serveMcp({
      search(q) { if (q === 'error') throw Error('private'); return ['search', q] },
      impact: id => ['impact', id], discover: q => ['discover', q],
    })
  `], { input, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  // Lookups may finish after later cheap replies. Match replies by ID.
  const order = [null, null, 0, 1, 2, 3, 4, 'five', 6, 7, 8, 9, 10]
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  assert.deepEqual(replies.map(r => r.id), order)
  assert.deepEqual(replies.filter(r => r.error).map(r => r.error.code),
    [-32700, -32600, -32002, -32602, -32602, -32601])
  assert.equal(replies[3].result.protocolVersion, '2025-11-25')
  const { tools } = replies[4].result
  assert.deepEqual(tools.map(t => t.name), ['search', 'impact', 'discover'])
  assert.ok(tools.every(t => t.annotations.readOnlyHint))
  assert.deepEqual(replies.slice(5, 8).map(r => JSON.parse(r.result.content[0].text)),
    [['search', 'foo'], ['impact', 'bar'], ['discover', 'baz']])
  assert.equal(replies[11].result.isError, true)
  assert.deepEqual(replies[12].result, {})
  assert.ok(!child.stdout.includes('private'))
})

test('A2A sends only the approved question and bounds untrusted replies', async t => {
  const seen = []
  const result = { kind: 'message', role: 'agent', messageId: '1', parts: [{ kind: 'text', text: 'ok' }] }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const request = JSON.parse(body)
    seen.push(request)
    const rpc = { jsonrpc: '2.0', id: request.id }
    switch (req.url) {
      case '/redirect': return res.writeHead(307, { location: '/other' }).end()
      case '/large': return res.end('x'.repeat(1048577))
      case '/bad': return res.end('{}')
      case '/error': return res.end(JSON.stringify({ ...rpc, error: { code: -32603, message: 'private' } }))
      default: res.end(JSON.stringify({ ...rpc, result }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const agent = 'http://127.0.0.1:' + server.address().port
  const send = url => ask({ agent: url, private: 'secret' }, 'question', url)
  await assert.rejects(ask({ agent }, 'question', agent + '/'), /exact/)
  await assert.rejects(ask({ agent }, 'question'), /exact/)
  await assert.rejects(send('http://example.org'), /HTTPS/)
  await assert.rejects(send(agent.replace('//', '//a:b@')), /credentials/)
  await assert.rejects(send(agent + '?token=secret'), /query strings/)
  assert.deepEqual(await send(agent), result)
  const request = seen[0]
  assert.equal(request.method, 'message/send')
  assert.equal(request.jsonrpc, '2.0')
  assert.ok(request.id && request.params.message.messageId)
  assert.deepEqual(request.params.message.parts, [{ kind: 'text', text: 'question' }])
  assert.ok(!JSON.stringify(request).includes('secret'))
  await assert.rejects(send(agent + '/redirect'))
  await assert.rejects(send(agent + '/large'), /1 MiB/)
  await assert.rejects(send(agent + '/bad'), /Invalid/)
  await assert.rejects(send(agent + '/error'), /RPC error -32603$/)
  assert.equal(seen.length, 5)
})

test('A2A checks required fields in messages and tasks before returning them', async t => {
  const message = { kind: 'message', role: 'agent', messageId: 'm', parts: [{ kind: 'text', text: 'ok' }] }
  const task = {
    kind: 'task', id: 't', contextId: 'c', status: { state: 'completed', message },
    history: [{ ...message, role: 'user', messageId: 'u' }],
    artifacts: [{ artifactId: 'a', parts: [{ kind: 'data', data: { ok: true } }] }],
  }
  let result = task
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    res.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(body).id, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const agent = 'http://127.0.0.1:' + server.address().port
  const send = () => ask({ agent }, 'question', agent)
  assert.deepEqual(await send(), task)
  for (const malformed of [
    { kind: 'task' }, { ...task, id: '' }, { ...task, contextId: null },
    { ...task, status: { state: 'bogus' } }, { ...task, history: [{}] },
    { ...task, artifacts: [{ artifactId: 'a' }] },
    { kind: 'message' }, { ...message, messageId: 1 }, { ...message, role: 'user' },
    { ...message, parts: [] }, { ...message, parts: [{ kind: 'text' }] },
    { ...message, parts: [{ kind: 'file', file: {} }] },
  ]) {
    result = malformed
    await assert.rejects(send(), /Expected A2A Message or Task/)
  }
})

test('MCP awaits optional read-only callbacks and validates policy inputs', () => {
  const input = [
    ['initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }],
    ['notifications/initialized'], ['tools/list'],
    ['tools/call', { name: 'policy', arguments: { provider: 'a', consumer: 'b' } }],
    ['tools/call', { name: 'duplicates' }],
    ['tools/call', { name: 'codekb', arguments: { query: 'foo' } }],
    ['tools/call', { name: 'policy', arguments: { consumer: 'a' } }],
    ['tools/call', { name: 'duplicates', arguments: { extra: true } }], ['ping'],
  ].map(([method, params], id) => JSON.stringify({
    jsonrpc: '2.0', id: id === 1 ? undefined : id, method, params,
  })).join('\n')
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { serveMcp } from './bin/connect/protocols.mjs'
    await serveMcp({
      policy: async (...args) => args, duplicates: async () => [], codekb: async query => { await new Promise(resolve => setTimeout(resolve, 100)); return [query] },
    })
  `], { input, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.ok(replies.findIndex(r => r.id === 8) < replies.findIndex(r => r.id === 5))
  replies.sort((a, b) => a.id - b.id)
  assert.deepEqual(replies.pop(), { jsonrpc: '2.0', id: 8, result: {} })
  assert.ok(replies[1].result.tools.every(tool => tool.annotations.readOnlyHint))
  assert.deepEqual(replies.slice(2, 5).map(r => JSON.parse(r.result.content[0].text)), [['b', 'a'], [], ['foo']])
  assert.deepEqual(replies.slice(5).map(r => r.error.code), [-32602, -32602])
})

test('MCP answers ping while eight slow lookups run and queues the rest', () => {
  const lines = [
    ['initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }],
    ['notifications/initialized'],
    ...Array.from({ length: 10 }, () => ['tools/call', { name: 'codekb', arguments: { query: 'slow' } }]),
    ['ping'], ['tools/list'],
  ].map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id: id === 1 ? undefined : id, method, params }))
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { serveMcp } from './bin/connect/protocols.mjs'
    let active = 0, most = 0
    await serveMcp({ codekb: async () => {
      most = Math.max(most, ++active)
      await new Promise(resolve => setTimeout(resolve, 300))
      active--
      return most
    } })
  `], { input: lines.join('\n'), encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(replies.slice(0, 3).map(reply => reply.id), [0, 12, 13])
  const calls = replies.slice(3)
  assert.deepEqual(calls.map(reply => reply.id).sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.equal(Math.max(...calls.map(reply => JSON.parse(reply.result.content[0].text))), 8)
})

test('MCP stops reading when stdout fails during a lookup reply', async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { serveMcp } from './bin/connect/protocols.mjs'
    await serveMcp({ codekb: async () => { await new Promise(resolve => setTimeout(resolve, 100)); return ['slow'] } })
  `], { stdio: ['pipe', 'pipe', 'pipe'] })
  const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  send(0, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  await once(child.stdout, 'data')
  send(undefined, 'notifications/initialized')
  child.stdout.destroy()
  send(1, 'tools/call', { name: 'codekb', arguments: { query: 'x' } })
  // stdin stays open: the server must exit on its own after the failed reply.
  const timer = setTimeout(() => child.kill(), 5000)
  const [code, signal] = await once(child, 'exit')
  clearTimeout(timer)
  assert.equal(signal, null, 'server kept reading after stdout failed')
  assert.notEqual(code, 0)
  child.stdin.destroy()
})
