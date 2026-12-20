import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { migrate } from '../bin/connect/migrate.mjs'

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'migrate-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const config = join(dir, 'upgrade.json')
  const entries = [{ id: 'accounts' }, { id: 'payments', consumes: ['accounts'] },
    { id: 'mobile', consumes: ['payments'] }, { id: 'web', consumes: ['accounts'] }]
  const consumers = {}
  for (const checkout of ['mobile', 'payments']) {
    fs.mkdirSync(join(dir, checkout))
    fs.writeFileSync(join(dir, checkout, 'client.json'), '["/v1","sdk@1"]\n')
    consumers[checkout] = { checkout, edits: [
      { file: 'client.json', from: '/v1', to: '/v2', count: 1 },
      { file: 'client.json', from: 'sdk@1', to: 'sdk@2', count: 1 },
    ] }
  }
  const save = () => fs.writeFileSync(config, JSON.stringify({ provider: 'accounts', consumers }))
  save()
  const path = id => join(dir, id, 'client.json')
  const read = id => fs.readFileSync(path(id), 'utf8')
  return { run: mode => migrate(config, entries, mode), read, path, config, consumers, save, entries }
}

test('review, apply, and restore direct and downstream consumers independently of the live catalog', async t => {
  const { run, read, entries, config } = fixture(t)
  const plan = await run()
  assert.deepEqual(await run(), plan)
  assert.deepEqual(plan.unmapped, ['web'])
  assert.equal(read('mobile'), '["/v1","sdk@1"]\n')
  assert.deepEqual(await run('apply'), { ...plan, mode: 'apply' })
  for (const id of ['mobile', 'payments']) assert.equal(read(id), '["/v2","sdk@2"]\n')
  assert.equal(fs.statSync(config + '.migration.json').mode & 0o777, 0o600)
  await assert.rejects(run(), /backup exists/)
  entries.length = 0
  await run('rollback')
  for (const id of ['mobile', 'payments']) assert.equal(read(id), '["/v1","sdk@1"]\n')
  assert.ok(!fs.existsSync(config + '.migration.json'))
})

test('partial write failure restores earlier checkout and allows retry', async t => {
  const { run, read, path } = fixture(t)
  await run()
  const rename = fs.renameSync
  const mock = t.mock.method(fs, 'renameSync', (src, dest) => {
    if (dest === path('payments')) throw Error('disk full')
    rename(src, dest)
  })
  await assert.rejects(run('apply'), /disk full/)
  assert.equal(read('mobile'), '["/v1","sdk@1"]\n')
  mock.mock.restore()
  await run('apply')
})

test('refuses missing plans and config, catalog, source and rollback drift', async t => {
  const { run, read, path, consumers, save, entries } = fixture(t)
  await assert.rejects(run('apply'), /Missing plan/)
  await run()
  entries.pop()
  await assert.rejects(run('apply'), /plan drift/)
  consumers.mobile.edits[0].to = '/v3'
  save()
  await assert.rejects(run('apply'), /config drift/)
  await run()
  fs.appendFileSync(path('payments'), ' ')
  await assert.rejects(run('apply'), /drift/)
  await run()
  await run('apply')
  fs.appendFileSync(path('mobile'), 'later edit')
  await assert.rejects(run('rollback'), /drift/)
  assert.match(read('mobile'), /later edit/)
  assert.match(read('payments'), /v2/)
})

test('rejects unimpacted checkouts, wrong counts, traversal, git paths, and links', async t => {
  const { run, path, consumers, save, entries } = fixture(t)
  entries[2].consumes = []
  await assert.rejects(run(), /Outside/)
  entries[2].consumes = ['accounts']
  const edit = consumers.mobile.edits[0]
  edit.count = 2
  save()
  await assert.rejects(run(), /match count/)
  edit.count = 1
  fs.symlinkSync(path('payments'), path('mobile') + '.link')
  for (edit.file of ['../payments/client.json', '.git/config', 'client.json.link']) {
    save()
    await assert.rejects(run(), /Unsafe/)
  }
})

test('rollback never trusts a substituted path in the backup', async t => {
  const { run, read, config } = fixture(t)
  await run()
  await run('apply')
  const state = config + '.migration.json'
  const backup = JSON.parse(fs.readFileSync(state, 'utf8'))
  const original = fs.readFileSync(config, 'utf8')
  backup.changes[0].path = config
  fs.writeFileSync(state, JSON.stringify(backup))
  await assert.rejects(run('rollback'), /plan drift/)
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.match(read('mobile'), /v2/)
})

test('rejects a malformed Unicode search string before creating the migration plan', async t => {
  const { consumers, save, run, config } = fixture(t)
  consumers.mobile.edits[0].from = '\ud800'
  save()
  await assert.rejects(run(), /Invalid replacement/)
  assert.equal(fs.existsSync(config + '.migration.json'), false)
})
