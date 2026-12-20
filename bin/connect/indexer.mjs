import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { existsSync, mkdtempSync } from 'node:fs'
import { parse } from 'yaml'
import { envName, isRoutePath, declaredRoutes, segmentFits, validate } from './catalog.mjs'
import { gatewayRoutes, searchComponents } from './inventory.mjs'

const excluded = /^(?:\.|node_modules$|vendor$|target$|build$|dist$|coverage$|__pycache__$)|(?:secret|credential|password|private[-_]?key|token|config\.|settings\.)/i
const source = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|rb|cs|php|sql|prisma)$/
const methodName = /^(GET|PUT|POST|DELETE|HEAD|PATCH|OPTIONS|TRACE|ANY)$/
const unique = values => [...new Set(values)].sort()
// Names that never resolve on the public internet, e.g. accounts.svc.cluster.local or ledger.corp.internal.
const privateSuffixes = ['local', 'internal', 'localhost', 'home.arpa']
const hostLabel = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/

// internalHosts lists the org's own domains. Each also covers its subdomains.
function internalDomains(config) {
  const value = config.internalHosts ?? []
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !hostLabel.test(item.toLowerCase().replace(/^\./, ''))))
    throw new Error('Expected internalHosts to list domain names')
  return [...privateSuffixes, ...value.map(item => item.toLowerCase().replace(/^\./, ''))]
}

// A literal host with a dot is treated as a third party unless it is under an internal domain.
function external(host, domains) {
  if (!host || host.includes('{')) return false
  const name = host.replace(/^\[[^\]]*\]/, '').replace(/:\d*$/, '').toLowerCase().replace(/\.$/, '')
  if (!name.includes('.')) return false
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(name)
  // Loopback and RFC 1918 private addresses are internal; other literal addresses are not.
  if (ip) return !(ip[1] === '10' || ip[1] === '127' || (ip[1] === '192' && ip[2] === '168') || (ip[1] === '172' && ip[2] >= 16 && ip[2] <= 31))
  return !domains.some(domain => name === domain || name.endsWith('.' + domain))
}

const engines = /^(?:pg|postgres|mysql2?|mongoose|mongodb|sqlite3|better-sqlite3|redis|ioredis|@prisma\/client|typeorm|sequelize|knex|psycopg2?|psycopg2-binary|sqlalchemy|pymongo|asyncpg|aiomysql|pymysql|motor)$/

// Environments named by repository refs, e.g. refs: { production: main, dev: develop }.
export function environments(configFile) {
  const config = document(configFile)
  return unique((config.repositories ?? []).flatMap(repo => Object.keys(refsOf(repo)))).map(envName)
}

function refsOf(repo) {
  if (repo.refs === undefined) return {}
  if (!repo.refs || typeof repo.refs !== 'object' || Array.isArray(repo.refs)) throw new Error('Expected refs to map environments to branches')
  for (const [env, ref] of Object.entries(repo.refs)) {
    envName(env)
    if (typeof ref !== 'string' || !ref || ref.startsWith('-') || /[\x00-\x20~^:?*[\\]|\.\.|@\{/.test(ref)) throw new Error('Invalid ref for ' + env)
  }
  return repo.refs
}

// Read one committed tree into a private scratch directory without touching the checkout.
// The configured path may exist only on the selected ref, so start Git from its nearest existing
// ancestor and keep the missing tail as part of the subtree to read.
async function snapshot(target, ref, scratch) {
  let existing = target
  const tail = []
  while (!existsSync(existing)) {
    const up = dirname(existing)
    if (up === existing) throw new Error('Repository path not found')
    tail.unshift(basename(existing))
    existing = up
  }
  const root = realpathSync(existing)
  if (!lstatSync(root).isDirectory()) throw new Error('Expected a repository directory')
  const { runner } = await import('./upstream.mjs')
  const git = runner(root)
  const commit = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim()
  // A repository path inside a larger checkout (a monorepo service) indexes only its own subtree.
  const here = git(['rev-parse', '--show-prefix'], { raw: true }).stdout.toString('utf8').replace(/\/?\n$/, '')
  const prefix = [here, ...tail].filter(Boolean).join('/')
  let tree = commit
  if (prefix) {
    // rev:path takes the rest as a path, so check the object type separately.
    tree = git(['rev-parse', '--verify', '-q', '--end-of-options', commit + ':' + prefix], { ok: [0, 1] }).trim()
    if (tree && git(['cat-file', '-t', tree]).trim() !== 'tree') tree = ''
  }
  if (!tree) return { commit }
  const dir = mkdtempSync(join(scratch, 'tree-'))
  const rows = git(['ls-tree', '-r', '-z', '--long', '--full-tree', tree], { raw: true }).stdout.toString('utf8').split('\0').filter(Boolean)
  const wanted = []
  for (const row of rows) {
    const [meta, path] = [row.slice(0, row.indexOf('\t')), row.slice(row.indexOf('\t') + 1)]
    const [mode, type, oid, size] = meta.split(/\s+/)
    const metadataFile = /\.(?:json|ya?ml)$/i.test(path)
    // Same limits as the working-tree walk: sources up to 1 MiB, metadata up to 4 MiB.
    // Regular and executable files; symlinks (120000) and submodules are skipped.
    if (type !== 'blob' || !/^100(?:644|755)$/.test(mode) || Number(size) > (metadataFile ? 4 : 1) * 1024 * 1024) continue
    // Tree entries may hold \\ or : which Windows treats as separators or drive and stream markers.
    if (/[\\:\0]/.test(path) || path.split('/').some(part => excluded.test(part) || part === '..')) continue
    if (!resolve(dir, path).startsWith(dir + sep)) continue
    if (!(source.test(path) || /\.(?:json|ya?ml)$/i.test(path))) continue
    wanted.push({ path, oid, size: Number(size) })
  }
  // Read blobs in bounded batches and check every header, so a missing object cannot shift later files.
  for (let start = 0; start < wanted.length;) {
    let end = start, bytes = 0
    while (end < wanted.length && (end === start || bytes + wanted[end].size <= 64 * 1024 * 1024)) bytes += wanted[end++].size
    const batch = wanted.slice(start, end)
    const out = git(['cat-file', '--batch'], { input: batch.map(item => item.oid).join('\n') + '\n', raw: true }).stdout
    let offset = 0
    for (const item of batch) {
      const newline = out.indexOf(10, offset)
      const header = out.subarray(offset, newline).toString('latin1').split(' ')
      if (header[0] !== item.oid || header[1] !== 'blob' || Number(header[2]) !== item.size)
        throw new Error('Could not read ' + item.path + ' at ' + ref + ' (missing object?)')
      offset = newline + 1
      const file = join(dir, item.path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, out.subarray(offset, offset + item.size), { mode: 0o600 })
      offset += item.size + 1
    }
    start = end
  }
  return { root: realpathSync(dir), commit }
}

async function provenance(root) {
  const { runner } = await import('./upstream.mjs')
  const git = runner(root)
  try {
    if (git(['rev-parse', '--show-toplevel']).trim() === '') return {}
  } catch { return {} }
  const commit = git(['rev-parse', '--verify', '-q', 'HEAD'], { ok: [0, 1] }).trim()
  // The runner returns latin1 byte strings; branch names are UTF-8.
  const branch = Buffer.from(git(['symbolic-ref', '--short', '-q', 'HEAD'], { ok: [0, 1] }), 'latin1').toString('utf8').trim()
  // Untracked files are indexed too, so they also keep the result from being attributed to HEAD.
  const dirty = git(['status', '--porcelain', '--', '.']).trim() !== ''
  return { ...(branch && { ref: branch }), ...(commit && !dirty && { commit }) }
}

function read(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Expected regular input up to 4 MiB')
  return readFileSync(file, 'utf8')
}

export function document(file) {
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

// A path string as the first argument, optionally after an origin or an interpolated base such as
// `${BASE_URL}/v1` or f"{BASE}/v1". The path stops at its closing quote, whitespace, ? or #.
const httpCall = /\b(?<name>fetch|got|ky|get|post|put|delete|patch|head|options)\s*\(\s*(?<prefix>[rbuf]{0,2})(?<quote>["'`])(?<base>\$?\{[^}"'`]*\})?(?:https?:\/\/(?:[\w.:-]|\$?\{[^}"'`]*\})+)?(?<path>\/(?:(?!\k<quote>)[^\s?#\\])*)/gi
const dynamic = /\{[^}]*\}/

// Interpolation must be real: ${} only in JS template literals, {} only in Python f-strings.
function interpolated({ 0: text, groups: { prefix, quote, path } }) {
  const head = text.slice(0, text.length - path.length)
  if (quote === '`') return !prefix
  return !head.includes('${') && (!/\{/.test(head) || /f/i.test(prefix))
}

// Top-level text of an object literal that opens and closes on this line.
function objectLiteral(text) {
  let depth = 0, top = '', quote
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = undefined
    } else if ('"\'`'.includes(char)) quote = char
    else if (char === '{') depth++
    else if (char === '}' && !--depth) return top
    if (depth === 1 && i) top += char
  }
}

// Literal fetch-style methods. undefined means the method cannot be known from this line.
function requestMethod(call, row) {
  const name = call.groups.name.toLowerCase()
  if (!['fetch', 'got', 'ky'].includes(name)) return name.toUpperCase()
  const quote = call.groups.quote
  const rest = row.slice(call.index + call[0].length)
  // Each character has one way to match, so unterminated strings fail in linear time.
  const template = quote === '`' ? String.raw`\$\{[^}]*\}|\$(?!\{)|` : ''
  const close = new RegExp(String.raw`^(?:${template}\\.|[^\\${template && '$'}${quote}])*${quote}`).exec(rest)
  if (!close) return
  const after = rest.slice(close[0].length)
  if (/^\s*\)/.test(after)) return 'GET'
  const options = /^\s*,\s*(?=\{)/.exec(after)
  const body = options && objectLiteral(after.slice(options[0].length))
  if (typeof body !== 'string' || body.includes('...')) return
  const key = /(?:^|[,\s])["']?method["']?\s*(?=[:,]|$)(?::\s*["'`]([a-z]+)["'`]\s*(?=,|$))?/i.exec(body)
  return key ? key[1]?.toUpperCase() : 'GET'
}

// known: entries already published (e.g. by other teams) whose routes can resolve calls from this inventory.
export async function indexServices(configFile, { env, known = [] } = {}) {
  if (env !== undefined) envName(env)
  const scratch = mkdtempSync(join(tmpdir(), 'arnstack-index-'))
  try {
    return await scan(configFile, env, scratch, known)
  } finally { rmSync(scratch, { recursive: true, force: true }) }
}

async function scan(configFile, env, scratch, known) {
  const base = dirname(realpathSync(configFile))
  const config = document(configFile)
  const domains = internalDomains(config)
  const entries = [], evidence = [], repos = [], routes = [], packages = new Map(), skipped = []

  function add(entry, file, paths) {
    if (entries.some(other => other.id === entry.id)) throw new Error('Duplicate service id: ' + entry.id)
    for (const { method, path } of paths) {
      if (!methodName.test(method) || !isRoutePath(path))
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
    const refs = refsOf(repo)
    let root, origin = {}
    if (env !== undefined && Object.keys(refs).length) {
      // A repository with refs joins only the environments it names.
      if (!Object.hasOwn(refs, env)) {
        skipped.push({ path: repo.path, environment: env, reason: 'no ref for this environment' })
        continue
      }
      const tree = await snapshot(resolve(base, repo.path), refs[env], scratch)
      if (!tree.root) {
        skipped.push({ path: repo.path, environment: env, reason: 'path missing at ' + refs[env] })
        continue
      }
      root = tree.root
      origin = { ref: refs[env], commit: tree.commit }
    } else {
      root = realpathSync(resolve(base, repo.path))
      origin = await provenance(root)
    }
    const manifest = metadata(root, repo.manifest, ['arnstack.service.json', 'connect.json'])
    const api = metadata(root, repo.openapi, ['openapi.json', 'openapi.yaml', 'openapi.yml'])
    const pkg = metadata(root, undefined, ['package.json']).data
    const info = api.data?.info
    const entry = validate({
      id: repo.id ?? pkg?.name, team: repo.team,
      description: repo.description ?? info?.title ?? pkg?.description,
      ...(info?.version && { version: String(info.version) }), ...manifest.data,
      ...origin, ...(env !== undefined && { environment: env }),
    })
    if ((repo.id && repo.id !== entry.id) || (repo.team && repo.team !== entry.team))
      throw new Error('Repository identity conflicts with manifest')
    if (manifest.path) evidence.push({ id: entry.id, kind: 'manifest', file: manifest.path })
    for (const route of declaredRoutes(entry)) routes.push({ id: entry.id, ...route })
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
  const local = new Set(entries.map(entry => entry.id))
  for (const entry of known) {
    if (local.has(entry.id)) continue
    for (const route of declaredRoutes(entry)) routes.push({ id: entry.id, ...route })
  }
  // Unresolved calls are kept only when they look like this org's API, to limit noise from unrelated URLs.
  const prefixes = new Set(routes.map(route => route.path.split('/')[1]).filter(part => part && !dynamic.test(part)))

  for (const { entry, root, pkg } of repos) {
    const id = entry.id
    function sdk(name, file, line) {
      const target = packages.get(name) ?? packages.get(name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/'))
      if (!target || target === id) return
      evidence.push({ id, kind: 'sdk', target, file, line, name })
      entry.consumes.push(target)
    }
    const stores = []
    for (const name of Object.keys({ ...pkg?.dependencies, ...pkg?.optionalDependencies })) {
      sdk(name, 'package.json')
      if (engines.test(name)) stores.push(name)
    }
    const calls = []
    for (const { file, text } of sources(root)) {
      let line = 0
      for (const row of text.split('\n')) {
        line++
        if (/^\s*(?:\/\/|#|\*|--)/.test(row)) continue
        for (const [, name] of row.matchAll(/\b(?:from\s+|import\s+|require\(\s*|import\(\s*)["']([@\w./-]+)["']/g))
          sdk(name, file, line)
        for (const [, engine] of row.matchAll(/\b(?:from\s+|import\s+|require\(\s*)["'](pg|mysql2?|mongoose|mongodb|sqlite3|redis|@prisma\/client)["']/g)) {
          evidence.push({ id, kind: 'database', file, line, engine })
          stores.push(engine)
        }
        if (/\.py$/.test(file)) for (const [, engine] of row.matchAll(/^\s*(?:import|from)\s+([\w]+)/g)) {
          if (!engines.test(engine)) continue
          evidence.push({ id, kind: 'database', file, line, engine })
          stores.push(engine)
        }
        for (const [, name] of row.matchAll(/\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|model\s+)[`"]?([\w.]+)/gi)) {
          evidence.push({ id, kind: 'schema', file, line, name })
          stores.push('table ' + name.toLowerCase())
        }
        for (const call of row.matchAll(httpCall)) {
          if (!interpolated(call)) continue
          const host = /:\/\/([^/]+)/.exec(call[0].slice(0, -call.groups.path.length))?.[1]
          if (external(host, domains)) continue
          const method = requestMethod(call, row)
          const parts = call.groups.path.split('/')
          const matches = routes.filter(route => {
            if (route.method !== 'ANY' && method && route.method !== method) return false
            const pattern = route.path.split('/')
            const greedy = /^\{[^}]+\+\}$/.test(pattern.at(-1))
            return (greedy ? parts.length >= pattern.length : parts.length === pattern.length) && pattern.every((part, i) =>
              segmentFits(part, parts[i]))
          })
          const owners = unique(matches.map(route => route.id))
          if (!owners.length && prefixes.has(parts[1])) {
            const path = parts.map(part => dynamic.test(part) ? '{}' : part).join('/')
            evidence.push({ id, kind: 'http-unresolved', file, line, route: path })
            calls.push('* ' + (method ?? 'ANY') + ' ' + path)
          }
          if (owners.length !== 1 || owners[0] === id) continue
          entry.consumes.push(owners[0])
          evidence.push({ id, kind: 'http', file, line, target: owners[0], route: matches[0].path })
          const methods = unique(matches.map(route => route.method))
          calls.push(owners[0] + ' ' + (method ?? (methods.length === 1 ? methods[0] : 'ANY')) + ' ' + matches[0].path)
        }
      }
    }
    entry.consumes = unique(entry.consumes)
    if (calls.length) entry.calls = unique(calls)
    if (stores.length) entry.datastores = unique(stores)
  }
  return { entries, evidence, ...(env !== undefined && { environment: env }), ...(skipped.length && { skipped }) }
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

export async function syncServices(configFile, publishEntry, { env, known } = {}) {
  const config = realpathSync(configFile)
  const dir = env === undefined ? config + '.index' : join(config + '.index', 'env', envName(env))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw new Error('Expected private staging directory')
  const lock = join(dir, '.lock')
  try {
    mkdirSync(lock)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error(`Sync lock ${lock} exists. If no sync is running for this inventory, remove it with rmdir and retry.`)
  }
  try {
    const result = await indexServices(config, { env, known })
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
