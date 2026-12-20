// Org-wide, branch-aware Connect demo: four services in separate git repos, production = main and dev = develop.
// It indexes both branches without checking them out, keeps both environments side by side, reports promotion
// risks with drift, queries over MCP and repeats the flow against a shared registry with per-team tokens.
// Everything runs in a temporary directory with synthetic fixtures and loopback services. Run: node docs/connect-org.mjs
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Fixture commands must not follow a repository chosen by the caller's environment.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/.test(key)))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()

function repo(root, name, branches) {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 'dev@example.org')
  git(dir, 'config', 'user.name', 'Dev')
  let first = true
  for (const [branch, files] of Object.entries(branches)) {
    if (!first) git(dir, 'checkout', '-q', '-b', branch, 'main')
    for (const [file, content] of Object.entries(files)) {
      const path = join(dir, file)
      if (content === null) { rmSync(path); continue }
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '--allow-empty', '-m', branch + ' state')
    first = false
  }
  git(dir, 'checkout', '-q', 'main')
  return dir
}

const openapi = paths => 'openapi: 3.0.0\ninfo:\n  title: API\n  version: "1"\npaths:\n' +
  Object.entries(paths).map(([p, ms]) => `  ${p}:\n` + ms.map(m => `    ${m}: {}\n`).join('')).join('')

function buildOrg(root) {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  repo(root, 'accounts', {
    main: {
      'package.json': { name: '@bank/accounts', description: 'Account balances and statements', dependencies: { pg: '8' } },
      'openapi.yaml': openapi({ '/v1/accounts/{id}/balance': ['get'], '/v1/accounts/{id}/statement': ['get'] }),
      'db/schema.sql': 'CREATE TABLE balances (id BIGINT PRIMARY KEY, amount_minor BIGINT);\n',
      'src/db.js': "import pg from 'pg'\nexport const pool = new pg.Pool()\n",
    },
    develop: {
      // dev adds v2 balance and drops the v1 statement endpoint
      'openapi.yaml': openapi({ '/v1/accounts/{id}/balance': ['get'], '/v2/accounts/{id}/balance': ['get'] }),
      'db/schema.sql': 'CREATE TABLE balances (id BIGINT PRIMARY KEY, amount_minor BIGINT, currency TEXT);\n',
    },
  })
  repo(root, 'payments', {
    main: {
      'package.json': { name: '@bank/payments', description: 'Payments', dependencies: { pg: '8' } },
      'openapi.yaml': openapi({ '/v1/payments': ['post'], '/v1/payments/{id}': ['get'] }),
      'src/balance.js': 'const ACCOUNTS_URL = process.env.ACCOUNTS_URL\n' +
        'export const balance = id => fetch(`${ACCOUNTS_URL}/v1/accounts/${id}/balance`)\n',
      'db/schema.sql': 'CREATE TABLE payments (id UUID PRIMARY KEY);\n',
    },
    develop: {
      'src/balance.js': 'const ACCOUNTS_URL = process.env.ACCOUNTS_URL\n' +
        'export const balance = id => fetch(`${ACCOUNTS_URL}/v2/accounts/${id}/balance`)\n',
    },
  })
  repo(root, 'mobile', {
    main: {
      'package.json': { name: 'mobile-app', description: 'Mobile BFF', dependencies: { '@bank/payments-sdk': '1' } },
      'src/pay.ts': "import { pay } from '@bank/payments-sdk'\nexport const go = () => fetch('/v1/payments', { method: 'POST' })\n",
    },
    develop: {},
  })
  repo(root, 'notifications', {
    main: {
      'app/main.py': 'import requests\nimport os\nPAYMENTS = os.environ["PAYMENTS"]\nACCOUNTS = os.environ["ACCOUNTS"]\n' +
        'def notify(pid):\n    return requests.get(f"{PAYMENTS}/v1/payments/{pid}")\n' +
        'def statement(aid):\n    return requests.get(f"{ACCOUNTS}/v1/accounts/{aid}/statement")\n',
    },
    develop: {},
  })
  writeFileSync(join(root, 'kong.yaml'), 'services:\n  - name: legacy-odata\n    routes:\n      - paths: ["/odata/$batch", "/odata/Orders(\'1\')"]\n        methods: [POST]\n')
  const repos = {
    accounts: { path: 'accounts', id: 'accounts', team: 'Core' },
    payments: { path: 'payments', id: 'payments', team: 'Money', packages: ['@bank/payments-sdk'] },
    mobile: { path: 'mobile', id: 'mobile', team: 'Apps' },
    notifications: { path: 'notifications', id: 'notifications', team: 'Ops', description: 'Sends payment notifications' },
  }
  return { root, repos, git: (name, ...args) => git(join(root, name), ...args) }
}


const checkout = fileURLToPath(new URL('..', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'connect-org-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
const org = buildOrg(join(work, 'org'))
const catalogDir = join(work, 'catalog')
rmSync(catalogDir, { recursive: true, force: true })
const baseEnv = { ...process.env, ARNSTACK_CATALOG: catalogDir }
delete baseEnv.ARNSTACK_REGISTRY
delete baseEnv.ARNSTACK_ENV
const run = (args, env = baseEnv) => {
  try {
    return { ok: true, out: JSON.parse(execFileSync('node', [join(checkout, 'bin/arnstack.mjs'), ...args], { cwd: org.root, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString()) }
  } catch (e) { return { ok: false, err: (e.stderr?.toString() || e.message).trim().split('\n').filter(l => !/Experimental|trace-warnings/.test(l)).slice(-1)[0] } }
}
const cli = (...args) => run(args)
const results = []
const check = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  -- ' + JSON.stringify(detail) : '')) }
const repos = Object.values(org.repos).map(r => ({ ...r, refs: { production: 'main', dev: 'develop' } }))
writeFileSync(join(org.root, 'org.json'), JSON.stringify({ repositories: repos, gateways: [{ type: 'kong', team: 'Platform', file: 'kong.yaml' }] }, null, 2))
const heads = () => Object.values(org.repos).map(r => org.git(r.path, 'rev-parse', 'HEAD') + org.git(r.path, 'status', '--porcelain') + org.git(r.path, 'symbolic-ref', 'HEAD'))
const before = heads()

const synced = cli('org', 'sync', 'org.json')
check('one sync publishes every environment named by refs', synced.ok && Object.keys(synced.out.environments ?? {}).join() === 'dev,production', synced.err ?? Object.keys(synced.out.environments ?? {}))
check('checkouts untouched: HEAD, branch and working tree unchanged', JSON.stringify(before) === JSON.stringify(heads()))
check('org envs lists dev and production', JSON.stringify(cli('org', 'envs').out) === '["dev","production"]', cli('org', 'envs').out)

const prod = cli('org', 'list', '--env', 'production').out ?? []
const dev = cli('org', 'list', '--env', 'dev').out ?? []
const pa = prod.find(e => e.id === 'accounts'), da = dev.find(e => e.id === 'accounts')
const mainSha = org.git('accounts', 'rev-parse', 'main'), devSha = org.git('accounts', 'rev-parse', 'develop')
check('production accounts = main commit, has v1 statement and no v2', pa?.commit === mainSha && pa?.ref === 'main' && pa.capabilities.includes('GET /v1/accounts/{id}/statement') && !pa.capabilities.includes('GET /v2/accounts/{id}/balance'), pa && { ref: pa.ref, commit: pa.commit?.slice(0, 8), caps: pa.capabilities })
check('dev accounts = develop commit, has v2 and no statement', da?.commit === devSha && da?.ref === 'develop' && da.capabilities.includes('GET /v2/accounts/{id}/balance') && !da.capabilities.includes('GET /v1/accounts/{id}/statement'), da && { ref: da.ref, commit: da.commit?.slice(0, 8), caps: da.capabilities })
check('both environments kept side by side (5 services each incl. Kong)', prod.length === 5 && dev.length === 5, { prod: prod.map(e => e.id), dev: dev.map(e => e.id) })
const pp = prod.find(e => e.id === 'payments'), dp = dev.find(e => e.id === 'payments')
check('route-level calls recorded per environment', pp?.calls?.includes('accounts GET /v1/accounts/{id}/balance') && dp?.calls?.includes('accounts GET /v2/accounts/{id}/balance'), { prod: pp?.calls, dev: dp?.calls })
check('databases published: accounts uses pg and table balances', ['pg', 'table balances'].every(d => pa?.datastores?.includes(d)), pa?.datastores)
const tbl = cli('org', 'search', 'table balances', '--env', 'production').out
check('search "table balances" finds the owning service', tbl?.length === 1 && tbl[0].id === 'accounts', tbl?.map(e => e.id))
const imp = cli('org', 'impact', 'accounts', '--env', 'production').out
check('impact(accounts) in production: payments, mobile, notifications', ['payments', 'mobile', 'notifications'].every(id => imp?.some(e => e.id === id)), imp?.map(e => e.id))

const drift = cli('org', 'drift', 'dev', 'production')
const risks = drift.out?.risks ?? []
check('drift: payments@dev needs accounts GET /v2 not yet in production', risks.some(r => r.kind === 'needs-provider' && r.service === 'payments' && r.provider === 'accounts' && /Promote accounts before payments/.test(r.advice)), risks.filter(r => r.service === 'payments'))
check('drift: promoting accounts@dev breaks notifications (statement endpoint)', risks.some(r => r.kind === 'breaks-consumer' && r.service === 'accounts' && r.consumer === 'notifications'), risks.filter(r => r.service === 'accounts'))
const promotion = drift.out?.order ?? []
check('drift: promotion order puts accounts before payments', promotion.indexOf('accounts') >= 0 && promotion.indexOf('payments') >= 0 && promotion.indexOf('accounts') < promotion.indexOf('payments'), promotion)
check('drift: lists changed services with ref, commit and capability deltas', drift.out?.changed?.some(c => c.id === 'accounts'), drift.out?.changed?.map(c => c.id))

// MCP scoped to production, with the drift tool
const mcp = spawn('node', [join(checkout, 'bin/arnstack.mjs'), 'org', 'mcp', '--env', 'production'], { cwd: org.root, env: baseEnv })
const replies = new Map(); let buf = ''
mcp.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m) } })
const send = m => mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
send({ method: 'notifications/initialized' })
send({ id: 2, method: 'tools/call', params: { name: 'impact', arguments: { id: 'accounts' } } })
send({ id: 3, method: 'tools/call', params: { name: 'drift', arguments: { from: 'dev', to: 'production' } } })
send({ id: 4, method: 'tools/call', params: { name: 'search', arguments: { query: 'v2 balance' } } })
// Wait for the three tool replies, failing fast if the server exits or stalls.
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error('MCP replies timed out')), 15000)
  const done = () => [2, 3, 4].every(id => replies.has(id))
  const finish = () => { clearTimeout(timer); mcp.stdout.off('data', poll); mcp.off('exit', exited); resolve() }
  const poll = () => { if (done()) setImmediate(finish) }
  const exited = code => { clearTimeout(timer); reject(Error('MCP server exited with code ' + code)) }
  mcp.stdout.on('data', poll)
  mcp.once('exit', exited)
  poll()
})
mcp.stdin.end()
const parse = id => JSON.parse(replies.get(id)?.result?.content?.[0]?.text ?? 'null')
check('MCP (production) impact(accounts)', parse(2)?.length === 3, parse(2)?.map(e => e.id))
check('MCP drift tool returns risks', parse(3)?.risks?.length >= 2, parse(3)?.risks?.length)
check('MCP production search for "v2 balance" finds nothing (dev-only route)', Array.isArray(parse(4)) && parse(4).length === 0, parse(4)?.map?.(e => e.id))
mcp.kill()

// Shared registry: per-team tokens, CI token limited to dev, ownership shared across environments
const secret = () => randomBytes(24).toString('hex'), sha = v => createHash('sha256').update(v).digest('hex')
const t = { coreDev: secret(), core: secret(), money: secret(), apps: secret(), ops: secret(), platform: secret(), rogue: secret() }
const regDir = join(work, 'registry'); rmSync(regDir, { recursive: true, force: true }); mkdirSync(regDir)
const all = ['read', 'write', 'check']
writeFileSync(join(regDir, 'registry.json'), JSON.stringify({ database: 'org.db', port: 0, tokens: [
  { subject: 'core-ci-dev', team: 'Core', scopes: all, sha256: sha(t.coreDev), environments: ['dev'] },
  { subject: 'core-ci', team: 'Core', scopes: all, sha256: sha(t.core) },
  { subject: 'money-ci', team: 'Money', scopes: all, sha256: sha(t.money) },
  { subject: 'apps-ci', team: 'Apps', scopes: all, sha256: sha(t.apps) },
  { subject: 'ops-ci', team: 'Ops', scopes: all, sha256: sha(t.ops) },
  { subject: 'platform-ci', team: 'Platform', scopes: all, sha256: sha(t.platform) },
  { subject: 'rogue', team: 'Rogue', scopes: all, sha256: sha(t.rogue) },
], grants: ['Core', 'Money', 'Apps', 'Ops', 'Platform'].flatMap(from => ['Core', 'Money', 'Apps', 'Ops', 'Platform'].filter(to => to !== from).map(to => ({ from, to, services: ['accounts', 'payments', 'mobile', 'notifications', 'legacy-odata'] }))) }))
const server = spawn('node', [join(checkout, 'bin/arnstack.mjs'), 'org', 'serve', join(regDir, 'registry.json')], { env: baseEnv })
const url = await new Promise((res, rej) => { let o = ''; server.stdout.on('data', d => { o += d; try { res(JSON.parse(o).url) } catch {} }); setTimeout(() => rej(Error('no registry')), 5000) })
const reg = (token, ...args) => run(args, { ...baseEnv, ARNSTACK_REGISTRY: url, ARNSTACK_REGISTRY_TOKEN: token })
// One inventory per team, as the docs recommend for remote sync
const teamInv = (team, ids) => { const f = 'org-' + team + '.json'; writeFileSync(join(org.root, f), JSON.stringify({ repositories: repos.filter(r => ids.includes(r.id)) })); return f }
const order = [['core', 'Core', ['accounts']], ['money', 'Money', ['payments']], ['apps', 'Apps', ['mobile']], ['ops', 'Ops', ['notifications']]]
let regOk = true
for (const [key, team, ids] of order) { const r = reg(t[key], 'org', 'sync', teamInv(team, ids)); if (!r.ok) { regOk = false; console.log('   sync', team, r.err) } }
check('registry: each team syncs dev and production with its own token', regOk)
check('registry: environments endpoint', JSON.stringify(reg(t.apps, 'org', 'envs').out) === '["dev","production"]', reg(t.apps, 'org', 'envs').out ?? reg(t.apps, 'org', 'envs').err)
const dprod = reg(t.apps, 'org', 'drift', 'dev', 'production').out
check('registry: drift across environments as another team', dprod?.risks?.some(r => r.service === 'payments'), dprod?.risks?.length)
const devToProd = reg(t.coreDev, 'org', 'sync', teamInv('Core', ['accounts']), '--env', 'production')
check('registry: dev-only CI token cannot write production', !devToProd.ok && /HTTP 403$/.test(devToProd.err ?? ''), devToProd.err ?? devToProd.out)
check('registry: dev-only CI token can write dev', reg(t.coreDev, 'org', 'sync', teamInv('Core', ['accounts']), '--env', 'dev').ok)
mkdirSync(join(org.root, 'rogue'), { recursive: true })
writeFileSync(join(org.root, 'rogue', 'accounts.json'), JSON.stringify({ id: 'accounts', team: 'Rogue', description: 'Hijack' }))
const claim = reg(t.rogue, 'org', 'publish', 'rogue/accounts.json', '--env', 'staging')
check('registry: another team cannot claim accounts in a fresh environment', !claim.ok && /HTTP 403$/.test(claim.err ?? ''), claim.err ?? claim.out)
server.kill()

const failed = results.filter(r => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
