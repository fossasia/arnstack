import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { discover, impact, list, publish, remove, search } from '../bin/connect/catalog.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'connect-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function write(fields = {}, name = 'manifest.json') {
    const file = join(root, name)
    writeFileSync(file, JSON.stringify({ id: 'orders', team: 'Store', description: 'Order lookup', ...fields }))
    return file
  }
  return { dir: join(root, 'catalog'), write }
}

test('catalog snapshots survive source deletion, support updates and exclude source paths', t => {
  const { dir, write } = fixture(t)
  assert.deepEqual(list(dir), [])
  const file = write({ contract: '../never-read.yaml', examples: ['private.json'] })
  const first = publish(dir, file)
  assert.deepEqual(list(dir), [first])
  assert.equal(first.contract, '../never-read.yaml')
  assert.ok(!readFileSync(join(dir, 'service-orders.json'), 'utf8').includes(file))
  assert.throws(() => publish(dir, write({}, 'other.json')), /Duplicate/)
  assert.deepEqual(list(dir), [first])
  const updated = publish(dir, write({ version: '2' }))
  rmSync(file)
  assert.deepEqual(list(dir), [updated])
  assert.equal(updated.version, '2')
  assert.equal(remove(dir, 'orders'), true)
  assert.equal(remove(dir, 'orders'), false)
  assert.deepEqual(list(dir), [])
})

test('invalid publications preserve the last valid snapshot', t => {
  const { dir, write } = fixture(t)
  const original = publish(dir, write())
  for (const fields of [
    { id: '../outside' }, { team: '' }, { description: null }, { capabilities: 'find' },
    { consumes: ['../x'] }, { policies: [1] }, { examples: null }, { version: 2 },
    { agent: 'file:///tmp/test' }, { agent: 'https://a:b@example.com' }, { secret: 'token' },
  ]) assert.throws(() => publish(dir, write(fields)))
  const file = write()
  writeFileSync(file, '{')
  assert.throws(() => publish(dir, file), /Invalid JSON/)
  assert.throws(() => remove(dir, '../outside'))
  assert.deepEqual(list(dir), [original])
})

test('concurrent publishers cannot both claim an id', async t => {
  const { dir, write } = fixture(t)
  const script = "import { publish } from './bin/connect/catalog.mjs'; publish(...process.argv.slice(1))"
  const results = await Promise.allSettled(['one', 'two'].map(team =>
    promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, dir, write({ team }, team)])))
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.match(results.find(result => result.status === 'rejected').reason.stderr, /Duplicate|locked/)
  assert.deepEqual(list(dir).map(entry => entry.team), [results[0].status === 'fulfilled' ? 'one' : 'two'])
})

test('discovery filters agents and reverse impact handles cycles, diamonds and missing providers', t => {
  const { dir, write } = fixture(t)
  for (const fields of [
    { id: 'orders', consumes: ['web', 'missing'] },
    { id: 'api', consumes: ['orders'], agent: 'https://example.org/a2a', capabilities: ['Track shipment'] },
    { id: 'cache', consumes: ['orders'] },
    { id: 'web', consumes: ['api', 'cache'] },
    { id: 'other' },
  ]) publish(dir, write(fields, fields.id))
  const entries = list(dir)
  const ids = rows => rows.map(row => row.id)
  assert.deepEqual(ids(search(entries, 'SHIPMENT store')), ['api'])
  assert.deepEqual(ids(discover(entries)), ['api'])
  assert.deepEqual(discover(entries, 'absent'), [])
  assert.deepEqual(ids(impact(entries, 'orders')), ['api', 'cache', 'web'])
  assert.deepEqual(ids(impact(entries, 'missing')), ['orders', 'api', 'cache', 'web'])
})

test('published endpoints follow the same URL restrictions as agent requests', t => {
  const { dir, write } = fixture(t)
  for (const agent of ['http://example.org', 'https://example.org/?', 'https://example.org/#x', 'https://example.org/?key=x']) {
    assert.throws(() => publish(dir, write({ agent })), /HTTPS/)
  }
  for (const agent of ['https://example.org/a2a', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]']) {
    assert.equal(publish(dir, write({ agent })).agent, agent)
  }
})

test('remove and publish preserve unrelated files and malformed snapshots', t => {
  const { dir, write } = fixture(t)
  const source = write()
  publish(dir, source)
  const target = join(dir, 'service-orders.json')
  const { owner, entry } = JSON.parse(readFileSync(target, 'utf8'))
  for (const data of [
    'unrelated text', '{}', JSON.stringify(entry), JSON.stringify({ owner: 'wrong', entry }),
    JSON.stringify({ owner, entry, unrelated: true }), JSON.stringify({ owner, entry: { ...entry, team: null } }),
    JSON.stringify({ owner, entry: { ...entry, id: 'other' } }),
  ]) {
    writeFileSync(target, data)
    assert.throws(() => remove(dir, 'orders'))
    assert.equal(readFileSync(target, 'utf8'), data)
    assert.throws(() => publish(dir, source))
    assert.equal(readFileSync(target, 'utf8'), data)
  }
})

test('catalog mutations refuse symbolic links even to valid snapshots', t => {
  const { dir, write } = fixture(t)
  const source = write()
  publish(dir, source)
  const target = join(dir, 'service-orders.json')
  const backup = join(dir, 'backup')
  writeFileSync(backup, readFileSync(target))
  rmSync(target)
  symlinkSync(backup, target)
  assert.throws(() => publish(dir, source), /regular catalog file/)
  assert.throws(() => remove(dir, 'orders'), /regular catalog file/)
  assert.deepEqual(readFileSync(target), readFileSync(backup))
})
