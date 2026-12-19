import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import fs from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { impact, serviceId } from './catalog.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
const inGit = path => path.split(/[\\/]/).some(part => /^\.git$/i.test(part))

function inspect(path) {
  const stat = fs.lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(path) !== path || inGit(path))
    throw Error('Unsafe migration path: ' + path)
  return stat
}

function read(path) {
  inspect(path)
  const bytes = fs.readFileSync(path)
  if (!isUtf8(bytes) || bytes.includes(0))
    throw Error('Expected UTF-8 text: ' + path)
  return bytes.toString()
}

// Stage in the same directory so each individual replacement is atomic.
function replace(path, text, mode = 0o600, expected) {
  const temp = join(dirname(path), '.arnstack-' + randomUUID())
  try {
    fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
    if (expected !== undefined) {
      const target = inspect(path)
      const staged = fs.statSync(temp)
      if (target.uid !== staged.uid || target.gid !== staged.gid)
        fs.chownSync(temp, target.uid, target.gid)
      if (read(path) !== expected || (target.mode & 0o777) !== mode) throw Error('Migration drift: ' + path)
    }
    fs.chmodSync(temp, mode)
    fs.renameSync(temp, path)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

function targets({ consumers }, config, state) {
  if (!consumers || typeof consumers !== 'object' || Array.isArray(consumers) || !Object.keys(consumers).length)
    throw Error('Expected a nonempty consumers map')
  const seen = new Set([config, state])
  const files = []
  for (const id of Object.keys(consumers).sort()) {
    serviceId(id)
    const { checkout, edits } = consumers[id]
    if (typeof checkout !== 'string' || !checkout.trim() || !Array.isArray(edits) || !edits.length)
      throw Error('Expected checkout and edits for ' + id)
    const root = fs.realpathSync(resolve(dirname(config), checkout))
    if (inGit(root) || !fs.statSync(root).isDirectory()) throw Error('Unsafe checkout: ' + checkout)
    const grouped = new Map()
    for (const edit of edits) {
      const { file, from, to, count } = edit
      if (typeof file !== 'string' || file.includes('\\') || file.includes(':') ||
          file.split('/').some(part => ['', '.', '..'].includes(part)) || inGit(file))
        throw Error('Unsafe migration path: ' + file)
      if (typeof from !== 'string' || !from || typeof to !== 'string' || !to || from === to ||
          !Number.isSafeInteger(count) || count < 1 || /\0/.test(from + to) || !from.isWellFormed() || !to.isWellFormed())
        throw Error('Invalid replacement in ' + file)
      if (!grouped.has(file)) grouped.set(file, [])
      grouped.get(file).push({ from, to, count })
    }
    for (const [file, rules] of grouped) {
      const path = join(root, file)
      if (seen.has(path)) throw Error('Duplicate or reserved migration path: ' + path)
      seen.add(path)
      inspect(path)
      files.push({ id, file, path, rules })
    }
  }
  return files
}

function change({ path, rules }, before) {
  let after = before
  for (const { from, to, count } of rules) {
    const pieces = after.split(from)
    if (pieces.length !== count + 1) throw Error('Unexpected match count in ' + path)
    after = pieces.join(to)
  }
  if (after === before) throw Error('No change in ' + path)
  if (path.endsWith('.json')) JSON.parse(after)
  return after
}

function writeChecked(file, expected, text, written) {
  const { path, mode } = file
  replace(path, text, mode, expected)
  written?.push(file)
  if (read(path) !== text) throw Error('Verification failed: ' + path)
}

// A crash can leave a mix of original and migrated files. Never overwrite a third state.
function restore(files) {
  for (const { path, before, after, mode } of files) {
    const current = read(path)
    if ((current !== before && current !== after) || (inspect(path).mode & 0o777) !== mode)
      throw Error('Rollback drift: ' + path)
  }
  for (const file of files.toReversed()) {
    if (read(file.path) !== file.before) writeChecked(file, file.after, file.before)
  }
}

export async function migrate(configFile, entries, mode = 'plan') {
  if (!['plan', 'apply', 'rollback'].includes(mode)) throw Error('Invalid migration mode')
  const config = fs.realpathSync(configFile)
  const state = config + '.migration.json'
  const lock = state + '.lock'
  inspect(config)
  fs.mkdirSync(lock, { mode: 0o700 })
  try {
    const source = read(config)
    const spec = JSON.parse(source)
    const provider = serviceId(spec.provider)
    const exists = fs.lstatSync(state, { throwIfNoEntry: false })
    const saved = exists && JSON.parse(read(state))
    if (exists && saved?.format !== 'arnstack-migration-v1') throw Error('Invalid migration state')
    const rollback = mode === 'rollback'
    if (rollback && !saved?.originals) throw Error('No migration backup')
    if (!rollback && saved?.originals) throw Error('Migration backup exists, rollback or archive it first')
    if (mode !== 'plan' && saved?.config !== hash(source)) throw Error('Missing plan or config drift')

    // Recovery uses the reviewed config and snapshot even if the catalog has changed.
    const affected = rollback ? saved.affected : impact(entries, provider).map(e => e.id).sort()
    if (!rollback && !entries.some(e => e.id === provider)) throw Error('Unknown provider: ' + provider)
    const files = targets(spec, config, state)
    const changes = files.map((target, index) => {
      const { id, file, path, rules } = target
      if (!affected.includes(id)) throw Error('Outside provider impact: ' + id)
      const before = rollback ? saved.originals[index] : read(path)
      const permissions = inspect(path).mode & 0o777
      if (mode !== 'plan' && saved.changes[index]?.before !== hash(before)) throw Error('Migration drift: ' + path)
      const after = change(target, before)
      Object.assign(target, { before, after, mode: permissions })
      return { id, file, path, rules, before: hash(before), after: hash(after), permissions }
    })
    const plan = { format: 'arnstack-migration-v1', config: hash(source), affected, changes }
    if (mode === 'plan') {
      replace(state, JSON.stringify(plan))
    } else {
      if (JSON.stringify({ ...saved, originals: undefined }) !== JSON.stringify(plan))
        throw Error('Migration plan drift')
      if (rollback) {
        restore(files)
        fs.unlinkSync(state)
      } else {
        replace(state, JSON.stringify({ ...plan, originals: files.map(f => f.before) }))
        const written = []
        try {
          for (const file of files) writeChecked(file, file.before, file.after, written)
          for (const file of files) {
            if (read(file.path) !== file.after) throw Error('Verification failed: ' + file.path)
          }
        } catch (error) {
          try {
            restore(written)
            replace(state, JSON.stringify(plan))
          } catch (recovery) {
            throw Error(error.message + '. Backup retained, retry --rollback: ' + recovery.message)
          }
          throw error
        }
      }
    }
    return { mode, provider, changes, unmapped: affected.filter(id => !Object.hasOwn(spec.consumers, id)) }
  } finally {
    fs.rmdirSync(lock)
  }
}
