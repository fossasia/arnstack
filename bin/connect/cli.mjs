import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'
import * as catalog from './catalog.mjs'
import { ask, serveMcp } from './protocols.mjs'

const manifest = 'arnstack.service.json'

export const connectHelp = `arnstack org init | publish [file] | list | search "<query>" | impact <id> | remove <id> | duplicates
arnstack org serve <registry.json> | check <consumer> <provider> | audit
arnstack org index <inventory> | sync <inventory> | codekb <inventory> "<query>" | mcp [--config <inventory>]
arnstack org migrate <config> [--apply | --rollback]
arnstack agent discover [query] | serve <manifest> [--port <number>] [--auth]
arnstack agent register <id> "<team>" --url <approved-url> [--auth]
arnstack agent ask|delegate <id> "<message>" --url <approved-url> [--auth]
arnstack agent status|cancel <id> <task-id> --url <approved-url> [--auth]
Set ARNSTACK_CATALOG or pass --catalog with a trusted absolute directory.
ARNSTACK_REGISTRY with ARNSTACK_REGISTRY_TOKEN selects remote storage unless --catalog is passed.
--auth requires ARNSTACK_AGENT_TOKEN. org init creates ${manifest} without publishing.`

async function storage(dir) {
  if (dir === undefined && process.env.ARNSTACK_REGISTRY !== undefined) {
    const { registryClient } = await import('./registry.mjs')
    return registryClient(process.env.ARNSTACK_REGISTRY, process.env.ARNSTACK_REGISTRY_TOKEN)
  }
  dir ??= process.env.ARNSTACK_CATALOG
  if (!dir || !isAbsolute(dir)) throw Error('Set ARNSTACK_CATALOG or --catalog to a trusted absolute directory.')
  return {
    register: entry => registerLocal(dir, entry),
    list: () => catalog.list(dir),
    publish: file => catalog.publish(dir, file),
    remove: id => catalog.remove(dir, id),
  }
}

function duplicates(entries) {
  const groups = new Map()
  for (const { id, capabilities, contract } of entries) {
    for (const [index, item] of [...capabilities, ...(contract ?? '').split('\n')].entries()) {
      const route = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|ANY)\s+(\/\S*)/i.exec(item.trim())
      let key
      if (route) {
        const path = route[2].replace(/\{[^}]+\}|(?<=\/):[\w-]+/g, '{}')
        key = 'endpoint ' + route[1].toUpperCase() + ' ' + path
      } else if (index < capabilities.length) {
        key = 'capability ' + item.trim().toLowerCase().replace(/\s+/g, ' ')
      } else continue
      if (!groups.has(key)) groups.set(key, new Set())
      groups.get(key).add(id)
    }
  }
  return [...groups].filter(([, ids]) => ids.size > 1).map(([hint, ids]) => ({ hint, services: [...ids] }))
}

function registerLocal(root, entry) {
  // Local ownership uses the canonical source path. Serialize replacements until publication finishes.
  const dir = join(root, 'agents')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw Error('Expected private agent directory')
  const file = join(dir, entry.id + '.json')
  const lock = file + '.lock'
  mkdirSync(lock, { mode: 0o700 })
  const temp = join(lock, 'manifest.json')
  try {
    writeFileSync(temp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
    return catalog.publish(root, file)
  } finally {
    rmSync(temp, { force: true })
    rmdirSync(lock)
  }
}

export async function connect([group, command, ...args]) {
  const action = group + ' ' + command
  const string = { type: 'string' }, boolean = { type: 'boolean' }
  const options = { catalog: string }
  if (action === 'org mcp') options.config = string
  if (action === 'org migrate') Object.assign(options, { apply: boolean, rollback: boolean })
  if (action === 'agent serve') Object.assign(options, { port: string, auth: boolean })
  if (group === 'agent' && ['register', 'ask', 'delegate', 'status', 'cancel'].includes(command))
    Object.assign(options, { url: string, auth: boolean })

  const { values, positionals, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true })
  const flags = tokens.filter(token => token.kind === 'option').map(token => token.name)
  if (new Set(flags).size !== flags.length || (values.apply && values.rollback)) throw Error('Conflicting options')
  const [first, second] = positionals
  function expect(min, max = min) {
    if (positionals.length < min || positionals.length > max || positionals.some(s => !s.trim()))
      throw Error('Invalid arguments for ' + action + '.\n' + connectHelp)
  }
  const token = values.auth ? process.env.ARNSTACK_AGENT_TOKEN : undefined
  if (values.auth && !token) throw Error('Set ARNSTACK_AGENT_TOKEN when using --auth')

  switch (action) {
    case 'org migrate': {
      expect(1)
      const { migrate } = await import('./migrate.mjs')
      if (values.rollback) return migrate(first, [], 'rollback')
      const store = await storage(values.catalog)
      return migrate(first, await store.list(), values.apply ? 'apply' : 'plan')
    }
    case 'org serve': {
      expect(1)
      const { serveRegistry } = await import('./registry.mjs')
      const server = await serveRegistry(first)
      const { address, port } = server.address()
      return { url: 'http://' + address + ':' + port }
    }
    case 'agent serve': {
      expect(1)
      const { serveAgent } = await import('./a2a.mjs')
      if (values.port !== undefined && !/^\d+$/.test(values.port)) throw Error('Invalid agent port')
      const server = await serveAgent(JSON.parse(readFileSync(first, 'utf8')), { port: Number(values.port ?? 0), token })
      return { url: server.agentUrl }
    }
    case 'org index':
      expect(1)
      return (await import('./indexer.mjs')).indexServices(first)
    case 'org codekb':
      expect(2)
      return (await import('./indexer.mjs')).codekbSearch(first, second)
  }

  const store = await storage(values.catalog)
  const lookups = {
    search: async query => catalog.search(await store.list(), query),
    impact: async id => catalog.impact(await store.list(), id),
    discover: async query => catalog.discover(await store.list(), query),
    duplicates: async () => duplicates(await store.list()),
    policy: store.check,
  }
  switch (action) {
    case 'org init': {
      expect(0)
      const template = {
        id: 'example-service', team: 'Example team', description: 'Describe what this service provides.',
        capabilities: [], consumes: [], policies: [], examples: [],
      }
      writeFileSync(manifest, JSON.stringify(template, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
      return { created: manifest }
    }
    case 'org publish':
      expect(0, 1)
      return store.publish(first ?? manifest)
    case 'org list':
      expect(0)
      return store.list()
    case 'org search':
    case 'org impact':
      expect(1)
      return lookups[command](first)
    case 'org duplicates':
      expect(0)
      return lookups.duplicates()
    case 'org remove':
      expect(1)
      return { id: first, removed: await store.remove(first) }
    case 'org audit':
    case 'org check':
      expect(command === 'audit' ? 0 : 2)
      if (!store.check) throw Error('Set ARNSTACK_REGISTRY and ARNSTACK_REGISTRY_TOKEN')
      return store[command](...positionals)
    case 'org sync':
      expect(1)
      return (await import('./indexer.mjs')).syncServices(first, (_, file) => store.publish(file))
    case 'org mcp':
      expect(0)
      if (values.config !== undefined) {
        const { codekbSearch } = await import('./indexer.mjs')
        lookups.codekb = query => codekbSearch(values.config, query)
      }
      return serveMcp(lookups)
    case 'agent discover':
      expect(0, 1)
      return lookups.discover(first)
    case 'agent register': {
      expect(2)
      const { registerCard } = await import('./a2a.mjs')
      return store.register(await registerCard({ id: first, team: second, url: values.url, token }))
    }
    case 'agent ask':
    case 'agent delegate':
    case 'agent status':
    case 'agent cancel': {
      expect(2)
      const entry = (await lookups.discover()).find(item => item.id === first)
      if (!entry) throw Error('No agent configured for ' + first)
      const { delegate, taskStatus, cancelTask } = await import('./a2a.mjs')
      return { ask, delegate, status: taskStatus, cancel: cancelTask }[command](entry, second, values.url, token)
    }
    default:
      throw Error(connectHelp)
  }
}
