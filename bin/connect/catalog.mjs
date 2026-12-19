import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { agentUrl } from './protocols.mjs'

const arrays = ['capabilities', 'consumes', 'policies', 'examples']
const optional = ['version', 'contract', 'agent']
const fields = new Set(['id', 'team', 'description', ...arrays, ...optional])
const identifier = /^[a-z0-9][a-z0-9._-]{0,63}$/

export function serviceId(value) {
  if (typeof value !== 'string' || !identifier.test(value)) throw new Error('Invalid service id')
  return value
}

function text(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Expected a nonempty string for ${field}`)
  return value.trim()
}

export function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a service manifest object')
  for (const key of Object.keys(data)) {
    if (!fields.has(key)) throw new Error(`Unknown manifest field: ${key}`)
  }
  const entry = { id: serviceId(data.id), team: text(data.team, 'team'), description: text(data.description, 'description') }
  for (const field of arrays) {
    const items = Object.hasOwn(data, field) ? data[field] : []
    if (!Array.isArray(items)) throw new Error(`Expected an array for ${field}`)
    entry[field] = items.map(item => field === 'consumes' ? serviceId(item) : text(item, field))
  }
  for (const field of optional) {
    if (Object.hasOwn(data, field)) entry[field] = text(data[field], field)
  }
  if (entry.agent) agentUrl(entry.agent)
  return entry
}

function readJSON(file) {
  const raw = readFileSync(file, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('Invalid JSON in service manifest or catalog')
  }
}

// Serialize the ownership check, replacement and removal for each service.
function mutate(dir, id, action) {
  const file = join(dir, `service-${serviceId(id)}.json`)
  const lock = file + '.lock'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    mkdirSync(lock)
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Service ${id} is locked, retry later`)
    throw error
  }
  try {
    return action(file, snapshot(file))
  } finally {
    rmdirSync(lock)
  }
}

function snapshot(file) {
  try {
    if (!lstatSync(file).isFile()) throw new Error('Expected a regular catalog file')
    const record = readJSON(file)
    if (typeof record?.owner !== 'string' || !/^[a-f0-9]{64}$/.test(record.owner) ||
        Object.keys(record).length !== 2 || !Object.hasOwn(record, 'entry')) {
      throw new Error('Invalid catalog snapshot')
    }
    const entry = validate(record.entry)
    if (basename(file) !== `service-${entry.id}.json`) throw new Error('Mismatched catalog service id')
    return { owner: record.owner, entry }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return undefined
  }
}

export function publish(dir, file) {
  const source = realpathSync(file)
  const entry = validate(readJSON(source))
  const owner = createHash('sha256').update(source).digest('hex')
  return mutate(dir, entry.id, (target, prior) => {
    if (prior !== undefined && prior.owner !== owner) throw new Error(`Duplicate service id: ${entry.id}`)
    const temp = target + '.' + randomUUID()
    try {
      writeFileSync(temp, JSON.stringify({ owner, entry }), { flag: 'wx', mode: 0o600 })
      renameSync(temp, target)
    } finally {
      rmSync(temp, { force: true })
    }
    return entry
  })
}

export function remove(dir, id) {
  return mutate(dir, id, (file, prior) => {
    if (!prior) return false
    rmSync(file)
    return true
  })
}

export function list(dir) {
  let names
  try {
    names = readdirSync(dir)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const entries = []
  for (const name of names) {
    if (!/^service-[a-z0-9][a-z0-9._-]{0,63}\.json$/.test(name)) continue
    const record = snapshot(join(dir, name))
    if (record === undefined) continue // Removed while listing.
    entries.push(record.entry)
  }
  return entries.sort((a, b) => a.id.localeCompare(b.id, 'en'))
}

export function search(entries, query = '') {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter(entry => {
    const content = Object.values(entry).flat().join(' ').toLowerCase()
    return terms.every(term => content.includes(term))
  })
}

export function impact(entries, id) {
  const consumers = new Map()
  for (const entry of entries) {
    for (const dependency of entry.consumes ?? []) {
      if (!consumers.has(dependency)) consumers.set(dependency, [])
      consumers.get(dependency).push(entry)
    }
  }
  const seen = new Set([serviceId(id)])
  const result = []
  for (const dependency of seen) {
    for (const entry of consumers.get(dependency) ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      result.push(entry)
    }
  }
  return result
}

export function discover(entries, query = '') {
  return search(entries.filter(entry => entry.agent), query)
}
