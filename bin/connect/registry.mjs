import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { envName, serviceId, validate } from './catalog.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')
const scopes = ['read', 'write', 'check', 'audit']
const maxBody = 256 * 1024

function loadConfig(path) {
  const invalid = () => { throw Error('Invalid registry configuration') }
  function fields(obj, names) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
        Object.keys(obj).some(key => !names.includes(key))) invalid()
  }
  function label(value) {
    if (typeof value !== 'string' || !value || value.trim() !== value || /[\x00-\x1f]/.test(value)) invalid()
  }
  function hash(value) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) invalid()
  }
  function principal(user, token) {
    fields(user, token ? ['subject', 'team', 'scopes', 'sha256', 'environments'] : ['subject', 'team', 'scopes', 'environments'])
    label(user.subject)
    label(user.team)
    if (!Array.isArray(user.scopes) || !user.scopes.length || user.scopes.some(s => !scopes.includes(s))) invalid()
    // Optional write limit, e.g. a CI token for develop may only write dev. "default" is the unnamed namespace.
    if (user.environments !== undefined) {
      if (!Array.isArray(user.environments) || !user.environments.length) invalid()
      try { user.environments.forEach(name => name === 'default' || envName(name)) } catch { invalid() }
    }
  }
  const raw = readFileSync(path, 'utf8')
  let config
  try { config = JSON.parse(raw) } catch { invalid() }
  fields(config, ['database', 'host', 'strict', 'port', 'tokens', 'sso', 'grants', 'allow'])
  const { database, host = '127.0.0.1', strict = false, port = 8787, tokens = [], sso, grants = [], allow = [] } = config
  label(database)
  if (!['127.0.0.1', '0.0.0.0'].includes(host) || typeof strict !== 'boolean') invalid()
  if (!Number.isInteger(port) || port < 0 || port > 65535 ||
      ![tokens, grants, allow].every(Array.isArray)) invalid()
  const identities = new Map()
  for (const token of tokens) {
    principal(token, true)
    hash(token.sha256)
    if (identities.has(token.sha256)) invalid()
    identities.set(token.sha256, token)
  }
  const users = new Map()
  if (sso !== undefined) {
    fields(sso, ['proxySha256', 'users'])
    hash(sso.proxySha256)
    if (identities.has(sso.proxySha256) || !Array.isArray(sso.users)) invalid()
    for (const user of sso.users) {
      principal(user, false)
      if (users.has(user.subject)) invalid()
      users.set(user.subject, user)
    }
  }
  if (!identities.size && !users.size) invalid()
  for (const grant of grants) {
    fields(grant, ['from', 'to', 'services'])
    label(grant.from)
    label(grant.to)
    if (!Array.isArray(grant.services)) invalid()
    grant.services.forEach(serviceId)
  }
  for (const rule of allow) {
    fields(rule, ['consumer', 'provider', 'consumerTeam', 'providerTeam'])
    serviceId(rule.consumer)
    serviceId(rule.provider)
    label(rule.consumerTeam)
    label(rule.providerTeam)
  }
  function authenticate(headers) {
    const proxy = headers['x-arnstack-proxy']
    const subject = headers['x-arnstack-subject']
    if (proxy !== undefined || subject !== undefined) {
      if (headers.authorization === undefined && proxy && digest(proxy) === sso?.proxySha256)
        return users.get(subject)
      return
    }
    const bearer = /^Bearer (\S+)$/i.exec(headers.authorization)
    if (bearer) return identities.get(digest(bearer[1]))
  }
  function visible(team, entry) {
    return team === entry.team || grants.some(g =>
      g.from === entry.team && g.to === team && g.services.includes(entry.id))
  }
  function allowed(team, consumer, provider) {
    return consumer?.team === team && !!provider && visible(team, provider) &&
      consumer.consumes.includes(provider.id) && allow.some(rule =>
        rule.consumer === consumer.id && rule.consumerTeam === team &&
        rule.provider === provider.id && rule.providerTeam === provider.team)
  }
  return { database: resolve(dirname(path), database), host, strict, port, authenticate, visible, allowed }
}

async function readManifest(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBody) {
      req.resume()
      return { status: 413 }
    }
    chunks.push(chunk)
  }
  try { return { entry: validate(JSON.parse(Buffer.concat(chunks).toString())) } }
  catch { return { status: 400 } }
}

// Every service route may carry an /env/<name> prefix; without it the unnamed default namespace is used.
function route(req) {
  const scoped = /^\/env\/([a-z0-9][a-z0-9._-]{0,31})(\/.*)$/.exec(req.url)
  const env = scoped?.[1] ?? ''
  if (env === 'env' || env === 'default') return ['unknown', undefined, '']
  const [action, scope, ...rest] = endpoint({ method: req.method, url: scoped?.[2] ?? req.url })
  if (scoped && (action === 'audit' || action === 'environments')) return ['unknown', undefined, env]
  return [action, scope, env, ...rest]
}

function endpoint(req) {
  if (req.method === 'GET' && req.url === '/environments') return ['environments', 'read']
  if (req.method === 'GET' && req.url === '/services') return ['list', 'read']
  if (req.method === 'POST' && req.url === '/services') return ['publish', 'write']
  if (req.method === 'POST' && req.url === '/agents') return ['register', 'write']
  if (req.method === 'GET' && req.url === '/audit') return ['audit', 'audit']
  const remove = /^\/services\/([a-z0-9][a-z0-9._-]{0,63})$/.exec(req.url)
  if (req.method === 'DELETE' && remove) return ['remove', 'write', remove[1]]
  const check = /^\/check\/([a-z0-9][a-z0-9._-]{0,63})\/([a-z0-9][a-z0-9._-]{0,63})$/.exec(req.url)
  if (req.method === 'GET' && check) return ['check', 'check', check[1], check[2]]
  return ['unknown']
}

export async function serveRegistry(configPath) {
  const config = loadConfig(configPath)
  const { DatabaseSync } = await import('node:sqlite')
  closeSync(openSync(config.database, 'a', 0o600))
  const db = new DatabaseSync(config.database)
  function lookup(env, id) {
    const row = db.prepare('SELECT manifest FROM services WHERE env=? AND id=?').get(env, id)
    return row?.manifest && JSON.parse(row.manifest)
  }
  // A team that claims an ID in any environment owns it in every environment.
  const owner = id => db.prepare('SELECT team FROM services WHERE id=? LIMIT 1').get(id)?.team

  async function handle(req, res) {
    const user = config.authenticate(req.headers)
    const [action, scope, env, id, provider] = route(req)
    const writable = !user?.environments || user.environments.includes(env || 'default')
    let status = !user ? 401 : !scope ? 404 : !user.scopes.includes(scope) ? 403 : scope === 'write' && !writable ? 403 : 200
    let entry
    if (status === 200 && (action === 'publish' || action === 'register')) {
      const result = await readManifest(req)
      status = result.status ?? 200
      entry = result.entry
    } else req.resume()

    let value
    // Keep ownership checks, mutations and audit records in one synchronous transaction.
    db.exec('BEGIN IMMEDIATE')
    try {
      if (status === 200) {
        switch (action) {
          case 'environments':
            value = db.prepare("SELECT DISTINCT env FROM services WHERE env != '' AND manifest IS NOT NULL ORDER BY env").all().map(row => row.env)
            break
          case 'list':
            value = db.prepare('SELECT manifest FROM services WHERE env=? AND manifest IS NOT NULL').all(env)
              .map(row => JSON.parse(row.manifest)).filter(item => config.visible(user.team, item))
              .sort((a, b) => a.id.localeCompare(b.id, 'en'))
            break
          case 'register':
          case 'publish': {
            if (action === 'register' && !entry.agent) {
              status = 400
              break
            }
            if ((entry.environment ?? '') !== env) {
              status = 400
              break
            }
            // Registering an ID another team already holds is a conflict, not a permission problem.
            if (action === 'register' && entry.team === user.team && (owner(entry.id) ?? user.team) !== user.team) {
              status = 409
              break
            }
            if (entry.team !== user.team || (owner(entry.id) ?? user.team) !== user.team ||
                (config.strict && entry.consumes.some(dep => !config.allowed(user.team, entry, lookup(env, dep))))) {
              status = 403
              break
            }
            const write = action === 'register'
              ? db.prepare('INSERT INTO services VALUES (?, ?, ?, ?) ON CONFLICT(env, id) DO NOTHING')
              : db.prepare(`
                INSERT INTO services VALUES (?, ?, ?, ?)
                ON CONFLICT(env, id) DO UPDATE SET manifest=excluded.manifest WHERE team=excluded.team
              `)
            if (write.run(env, entry.id, user.team, JSON.stringify(entry)).changes) value = entry
            else status = action === 'register' ? 409 : 403
            break
          }
          case 'remove': {
            const current = lookup(env, id)
            if (current && current.team !== user.team) status = 403
            else value = !!db.prepare('UPDATE services SET manifest=NULL WHERE env=? AND id=? AND team=? AND manifest IS NOT NULL')
              .run(env, id, user.team).changes
            break
          }
          case 'check':
            value = { allowed: config.allowed(user.team, lookup(env, id), lookup(env, provider)) }
            break
          case 'audit':
            value = db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT 200').all()
            break
        }
      }
      db.prepare('INSERT INTO audit(subject,team,env,action,service,provider,status,allowed) VALUES (?,?,?,?,?,?,?,?)')
        .run(user?.subject ?? null, user?.team ?? null, user ? env : null, action,
          user ? entry?.id ?? id ?? null : null, user ? provider ?? null : null,
          status, value?.allowed === undefined ? null : Number(value.allowed))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(value ?? { status }))
  }

  const server = createServer({ requestTimeout: 15000 }, (req, res) => {
    handle(req, res).catch(() => res.writeHead(500).end())
  })
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS services(env TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, team TEXT NOT NULL, manifest TEXT,
        PRIMARY KEY(env, id));
      CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, time TEXT DEFAULT CURRENT_TIMESTAMP,
        subject TEXT, team TEXT, action TEXT, service TEXT, provider TEXT, status INTEGER, allowed INTEGER, env TEXT);
    `)
    upgrade(db)
    server.listen(config.port, config.host)
    await once(server, 'listening')
  } catch (error) {
    db.close()
    throw error
  }
  server.once('close', () => db.close())
  return server
}

// Databases created before environments keyed services by id alone. Move them into the default namespace.
function upgrade(db) {
  const columns = table => db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)
  if (!columns('services').includes('env')) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE services RENAME TO services_v1;
      CREATE TABLE services(env TEXT NOT NULL DEFAULT '', id TEXT NOT NULL, team TEXT NOT NULL, manifest TEXT, PRIMARY KEY(env, id));
      INSERT INTO services SELECT '', id, team, manifest FROM services_v1;
      DROP TABLE services_v1;
      COMMIT;
    `)
  }
  if (!columns('audit').includes('env')) db.exec('ALTER TABLE audit ADD COLUMN env TEXT')
}

export function registryClient(url, token, env) {
  const invalid = () => { throw Error('Expected HTTPS or 127.0.0.1 HTTP registry URL and bearer token') }
  if (!URL.canParse(url) || /[?#\\\s]/.test(url)) invalid()
  const base = new URL(url)
  if (base.username || base.password || !(base.protocol === 'https:' ||
      (base.protocol === 'http:' && base.hostname === '127.0.0.1')) ||
      typeof token !== 'string' || !/^[!-~]+$/.test(token)) invalid()
  const scope = env === undefined ? '' : '/env/' + envName(env)
  async function request(path, method = 'GET', body, global = false) {
    const response = await fetch(base.href.replace(/\/$/, '') + (global ? '' : scope) + path, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error('Registry returned HTTP ' + response.status)
    }
    try { return await response.json() } catch { throw Error('Invalid registry response') }
  }
  return {
    list: async () => (await request('/services')).map(validate),
    register: async entry => validate(await request('/agents', 'POST', JSON.stringify(validate(
      env !== undefined && entry?.environment === undefined ? { ...entry, environment: env } : entry)))),
    async publish(path) {
      const raw = readFileSync(path, 'utf8')
      let data
      try { data = JSON.parse(raw) } catch { throw Error('Invalid service manifest JSON') }
      if (env !== undefined && data && typeof data === 'object' && data.environment === undefined) data = { ...data, environment: env }
      return validate(await request('/services', 'POST', JSON.stringify(validate(data))))
    },
    remove: id => request('/services/' + serviceId(id), 'DELETE'),
    async check(consumer, provider) {
      const decision = await request('/check/' + serviceId(consumer) + '/' + serviceId(provider))
      return { allowed: decision?.allowed === true }
    },
    audit: () => request('/audit', 'GET', undefined, true),
    environments: () => request('/environments', 'GET', undefined, true),
  }
}
