// Run with node docs/connect-demo.mjs. Every question gets the same published guidance.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import accounts from './connect/accounts.json' with { type: 'json' }

const guidance = [accounts.contract, ...accounts.policies, ...accounts.examples].join('\n')

export function startDemo(port = 8765) {
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json')
    const send = value => res.end(JSON.stringify(value))
    if (req.method === 'GET' && req.url === '/.well-known/agent-card.json') {
      return send({
        protocolVersion: '0.3.0', preferredTransport: 'JSONRPC',
        url: `http://127.0.0.1:${server.address().port}/a2a`,
        name: 'Accounts integration guide', version: accounts.version,
        description: 'Provides the account balance contract, policies and an example.',
        capabilities: {}, defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
        skills: [{
          id: accounts.id, name: accounts.capabilities[0], tags: [accounts.id],
          description: 'Explain how to integrate with the balance endpoint.',
        }],
      })
    }
    if (req.method !== 'POST' || req.url !== '/a2a') return res.writeHead(404).end()

    let id = null
    const fail = (code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })
    let rpc
    try {
      req.setEncoding('utf8')
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 65536) return res.writeHead(413).end()
      }
      rpc = JSON.parse(body)
    } catch {
      return fail(-32700, 'Parse error')
    }
    if (rpc?.jsonrpc !== '2.0' || typeof rpc.method !== 'string' ||
        !(typeof rpc.id === 'string' || Number.isSafeInteger(rpc.id)))
      return fail(-32600, 'Invalid request')
    id = rpc.id
    if (rpc.method !== 'message/send') return fail(-32601, 'Method not found')
    const message = rpc.params?.message
    if (message?.kind !== 'message' || message.role !== 'user' || !message.messageId ||
        !Array.isArray(message.parts) || !message.parts.some(part =>
          part?.kind === 'text' && typeof part.text === 'string' && part.text.trim()))
      return fail(-32602, 'Expected a user text message')
    send({
      jsonrpc: '2.0', id,
      result: { kind: 'message', role: 'agent', messageId: randomUUID(), parts: [{ kind: 'text', text: guidance }] },
    })
  })
  return server.listen(port, '127.0.0.1')
}

if (import.meta.main) startDemo().once('listening', () => console.log('Accounts demo listening at', accounts.agent))
