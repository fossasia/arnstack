import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { indexServices, environments, syncServices } from '../bin/connect/indexer.mjs'
import { list, publish, validate } from '../bin/connect/catalog.mjs'
import { drift } from '../bin/connect/drift.mjs'
import { registryClient, serveRegistry } from '../bin/connect/registry.mjs'

const cli = fileURLToPath(new URL('../bin/arnstack.mjs', import.meta.url))
const hash = value => createHash('sha256').update(value).digest('hex')

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-env-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (name, data) => {
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
    return file
  }
  const git = (repo, ...args) => execFileSync('git', ['-C', join(dir, repo), ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  function repo(name, branches) {
    mkdirSync(join(dir, name), { recursive: true })
    git(name, 'init', '-q', '-b', 'main')
    git(name, 'config', 'user.email', 'dev@example.org')
    git(name, 'config', 'user.name', 'Dev')
    for (const [branch, files] of Object.entries(branches)) {
      if (branch !== 'main') git(name, 'checkout', '-q', '-b', branch, 'main')
      for (const [file, data] of Object.entries(files)) save(join(name, file), data)
      git(name, 'add', '-A')
      git(name, 'commit', '-q', '--allow-empty', '-m', branch)
    }
    git(name, 'checkout', '-q', 'main')
  }
  const run = (args, env = {}) => {
    const vars = { ...process.env, ...env }
    for (const key of ['ARNSTACK_REGISTRY', 'ARNSTACK_REGISTRY_TOKEN', 'ARNSTACK_ENV']) if (!Object.hasOwn(env, key)) delete vars[key]
    return JSON.parse(execFileSync(process.execPath, [cli, ...args], { cwd: dir, env: vars, stdio: ['ignore', 'pipe', 'pipe'] }).toString())
  }
  return { dir, save, git, repo, run }
}

const api = paths => 'openapi: 3.0.0\npaths:\n' + paths.map(p => `  ${p}:\n    get: {}\n`).join('')

function bank(w) {
  w.repo('accounts', {
    main: { 'openapi.yaml': api(['/v1/accounts/{id}', '/v1/accounts/{id}/statement']), 'db.sql': 'CREATE TABLE balances (id INT);' },
    develop: { 'openapi.yaml': api(['/v1/accounts/{id}', '/v2/accounts/{id}']) },
  })
  w.repo('payments', {
    main: { 'pay.js': 'export const get = id => fetch(`${BASE}/v1/accounts/${id}`)\n' },
    develop: { 'pay.js': 'export const get = id => fetch(`${BASE}/v2/accounts/${id}`)\n' },
  })
  w.repo('reports', { main: { 'r.py': 'import requests\nrequests.get(f"{A}/v1/accounts/{x}/statement")\n' } })
  const refs = { production: 'main', dev: 'develop' }
  return w.save('org.json', { repositories: [
    { path: 'accounts', id: 'accounts', team: 'Core', description: 'Accounts', refs },
    { path: 'payments', id: 'payments', team: 'Money', description: 'Payments', refs },
    { path: 'reports', id: 'reports', team: 'Ops', description: 'Reports', refs: { production: 'main' } },
  ] })
}

test('refs index each environment from its branch without touching checkouts', async t => {
  const w = workspace(t)
  const config = bank(w)
  writeFileSync(join(w.dir, 'payments', 'pay.js'), 'uncommitted edit')
  const state = () => ['accounts', 'payments'].map(r => w.git(r, 'rev-parse', 'HEAD') + w.git(r, 'status', '--porcelain') + w.git(r, 'symbolic-ref', 'HEAD'))
  const before = state()
  assert.deepEqual(environments(config), ['dev', 'production'])
  const prod = await indexServices(config, { env: 'production' })
  const dev = await indexServices(config, { env: 'dev' })
  assert.deepEqual(state(), before)
  const byId = result => Object.fromEntries(result.entries.map(entry => [entry.id, entry]))
  const [p, d] = [byId(prod), byId(dev)]
  assert.equal(p.accounts.commit, w.git('accounts', 'rev-parse', 'main'))
  assert.equal(d.accounts.commit, w.git('accounts', 'rev-parse', 'develop'))
  assert.deepEqual([p.accounts.ref, p.accounts.environment, d.accounts.ref, d.accounts.environment], ['main', 'production', 'develop', 'dev'])
  assert.deepEqual(p.payments.calls, ['accounts GET /v1/accounts/{id}'])
  assert.deepEqual(d.payments.calls, ['accounts GET /v2/accounts/{id}'])
  assert.deepEqual(p.accounts.datastores, ['table balances'])
  assert.deepEqual(p.reports.calls, ['accounts GET /v1/accounts/{id}/statement'])
  assert.equal(d.reports, undefined)
  assert.deepEqual(dev.skipped, [{ path: 'reports', environment: 'dev', reason: 'no ref for this environment' }])
  // Without an environment the working tree is read, and a dirty tree records no commit.
  const tree = byId(await indexServices(config))
  assert.equal(tree.payments.ref, 'main')
  assert.equal(tree.payments.commit, undefined)
  assert.equal(tree.accounts.commit, w.git('accounts', 'rev-parse', 'HEAD'))
  await assert.rejects(indexServices(w.save('bad.json', { repositories: [{ path: 'accounts', id: 'accounts', team: 'Core', description: 'x', refs: { dev: '--output=x' } }] }), { env: 'dev' }), /Invalid ref/)
  await assert.rejects(indexServices(config, { env: 'Bad Env' }), /Invalid environment/)
})

test('sync keeps environments side by side and drift reports promotion risks', async t => {
  const w = workspace(t)
  bank(w)
  const catalog = join(w.dir, 'catalog')
  const env = { ARNSTACK_CATALOG: catalog }
  const synced = w.run(['org', 'sync', 'org.json'], env)
  assert.deepEqual(Object.keys(synced.environments), ['dev', 'production'])
  assert.deepEqual(w.run(['org', 'envs'], env), ['dev', 'production'])
  assert.deepEqual(w.run(['org', 'list', '--env', 'production'], env).map(e => e.id), ['accounts', 'payments', 'reports'])
  assert.deepEqual(w.run(['org', 'list'], { ...env, ARNSTACK_ENV: 'dev' }).map(e => e.id), ['accounts', 'payments'])
  assert.deepEqual(w.run(['org', 'list'], env), [])
  const report = w.run(['org', 'drift', 'dev', 'production'], env)
  assert.deepEqual(report.order, ['accounts', 'payments'])
  assert.deepEqual(report.removed, ['reports'])
  assert.deepEqual(report.risks.map(r => [r.kind, r.service, r.provider ?? r.consumer, r.call]), [
    ['breaks-consumer', 'accounts', 'reports', 'GET /v1/accounts/{id}/statement'],
    ['needs-provider', 'payments', 'accounts', 'GET /v2/accounts/{id}'],
  ])
  assert.match(report.risks[1].advice, /Promote accounts before payments/)
  assert.throws(() => w.run(['org', 'drift', 'dev', 'dev'], env))
})

test('drift distinguishes migrated consumers, unserved calls and missing providers', () => {
  const entry = (id, capabilities = [], calls = [], consumes = []) => validate({ id, team: 'T', description: id, capabilities, calls, consumes })
  const prod = [entry('a', ['GET /old/{id}', 'GET /keep']), entry('b', [], ['a GET /old/{id}'], ['a']), entry('c', [], ['a GET /old/{id}'], ['a'])]
  const dev = [entry('a', ['GET /keep']), entry('b', [], ['a GET /keep'], ['a']), entry('c', [], ['* GET /old/{}'], []), entry('d', [], [], ['z'])]
  const report = drift('dev', dev, 'production', prod)
  const by = kind => report.risks.filter(r => r.kind === kind)
  assert.deepEqual(by('breaks-consumer').map(r => [r.consumer, /first or together/.test(r.advice)]), [['b', true], ['c', false]])
  assert.deepEqual(by('unserved-call').map(r => [r.service, r.provider]), [['c', 'a']])
  assert.deepEqual(by('missing-provider').map(r => [r.service, r.provider]), [['d', 'z']])
  assert.deepEqual(report.added, ['d'])
  assert.deepEqual(report.changed.find(c => c.id === 'a').capabilities, { added: [], removed: ['GET /old/{id}'] })
})

test('routes already published elsewhere resolve calls from a single-team inventory', async t => {
  const w = workspace(t)
  w.save('accounts/openapi.json', { openapi: '3.0.0', paths: { '/v1/accounts/{id}': { get: {} } } })
  w.save('payments/pay.js', 'fetch(`${BASE}/v1/accounts/${id}`)\nfetch(`${BASE}/v1/ledger/${id}`)\nfetch("https://api.stripe.com/v1/charges", { method: "POST" })\n')
  const core = w.save('core.json', { repositories: [{ path: 'accounts', id: 'accounts', team: 'Core', description: 'A' }] })
  const money = w.save('money.json', { repositories: [{ path: 'payments', id: 'payments', team: 'Money', description: 'P' }] })
  const dir = join(w.dir, 'catalog')
  await syncServices(core, (_, file) => publish(dir, file))
  const alone = await indexServices(money)
  assert.deepEqual(alone.entries[0].consumes, [])
  const { entries, evidence } = await syncServices(money, (_, file) => publish(dir, file), { known: list(dir) })
  assert.deepEqual(entries[0].consumes, ['accounts'])
  assert.deepEqual(entries[0].calls, ['* GET /v1/ledger/{}', 'accounts GET /v1/accounts/{id}'])
  assert.ok(evidence.some(e => e.kind === 'http-unresolved' && e.route === '/v1/ledger/{}'))
})

test('manifests validate environment metadata and publication into a namespace', async t => {
  const w = workspace(t)
  const base = { id: 'a', team: 'T', description: 'd' }
  assert.throws(() => validate({ ...base, environment: 'Prod' }), /environment/)
  assert.throws(() => validate({ ...base, commit: 'abc' }), /commit/)
  assert.throws(() => validate({ ...base, ref: 'a..b' }), /ref/)
  assert.throws(() => validate({ ...base, calls: 'x' }), /array/)
  assert.deepEqual(Object.keys(validate(base)), ['id', 'team', 'description', 'capabilities', 'consumes', 'policies', 'examples'])
  const dir = join(w.dir, 'catalog')
  assert.throws(() => publish(dir, w.save('prod.json', { ...base, environment: 'production' })), /does not match/)
  assert.equal(publish(dir, w.save('a.json', base), { environment: 'dev' }).environment, 'dev')
  assert.throws(() => publish(dir, w.save('b.json', { ...base, id: 'b', environment: 'production' }), { environment: 'dev' }), /does not match/)
})

test('registry namespaces environments, limits writers and keeps one owner per id', async t => {
  const w = workspace(t)
  const db = join(w.dir, 'reg.db')
  // A registry created before environments existed.
  const { DatabaseSync } = await import('node:sqlite')
  const old = new DatabaseSync(db)
  old.exec(`CREATE TABLE services(id TEXT PRIMARY KEY, team TEXT NOT NULL, manifest TEXT);
    CREATE TABLE audit(seq INTEGER PRIMARY KEY, time TEXT DEFAULT CURRENT_TIMESTAMP, subject TEXT, team TEXT, action TEXT, service TEXT, provider TEXT, status INTEGER, allowed INTEGER);`)
  old.prepare('INSERT INTO services VALUES (?, ?, ?)').run('legacy', 'Core', JSON.stringify(validate({ id: 'legacy', team: 'Core', description: 'old' })))
  old.close()
  const all = ['read', 'write', 'check', 'audit']
  const config = w.save('registry.json', { database: 'reg.db', port: 0, tokens: [
    { subject: 'core', team: 'Core', scopes: all, sha256: hash('core') },
    { subject: 'core-dev', team: 'Core', scopes: ['read', 'write'], sha256: hash('core-dev'), environments: ['dev'] },
    { subject: 'other', team: 'Other', scopes: ['read', 'write'], sha256: hash('other') },
  ] })
  const server = await serveRegistry(config)
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port
  const client = (token, env) => registryClient(url, token, env)
  const manifest = (name, data) => w.save(name, data)
  const accounts = { id: 'accounts', team: 'Core', description: 'A' }
  assert.deepEqual((await client('core').list()).map(e => e.id), ['legacy'])
  assert.equal((await client('core', 'production').publish(manifest('p.json', { ...accounts, description: 'prod' }))).environment, 'production')
  assert.equal((await client('core-dev', 'dev').publish(manifest('d.json', { ...accounts, description: 'dev' }))).environment, 'dev')
  await assert.rejects(client('core-dev', 'production').publish(manifest('p2.json', accounts)), /403/)
  await assert.rejects(client('core-dev').publish(manifest('p3.json', accounts)), /403/)
  await assert.rejects(client('other', 'staging').publish(manifest('o.json', { ...accounts, team: 'Other' })), /403/)
  await assert.rejects(client('core', 'dev').publish(manifest('x.json', { ...accounts, environment: 'production' })), /400/)
  assert.deepEqual((await client('core', 'production').list()).map(e => e.description), ['prod'])
  assert.deepEqual((await client('core', 'dev').list()).map(e => e.description), ['dev'])
  assert.deepEqual(await client('other').environments(), ['dev', 'production'])
  assert.equal(await client('core-dev', 'dev').remove('accounts'), true)
  assert.deepEqual((await client('core', 'production').list()).map(e => e.id), ['accounts'])
  const audit = await client('core').audit()
  assert.ok(audit.some(row => row.env === 'dev' && row.action === 'remove' && row.status === 200))
  assert.ok(audit.some(row => row.env === 'production' && row.subject === 'core-dev' && row.status === 403))
  const raw = await fetch(url + '/env/dev/audit', { headers: { authorization: 'Bearer core' } })
  assert.equal(raw.status, 404)
})

test('a service in a monorepo subdirectory indexes only its own subtree at a ref', async t => {
  const w = workspace(t)
  w.repo('mono', { main: {
    'svc-a/openapi.yaml': api(['/a/items']),
    'svc-b/openapi.yaml': api(['/b/things']),
    'svc-b/call.js': 'fetch("/a/items")\n',
  } })
  const config = w.save('mono.json', { repositories: [
    { path: 'mono/svc-a', id: 'svc-a', team: 'A', description: 'A', refs: { production: 'main' } },
    { path: 'mono/svc-b', id: 'svc-b', team: 'B', description: 'B', refs: { production: 'main' } },
    { path: 'mono/svc-c', id: 'svc-c', team: 'C', description: 'C', refs: { production: 'main' } },
  ] })
  mkdirSync(join(w.dir, 'mono', 'svc-c'))
  const result = await indexServices(config, { env: 'production' })
  const byId = Object.fromEntries(result.entries.map(entry => [entry.id, entry]))
  assert.deepEqual(byId['svc-a'].capabilities, ['GET /a/items'])
  assert.deepEqual(byId['svc-b'].consumes, ['svc-a'])
  assert.deepEqual(result.skipped, [{ path: 'mono/svc-c', environment: 'production', reason: 'path missing at main' }])
})

test('snapshots skip tree entries that Windows would read as separators or drives', async t => {
  const w = workspace(t)
  w.repo('svc', { main: { 'openapi.yaml': api(['/ok']) } })
  const blob = execFileSync('git', ['-C', join(w.dir, 'svc'), 'hash-object', '-w', '--stdin'], { input: 'x\n' }).toString().trim()
  const base = w.git('svc', 'rev-parse', 'main^{tree}')
  const listing = execFileSync('git', ['-C', join(w.dir, 'svc'), 'ls-tree', '-z', base]).toString()
  const tree = execFileSync('git', ['-C', join(w.dir, 'svc'), 'mktree', '-z'], {
    input: listing + `100644 blob ${blob}\tsrc\\..\\..\\..\\escape.js\x00100644 blob ${blob}\tC:evil.js\x00`,
  }).toString().trim()
  const commit = execFileSync('git', ['-C', join(w.dir, 'svc'), 'commit-tree', tree, '-p', 'main', '-m', 'odd names'],
    { env: { ...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@b', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@b' } }).toString().trim()
  w.git('svc', 'update-ref', 'refs/heads/odd', commit)
  const config = w.save('odd.json', { repositories: [{ path: 'svc', id: 'svc', team: 'T', description: 'S', refs: { production: 'odd' } }] })
  const result = await indexServices(config, { env: 'production' })
  assert.deepEqual(result.entries[0].capabilities, ['GET /ok'])
  assert.ok(!result.evidence.some(item => /escape|evil/.test(item.file ?? '')))
})

test('"default" is reserved for the unnamed namespace', () => {
  assert.throws(() => drift('default', [], 'production', []), /Invalid environment/)
})

test('drift does not flag an unresolved call whose live owner is absent from the candidate', () => {
  const unserved = drift('dev', [validate({ id: 'billing', team: 'T', description: 'B', calls: ['* GET /r/summary'] })],
    'production', [validate({ id: 'reports', team: 'T', description: 'R', capabilities: ['GET /r/summary'] })])
  // reports is not in dev, so promoting billing keeps the live route.
  assert.deepEqual(unserved.risks, [])
})

test('drift ignores descriptive capabilities and recognizes contract-only services', () => {
  const provider = validate({ id: 'bank', team: 'T', description: 'Bank', capabilities: ['balances'], contract: 'GET /balances/{id} returns amount' })
  const consumer = validate({ id: 'app', team: 'T', description: 'App', calls: ['bank GET /balances/{id}'] })
  assert.deepEqual(drift('dev', [provider, consumer], 'prod', [provider, consumer]).risks, [])
  const updated = { ...provider, contract: 'POST /balances/{id}' }
  const report = drift('dev', [updated, consumer], 'prod', [provider, consumer])
  assert.ok(report.risks.some(r => r.kind === 'breaks-consumer'))
  assert.deepEqual(report.order, ['bank'])
})

test('a ref snapshot reads a service folder that exists only on that branch, including executable files', async t => {
  const w = workspace(t)
  w.repo('mono', { main: { 'readme.md': 'x' }, develop: {
    'svc-new/openapi.yaml': api(['/new/items']),
    'svc-new/run.sh': '#!/bin/sh\n',
    'svc-user/client.js': 'fetch("/new/items")\n',
  } })
  // An executable source file keeps its inferred dependency.
  w.git('mono', 'checkout', '-q', 'develop')
  chmodSync(join(w.dir, 'mono', 'svc-user', 'client.js'), 0o755)
  w.git('mono', 'add', 'svc-user/client.js')
  w.git('mono', 'commit', '-q', '-m', 'executable')
  w.git('mono', 'checkout', '-q', 'main')
  assert.equal(w.git('mono', 'ls-tree', 'develop', 'svc-user/client.js').split(' ')[0], '100755')
  const refs = { dev: 'develop' }
  const config = w.save('mono.json', { repositories: [
    { path: 'mono/svc-new', id: 'svc-new', team: 'A', description: 'A', refs },
    { path: 'mono/svc-user', id: 'svc-user', team: 'B', description: 'B', refs },
  ] })
  const result = await indexServices(config, { env: 'dev' })
  const byId = Object.fromEntries(result.entries.map(entry => [entry.id, entry]))
  assert.deepEqual(byId['svc-new'].capabilities, ['GET /new/items'])
  assert.deepEqual(byId['svc-user'].consumes, ['svc-new'])
  assert.equal(byId['svc-new'].commit, w.git('mono', 'rev-parse', 'develop'))
  // Working-tree indexing still requires the folder to exist.
  await assert.rejects(indexServices(config), /ENOENT|no such file/)
})

test('untracked files keep working-tree provenance from claiming HEAD', async t => {
  const w = workspace(t)
  w.repo('svc', { main: { 'openapi.yaml': api(['/x']) } })
  const config = w.save('svc.json', { repositories: [{ path: 'svc', id: 'svc', team: 'T', description: 'S' }] })
  assert.equal((await indexServices(config)).entries[0].commit, w.git('svc', 'rev-parse', 'HEAD'))
  w.save('svc/extra.js', 'fetch("/x")\n')
  const entry = (await indexServices(config)).entries[0]
  assert.equal(entry.commit, undefined)
  assert.equal(entry.ref, 'main')
})

test('drift matches methods for remaining calls and resolves stored wildcard calls in the target', () => {
  const entry = (id, capabilities = [], calls = []) => validate({ id, team: 'T', description: id, capabilities, calls })
  // b moved from GET to DELETE on the same path: the GET it relied on is gone, not "still called".
  const prod = [entry('a', ['GET /x/{id}', 'DELETE /x/{id}']), entry('b', [], ['a GET /x/{id}']),
    // c recorded its call before a published the route, so it is stored unresolved.
    entry('c', [], ['* GET /x/{}']), entry('d', [], ['* ANY /x/{}'])]
  const dev = [entry('a', ['DELETE /x/{id}']), entry('b', [], ['a DELETE /x/{id}']), entry('c', [], ['* GET /x/{}']), entry('d', [], ['* ANY /x/{}'])]
  const breaks = drift('dev', dev, 'production', prod).risks.filter(r => r.kind === 'breaks-consumer')
  assert.deepEqual(breaks.map(r => [r.consumer, /first or together/.test(r.advice)]).sort(), [['b', true], ['c', false]])
  // Two live providers for one wildcard call stay ambiguous and are not attributed.
  const twice = [...prod, entry('e', ['GET /x/{id}'])]
  assert.deepEqual(drift('dev', [...dev, entry('e', ['GET /x/{id}'])], 'production', twice).risks.filter(r => r.consumer === 'c'), [])
})

test('agent registration is scoped, write-only registry tokens can sync, and taken IDs conflict', async t => {
  const w = workspace(t)
  const all = ['read', 'write', 'check']
  const config = w.save('registry.json', { database: 'reg.db', port: 0, tokens: [
    { subject: 'core', team: 'Core', scopes: all, sha256: hash('core') },
    { subject: 'writer', team: 'Core', scopes: ['write'], sha256: hash('writer') },
    { subject: 'other', team: 'Other', scopes: all, sha256: hash('other') },
  ] })
  const server = await serveRegistry(config)
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port
  w.save('svc/openapi.json', { openapi: '3.0.0', paths: { '/v1/x': { get: {} } } })
  const inventory = w.save('org.json', { repositories: [{ path: 'svc', id: 'svc', team: 'Core', description: 'S' }] })
  const { connect } = await import('../bin/connect/cli.mjs')
  // In process: the registry runs in this process, so a blocking child process would deadlock it.
  const saved = { registry: process.env.ARNSTACK_REGISTRY, token: process.env.ARNSTACK_REGISTRY_TOKEN }
  t.after(() => {
    for (const [key, value] of [['ARNSTACK_REGISTRY', saved.registry], ['ARNSTACK_REGISTRY_TOKEN', saved.token]])
      if (value === undefined) delete process.env[key]; else process.env[key] = value
  })
  Object.assign(process.env, { ARNSTACK_REGISTRY: url, ARNSTACK_REGISTRY_TOKEN: 'writer' })
  assert.equal((await connect(['org', 'sync', inventory, '--env', 'dev'])).entries[0].id, 'svc')
  assert.deepEqual((await registryClient(url, 'core', 'dev').list()).map(e => e.id), ['svc'])
  // Another team registering an agent under a taken ID gets a conflict, not a permission error.
  const agent = validate({ id: 'svc', team: 'Other', description: 'x', agent: 'http://127.0.0.1:9/a2a' })
  await assert.rejects(registryClient(url, 'other', 'dev').register(agent), /HTTP 409/)
  await assert.rejects(registryClient(url, 'other', 'dev').register({ ...agent, team: 'Core' }), /HTTP 403/)
  // A local registration in an environment stores that environment.
  const catalog = join(w.dir, 'catalog')
  mkdirSync(catalog)
  const { serveAgent } = await import('../bin/connect/a2a.mjs')
  const card = await serveAgent({ id: 'helper', team: 'Core', description: 'Helps' }, { port: 0 })
  t.after(() => new Promise(resolve => card.close(resolve)))
  delete process.env.ARNSTACK_REGISTRY
  const entry = await connect(['agent', 'register', 'helper', 'Core', '--url', card.agentUrl, '--catalog', catalog, '--env', 'dev'])
  assert.equal(entry.environment, 'dev')
  assert.equal(list(join(catalog, 'env', 'dev'))[0].environment, 'dev')
})
