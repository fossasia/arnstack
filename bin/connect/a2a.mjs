import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { serviceId, validate } from './catalog.mjs'
import { agentUrl, authorization, message, request, rpc, validMessage, validTask } from './protocols.mjs'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonempty = value => typeof value === 'string' && value.trim().length > 0

const cardPath = '/.well-known/agent-card.json'
const strings = items => Array.isArray(items) && items.every(nonempty)

export async function registerCard({ id, team, url, token }) {
  serviceId(id)
  if (!nonempty(team)) throw Error('Expected a team')
  const card = await request(new URL(cardPath, agentUrl(url)), token)
  if (card?.url !== url) throw Error('Agent card must advertise the exact approved URL')
  if (card.protocolVersion !== '0.3.0' || (card.preferredTransport ?? 'JSONRPC') !== 'JSONRPC' ||
      ![card.name, card.description, card.version].every(nonempty) || !object(card.capabilities) ||
      !strings(card.defaultInputModes) || !strings(card.defaultOutputModes) ||
      !Array.isArray(card.skills) || !card.skills.every(skill =>
        [skill?.id, skill?.name, skill?.description].every(nonempty) && strings(skill.tags) &&
        (skill.examples === undefined || strings(skill.examples))))
    throw Error('Invalid A2A v0.3 JSON-RPC agent card')
  return validate({
    id, team, description: card.description, version: card.version, agent: url,
    capabilities: card.skills.map(skill => skill.name),
    examples: card.skills.flatMap(skill => skill.examples ?? []), consumes: [], policies: [],
  })
}

export async function delegate(entry, text, url, token) {
  const result = await rpc(entry, url, token, 'message/send', {
    message: message('user', text), configuration: { blocking: false },
  })
  if (!validTask(result)) throw Error('Agent did not return an A2A Task')
  return result
}

async function updateTask(method, entry, id, url, token) {
  if (!nonempty(id)) throw Error('Expected an explicit task ID')
  const result = await rpc(entry, url, token, method, { id })
  if (!validTask(result) || result.id !== id) throw Error('Expected matching A2A Task')
  return result
}

export const taskStatus = (entry, id, url, token) => updateTask('tasks/get', entry, id, url, token)
export const cancelTask = (entry, id, url, token) => updateTask('tasks/cancel', entry, id, url, token)

function agentCard(entry, url, authenticated) {
  return {
    protocolVersion: '0.3.0', preferredTransport: 'JSONRPC', url,
    name: entry.id, description: entry.description, version: entry.version ?? '1.0.0',
    capabilities: {}, defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
    skills: (entry.capabilities?.length ? entry.capabilities : ['Service guidance']).map((name, index) => ({
      id: String(index), name, description: entry.description, tags: [entry.id],
      ...(index === 0 && { examples: entry.examples ?? [] }),
    })),
    ...(authenticated && {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, security: [{ bearer: [] }],
    }),
  }
}

function guidance(entry, text) {
  const terms = text.toLowerCase().match(/[a-z0-9]+/g) ?? []
  const examples = entry.examples ?? []
  const matches = examples.filter(line => terms.some(term => line.toLowerCase().includes(term)))
  return [entry.description, entry.contract, ...(entry.policies ?? []),
    ...(matches.length ? matches : examples)].filter(Boolean).join('\n')
}

// A bounded in-memory queue for a single trusted team's loopback demo.
function teamHandler(entry) {
  const tasks = new Map()
  const timers = new Map()
  return ({ method, params }, ok, error) => {
    if (method === 'message/send') {
      const input = params?.message
      if (!validMessage(input) || input.role !== 'user' || input.taskId !== undefined ||
          !input.parts.every(part => part.kind === 'text' && nonempty(part.text)))
        return error(-32602, 'Expected a new text message')
      const text = input.parts.map(part => part.text).join('\n')
      if (params.configuration?.blocking !== false) return ok(message('agent', guidance(entry, text)))
      if (tasks.size >= 256) {
        const finished = [...tasks.values()].find(task => task.status.state !== 'submitted')
        if (!finished) return error(-32000, 'Queue full')
        tasks.delete(finished.id)
      }
      const task = { kind: 'task', id: randomUUID(), contextId: randomUUID(), status: { state: 'submitted' } }
      tasks.set(task.id, task)
      timers.set(task.id, setTimeout(() => {
        timers.delete(task.id)
        if (task.status.state !== 'submitted') return
        task.artifacts = [{ artifactId: randomUUID(), parts: [{ kind: 'text', text: guidance(entry, text) }] }]
        task.status = { state: 'completed' }
      }, 3000).unref())
      return ok(task)
    }
    if (!['tasks/get', 'tasks/cancel'].includes(method)) return error(-32601, 'Method not found')
    if (!nonempty(params?.id)) return error(-32602, 'Expected task ID')
    const task = tasks.get(params.id)
    if (!task) return error(-32001, 'Task not found')
    if (method === 'tasks/cancel') {
      if (task.status.state !== 'submitted') return error(-32002, 'Task cannot be canceled')
      clearTimeout(timers.get(task.id))
      timers.delete(task.id)
      task.status = { state: 'canceled' }
    }
    return ok(task)
  }
}

export async function serveAgent(entry, { port = 0, token } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid agent port')
  entry = validate(entry)
  const auth = authorization(token)
  const handle = teamHandler(entry)
  const server = createServer(async (req, res) => {
    const send = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    // Clients omit the default port from Host, so port 80 also accepts the bare address.
    const port = req.socket.localPort
    if (![...(port === 80 ? ['127.0.0.1'] : []), '127.0.0.1:' + port].includes(req.headers.host) || req.headers.origin)
      return send(403, { error: 'Expected a direct loopback request' })
    const supplied = req.headers.authorization ?? ''
    if (auth && (supplied.length !== auth.length || !timingSafeEqual(Buffer.from(supplied, 'latin1'), Buffer.from(auth))))
      return send(401, { error: 'Unauthorized' })
    if (req.method === 'GET' && req.url === cardPath) return send(200, agentCard(entry, server.agentUrl, !!auth))
    if (req.method !== 'POST' || req.url !== '/a2a') return send(404, {})
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return send(415, {})
    let id = null
    const error = (code, message) => send(200, { jsonrpc: '2.0', id, error: { code, message } })
    const ok = result => send(200, { jsonrpc: '2.0', id, result })
    let request
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 65536) return send(413, {})
      }
      request = JSON.parse(body)
    } catch {
      return error(-32700, 'Parse error')
    }
    if (request?.jsonrpc !== '2.0' || !nonempty(request.method) ||
        !(Number.isSafeInteger(request.id) || nonempty(request.id))) return error(-32600, 'Invalid request')
    id = request.id
    handle(request, ok, error)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  server.agentUrl = new URL('http://127.0.0.1:' + server.address().port + '/a2a').href
  return server
}
