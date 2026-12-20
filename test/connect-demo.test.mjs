import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { ask } from '../bin/connect/protocols.mjs'
import { startDemo } from '../docs/connect-demo.mjs'
import accounts from '../docs/connect/accounts.json' with { type: 'json' }

test('local A2A demo advertises and serves only bundled accounts guidance', async t => {
  const server = startDemo(0)
  t.after(() => server.close())
  await once(server, 'listening')
  assert.equal(server.address().address, '127.0.0.1')
  const origin = `http://127.0.0.1:${server.address().port}`
  const card = await (await fetch(origin + '/.well-known/agent-card.json')).json()
  assert.equal(card.protocolVersion, '0.3.0')
  assert.equal(card.url, origin + '/a2a')
  const result = await ask({ agent: card.url }, 'How do I read a balance?', origin + '/a2a')
  assert.equal(result.role, 'agent')
  assert.equal(result.kind, 'message')
  assert.deepEqual(result.parts, [{
    kind: 'text', text: [accounts.contract, ...accounts.policies, ...accounts.examples].join('\n'),
  }])
  const response = await fetch(card.url, {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'message/send' }),
  })
  assert.equal((await response.json()).error.code, -32602)
  assert.equal((await fetch(origin + '/accounts.json')).status, 404)
})
