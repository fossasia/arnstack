import { getSupportedAgents, installSkills, listSkills, resolveSource } from 'skills'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const defaultAgents = ['codex', 'claude-code', 'antigravity-cli']
const conflictModes = ['skip', 'rename', 'overwrite']
const prefixPattern = /^[a-z0-9][a-z0-9-]*$/
const arnstackSourcePattern = /(^|[\\/])(fossasia\/arnstack|ArnavBallinCode\/arnstack)([\\/]|$)|(^|[\\/])arnstack([\\/]skills)?$/i

function readJson(path) {
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size > 1024 * 1024) return {}
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return {}
  }
}

export function isArnstackSource(sourceValue, currentSource) {
  if (typeof sourceValue !== 'string' || !sourceValue) return false
  if (currentSource && resolve(sourceValue) === resolve(currentSource)) return true
  return arnstackSourcePattern.test(sourceValue)
}

function lockEntries(cwd, scope) {
  const path = scope === 'global'
    ? join(homedir(), '.agents', '.skill-lock.json')
    : join(cwd, 'skills-lock.json')
  const data = readJson(path)
  return data?.skills && typeof data.skills === 'object' ? data.skills : {}
}

function agentSkillDirs(cwd, scope, targetAgents) {
  const dirs = new Set()
  dirs.add(scope === 'global' ? join(homedir(), '.agents', 'skills') : join(cwd, '.agents', 'skills'))
  const supported = new Map(getSupportedAgents().map(agent => [agent.id, agent]))
  for (const id of targetAgents) {
    const info = supported.get(id)
    if (!info) continue
    if (scope === 'global' && info.globalSkillsDir) dirs.add(info.globalSkillsDir)
    else if (scope === 'project' && info.projectSkillsDir) dirs.add(join(cwd, info.projectSkillsDir))
  }
  return [...dirs]
}

async function detectExisting(cwd, scope, targetAgents, source) {
  const locks = lockEntries(cwd, scope)
  const existing = new Map()
  const classify = name => {
    const entry = locks[name]
    if (!entry) return scope === 'global' ? 'user' : 'project'
    return isArnstackSource(entry.source, source) ? 'arnstack' : 'external'
  }

  if (existsSync(cwd)) {
    try {
      const listed = await listSkills({ cwd, scope, agents: targetAgents })
      for (const skill of listed.skills) {
        const owner = skill.source
          ? (isArnstackSource(skill.source, source) ? 'arnstack' : 'external')
          : classify(skill.name)
        existing.set(skill.name, { name: skill.name, path: skill.path, owner, source: skill.source, renamedFrom: skill.renamedFrom })
      }
    } catch {
      // Fall back to direct directory inspection when a target directory or lockfile is unreadable.
    }
  }

  for (const dir of agentSkillDirs(cwd, scope, targetAgents)) {
    if (!existsSync(dir)) continue
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isSymbolicLink())) continue
      const full = join(dir, entry.name)
      try {
        if (!readdirSync(full).length) continue
      } catch {
        continue
      }
      if (!existing.has(entry.name)) {
        existing.set(entry.name, { name: entry.name, path: full, owner: classify(entry.name) })
      }
    }
  }

  return existing
}

export async function listBundledSkills(source) {
  const handle = await resolveSource(source)
  try {
    return handle.skills.map(skill => ({ name: skill.name, description: skill.description }))
  } finally {
    await handle.dispose()
  }
}

export async function planSkillInstall({ source, cwd, scope, requestedSkills, agents, onConflict = 'skip', prefix }) {
  if (!conflictModes.includes(onConflict)) {
    throw Error(`Choose --on-conflict from ${conflictModes.join(', ')}.`)
  }
  if (prefix !== undefined && !prefixPattern.test(prefix)) {
    throw Error('Use a lowercase alphanumeric/hyphen --prefix (for example arnstack-).')
  }

  const handle = await resolveSource(source)
  let available
  try {
    available = handle.skills.map(s => s.name)
  } finally {
    await handle.dispose()
  }

  const selected = requestedSkills?.length
    ? requestedSkills.map(name => {
      if (!available.includes(name)) throw Error(`Unknown skill: ${name}`)
      return name
    })
    : available

  const existing = await detectExisting(cwd, scope, agents, source)
  const install = []
  const rename = {}
  const collisions = []
  const skipped = []

  for (const name of selected) {
    const baseTarget = prefix && !name.startsWith(prefix) ? prefix + name : name
    const hit = existing.get(baseTarget)
    if (hit && hit.owner !== 'arnstack') {
      if (onConflict === 'skip') {
        collisions.push({ name, targetName: baseTarget, path: hit.path, owner: hit.owner, action: 'skip' })
        skipped.push(name)
        continue
      }
      if (onConflict === 'rename') {
        const altPrefix = prefix || 'arnstack-'
        const altName = name.startsWith(altPrefix) ? name : altPrefix + name
        const altHit = existing.get(altName)
        if (altHit && altHit.owner !== 'arnstack') {
          collisions.push({ name, targetName: baseTarget, path: hit.path, owner: hit.owner, action: 'skip' })
          skipped.push(name)
          continue
        }
        collisions.push({ name, targetName: altName, collidingPath: hit.path, owner: hit.owner, action: 'rename' })
        install.push(name)
        rename[name] = altName
        continue
      }
      collisions.push({ name, targetName: baseTarget, path: hit.path, owner: hit.owner, action: 'overwrite' })
    }
    install.push(name)
    if (baseTarget !== name) rename[name] = baseTarget
  }

  return { selected, install, rename, collisions, skipped, onConflict, ...(prefix && { prefix }) }
}

export async function executeSkillInstall({ source, cwd, scope, agents, plan }) {
  if (!plan.install.length) {
    return { installed: [], skipped: plan.skipped, failed: [], collisions: plan.collisions }
  }
  const result = await installSkills(source, {
    cwd,
    scope,
    skills: plan.install,
    agents,
    ...(Object.keys(plan.rename).length && { rename: plan.rename }),
    telemetry: false,
  })
  return { ...result, collisions: plan.collisions }
}
