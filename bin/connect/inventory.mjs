import { execFileSync } from 'node:child_process'
import { isRoutePath } from './catalog.mjs'
import { agentUrl } from './protocols.mjs'

const limit = 4 * 1024 * 1024

function token(config) {
  if (!config.tokenEnv) return
  const value = process.env[config.tokenEnv]
  if (!value) throw new Error('Missing inventory token')
  // Header values must stay on one line. Never echo the value, which header validation errors would include.
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Error('Invalid inventory token in ' + config.tokenEnv)
  return value
}

async function request(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000), redirect: 'error' })
  if (!response.ok) throw new Error('Inventory request failed with HTTP ' + response.status)
  return response
}

function json(text) {
  try { return JSON.parse(text) } catch { throw new Error('Invalid inventory response') }
}

// A Streamable HTTP server can return either one JSON object or a stream of SSE events.
async function receive(response, id) {
  const stream = response.headers.get('content-type')?.startsWith('text/event-stream')
  let body = '', size = 0
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    size += chunk.length
    if (size > limit) throw new Error('Inventory response too large')
    body += chunk
    if (stream) {
      const events = body.split(/\r?\n\r?\n/)
      body = events.pop()
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
        if (!data) continue
        const message = json(data)
        if (message.id === id) return message
      }
    }
  }
  return json(body)
}

export async function searchComponents(config, query) {
  if (!config || typeof query !== 'string' || !query.trim() || query.includes('::') ||
      typeof config.space !== 'string' || !config.space.trim() || config.space.includes('::'))
    throw new Error('Expected a CodeKB space and unqualified search pattern')
  const url = agentUrl(config.url)
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  if (config.tokenEnv) headers.Authorization = 'Bearer ' + token(config)
  async function rpc(method, id, params) {
    const response = await request(url, {
      headers, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method, id, params }),
    })
    if (id === undefined) return response.body?.cancel()
    const session = response.headers.get('mcp-session-id')
    if (session) headers['Mcp-Session-Id'] = session
    const message = await receive(response, id)
    if (message.id !== id || !message.result || message.result.isError) throw new Error('CodeKB MCP request failed')
    return message.result
  }
  const init = await rpc('initialize', 1, {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'arnstack-connect', version: '1.0' },
  })
  headers['MCP-Protocol-Version'] = init.protocolVersion
  await rpc('notifications/initialized')
  const pattern = config.space + '::' + query.trim()
  const result = await rpc('tools/call', 2, { name: 'search_components', arguments: { pattern, raw_output: true } })
  const content = result.content?.find(item => item.type === 'text')?.text
  if (content?.startsWith('No components matching ')) return []
  const rows = json(content)
  if (!Array.isArray(rows)) throw new Error('Invalid CodeKB components')
  return rows.map(({ name, type, file_path, line_number }) => ({ name, type, file_path, line_number }))
}

async function kongPages(config, path) {
  const url = agentUrl(config.url.replace(/\/$/, '') + path)
  const headers = config.tokenEnv ? { 'Kong-Admin-Token': token(config) } : {}
  const rows = []
  for (let page = 0; page < 100; page++) {
    const result = await receive(await request(url, { headers }))
    rows.push(...result.data)
    if (!result.next && !result.offset) return rows
    // Keep the admin credential on the configured endpoint even with an untrusted next link.
    if (!result.offset) throw new Error('Missing Kong pagination offset')
    url.searchParams.set('offset', result.offset)
  }
  throw new Error('Too many Kong pages')
}

export async function gatewayRoutes(config, document) {
  if (config.type === 'kong') {
    const services = document ? document.services : await kongPages(config, '/services')
    const routes = []
    for (const service of services) {
      const list = document ? (service.routes ?? []) : await kongPages(config, '/services/' + encodeURIComponent(service.id) + '/routes')
      for (const route of list) {
        for (const path of route.paths ?? []) {
          if (!isRoutePath(path)) continue // regex and host-only routes have no literal path
          for (const method of route.methods?.length ? route.methods : ['ANY']) routes.push({ method, path, service: service.name })
        }
      }
    }
    return routes
  }
  if (config.type !== 'aws') throw new Error('Unknown gateway type')
  if (!document) {
    if (!/^[a-z0-9]+$/.test(config.apiId ?? '')) throw new Error('Expected AWS API ID')
    try {
      document = json(execFileSync('aws', ['apigatewayv2', 'get-routes', '--api-id', config.apiId, '--output', 'json', '--no-cli-pager'],
        { timeout: 30000, maxBuffer: limit, stdio: ['ignore', 'pipe', 'ignore'] }))
    } catch { throw new Error('AWS API Gateway inventory failed') }
  }
  if (document.NextToken) throw new Error('Incomplete AWS inventory')
  return document.Items.filter(row => row.RouteKey !== '$default').map(({ RouteKey }) => {
    const [method, path] = RouteKey.split(' ')
    return { method, path }
  })
}
