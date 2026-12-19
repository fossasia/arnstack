import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { parse } from 'yaml'
import { validate } from './catalog.mjs'
import { gatewayRoutes, searchComponents } from './inventory.mjs'

const excluded = /^(?:\.|node_modules$|vendor$|target$|build$|dist$|coverage$|__pycache__$)|(?:secret|credential|password|private[-_]?key|token|config\.|settings\.)/i
const source = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|rb|cs|php|sql|prisma)$/
const methodName = /^(GET|PUT|POST|DELETE|HEAD|PATCH|OPTIONS|TRACE|ANY)$/
const unique = values => [...new Set(values)].sort()

function read(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Expected regular input up to 4 MiB')
  return readFileSync(file, 'utf8')
}

function document(file) {
  const raw = read(file)
  try {
    const value = /\.ya?ml$/i.test(file) ? parse(raw, { maxAliasCount: 0, logLevel: 'error' }) : JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* Parser errors may include sensitive input. */ }
  throw new Error('Invalid inventory document')
}

function metadata(root, name, defaults) {
  for (const path of name ? [name] : defaults) {
    const file = resolve(root, path)
    if (relative(root, file).split(/[\\/]/).some(part => excluded.test(part)) || !/\.(?:json|ya?ml)$/i.test(path))
      throw new Error('Unsafe repository metadata path')
    try {
      if (realpathSync(file) !== file) throw new Error('Repository metadata cannot use links')
      return { data: document(file), path }
    } catch (error) {
      if (name || error.code !== 'ENOENT') throw error
    }
  }
  return {}
}

function* sources(root, dir = root) {
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (excluded.test(item.name)) continue
    const file = join(dir, item.name)
    if (item.isDirectory()) yield* sources(root, file)
    if (item.isFile() && source.test(item.name) && lstatSync(file).size <= 1024 * 1024)
      yield { file: relative(root, file), text: read(file) }
  }
}

export async function codekbSearch(configFile, query) {
  return searchComponents(document(configFile).codekb, query)
}

function basePaths(api, operations, operation) {
  const servers = operation?.servers ?? operations.servers ?? api.servers
  if (!servers?.length) return [api.basePath?.replace(/\/$/, '') ?? '']
  return unique(servers.map(server => {
    const url = server.url.replace(/\{([^}]+)\}/g, (_, key) => {
      const value = server.variables?.[key]?.default
      if (typeof value !== 'string') throw Error('Missing OpenAPI server variable default')
      return value
    })
    return new URL(url, 'https://local.invalid').pathname.replace(/\/$/, '')
  }))
}

function requestMethod(call, row) {
  if (call[1].toLowerCase() !== 'fetch') return call[1].toUpperCase()
  const rest = row.slice(call.index + call[0].length)
  const options = /^[^"'`]*["'`]\s*,\s*\{([^}]*)\}/.exec(rest)
  if (options) return /\bmethod["']?\s*:\s*["']([a-z]+)["']/i.exec(options[1])?.[1].toUpperCase()
  return /^[^"'`]*["'`]\s*\)/.test(rest) ? 'GET' : undefined
}

export async function indexServices(configFile) {
  const base = dirname(realpathSync(configFile))
  const config = document(configFile)
  const entries = [], evidence = [], repos = [], routes = [], packages = new Map()

  function add(entry, file, paths) {
    if (entries.some(other => other.id === entry.id)) throw new Error('Duplicate service id: ' + entry.id)
    for (const { method, path } of paths) {
      if (!methodName.test(method) || typeof path !== 'string' || !/^\/[\w./:{}+*-]*$/.test(path))
        throw new Error('Invalid inventory route')
      routes.push({ id: entry.id, method, path })
      const route = method + ' ' + path
      entry.capabilities.push(route)
      evidence.push({ id: entry.id, kind: 'route', file, route })
    }
    entry.capabilities = unique(entry.capabilities)
    entries.push(entry)
  }

  for (const repo of config.repositories ?? []) {
    const root = realpathSync(resolve(base, repo.path))
    const manifest = metadata(root, repo.manifest, ['arnstack.service.json', 'connect.json'])
    const api = metadata(root, repo.openapi, ['openapi.json', 'openapi.yaml', 'openapi.yml'])
    const pkg = metadata(root, undefined, ['package.json']).data
    const info = api.data?.info
    const entry = validate({
      id: repo.id ?? pkg?.name, team: repo.team,
      description: repo.description ?? info?.title ?? pkg?.description,
      ...(info?.version && { version: String(info.version) }), ...manifest.data,
    })
    if ((repo.id && repo.id !== entry.id) || (repo.team && repo.team !== entry.team))
      throw new Error('Repository identity conflicts with manifest')
    if (manifest.path) evidence.push({ id: entry.id, kind: 'manifest', file: manifest.path })
    for (const [, method, path] of (entry.contract ?? '').matchAll(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/[\w./:{}+*-]*)(?:\s|$)/gm)) {
      routes.push({ id: entry.id, method, path })
    }
    const paths = []
    if (api.data) {
      if (!api.data.paths || typeof api.data.paths !== 'object') throw new Error('Expected OpenAPI paths')
      for (const [path, operations] of Object.entries(api.data.paths)) {
        if (path.startsWith('x-')) continue
        for (const key of Object.keys(operations)) {
          const method = key.toUpperCase()
          if (!methodName.test(method)) continue
          for (const base of basePaths(api.data, operations, operations[key])) paths.push({ method, path: base + path })
        }
      }
    }
    add(entry, api.path, paths)
    for (const name of [pkg?.name, ...(repo.packages ?? [])].filter(Boolean)) {
      if (packages.has(name) && packages.get(name) !== entry.id) throw new Error('Ambiguous SDK ownership')
      packages.set(name, entry.id)
    }
    repos.push({ entry, root, pkg })
  }

  for (const gateway of config.gateways ?? []) {
    if (Number(!!gateway.file) + Number(!!gateway.url) + Number(!!gateway.apiId) !== 1 ||
        (gateway.type === 'aws' && gateway.url) || (gateway.type === 'kong' && gateway.apiId))
      throw new Error('Expected one gateway inventory source')
    const inventory = await gatewayRoutes(gateway, gateway.file && document(resolve(base, gateway.file)))
    const groups = Map.groupBy(inventory, row => gateway.id ?? row.service)
    if (!groups.size) throw new Error('No gateway routes found')
    for (const [id, paths] of groups) {
      add(validate({ id, team: gateway.team, description: gateway.description ?? gateway.type + ' gateway routes for ' + id }),
        gateway.file ?? gateway.type, paths)
    }
  }
  if (!entries.length) throw new Error('No services configured')

  for (const { entry, root, pkg } of repos) {
    const id = entry.id
    function sdk(name, file, line) {
      const target = packages.get(name) ?? packages.get(name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/'))
      if (!target || target === id) return
      evidence.push({ id, kind: 'sdk', target, file, line, name })
      entry.consumes.push(target)
    }
    for (const name of Object.keys({ ...pkg?.dependencies, ...pkg?.optionalDependencies })) sdk(name, 'package.json')
    for (const { file, text } of sources(root)) {
      let line = 0
      for (const row of text.split('\n')) {
        line++
        if (/^\s*(?:\/\/|#|\*|--)/.test(row)) continue
        for (const [, name] of row.matchAll(/\b(?:from\s+|import\s+|require\(\s*|import\(\s*)["']([@\w./-]+)["']/g))
          sdk(name, file, line)
        for (const [, engine] of row.matchAll(/\b(?:from\s+|import\s+|require\(\s*)["'](pg|mysql2?|mongoose|mongodb|sqlite3|redis|@prisma\/client)["']/g))
          evidence.push({ id, kind: 'database', file, line, engine })
        for (const [, name] of row.matchAll(/\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|model\s+)[`"]?([\w.]+)/gi))
          evidence.push({ id, kind: 'schema', file, line, name })
        for (const call of row.matchAll(/\b(fetch|get|post|put|delete|patch|head|options)\s*\(\s*["'`](?:https?:\/\/[\w.:-]+)?(\/[^\s"'`?#]*)/gi)) {
          const method = requestMethod(call, row)
          const parts = call[2].split('/')
          const matches = routes.filter(route => {
            if (route.method !== 'ANY' && method && route.method !== method) return false
            const pattern = route.path.split('/')
            const greedy = /^\{[^}]+\+\}$/.test(pattern.at(-1))
            return (greedy ? parts.length >= pattern.length : parts.length === pattern.length) && pattern.every((part, i) =>
              part === parts[i] || (parts[i] && /^\{[^}]+\}$/.test(part)))
          })
          const owners = unique(matches.map(route => route.id))
          if (owners.length !== 1 || owners[0] === id) continue
          entry.consumes.push(owners[0])
          evidence.push({ id, kind: 'http', file, line, target: owners[0], route: matches[0].path })
        }
      }
    }
    entry.consumes = unique(entry.consumes)
  }
  return { entries, evidence }
}

// Walk in inventory order, visiting each in-batch provider before its consumers.
// A back edge in a cycle refers to a service already being visited.
function publicationOrder(entries) {
  const pending = new Map(entries.map(entry => [entry.id, entry]))
  const ordered = []
  function visit(id) {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    for (const provider of entry.consumes) visit(provider)
    ordered.push(entry)
  }
  for (const entry of entries) visit(entry.id)
  return ordered
}

export async function syncServices(configFile, publishEntry) {
  const config = realpathSync(configFile)
  const dir = config + '.index'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw new Error('Expected private staging directory')
  const lock = join(dir, '.lock')
  mkdirSync(lock)
  try {
    const result = await indexServices(config)
    for (const entry of publicationOrder(result.entries)) {
      const file = join(dir, entry.id + '.json')
      const temp = file + '.' + randomUUID()
      try {
        writeFileSync(temp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 })
        renameSync(temp, file)
      } finally { rmSync(temp, { force: true }) }
      await publishEntry(entry, file)
    }
    return result
  } finally { rmdirSync(lock) }
}
