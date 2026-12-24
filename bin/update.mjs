import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import semver from 'semver'

const minute = 60_000

async function lookup() {
  try {
    const response = await fetch('https://registry.npmjs.org/arnstack/latest', {
      signal: AbortSignal.timeout(1200),
    })
    if (response.ok) return semver.valid((await response.json()).version)
  } catch {}
}

async function latestVersion() {
  const dir = join(homedir(), '.cache', 'arnstack')
  const file = join(dir, 'update.json')
  let previous
  try {
    const cached = JSON.parse(readFileSync(file, 'utf8'))
    previous = semver.valid(cached.version)
    if (cached.expires > Date.now() && (previous || cached.version === null)) return previous
  } catch {}

  // Keep the last known release offline and avoid repeated timeouts.
  const latest = await lookup()
  const version = latest || previous || null
  const expires = Date.now() + (latest ? 24 * 60 : 15) * minute
  try {
    mkdirSync(dir, { recursive: true })
    const temp = file + '.' + process.pid
    writeFileSync(temp, JSON.stringify({ expires, version }), { flag: 'wx' })
    renameSync(temp, file)
  } catch {} // Read-only homes can still receive the notice.
  return version
}

export async function notifyUpdate(current) {
  const latest = await latestVersion()
  if (latest && semver.gt(latest, current)) {
    console.error(`Arnstack update available (${current} → ${latest}). To update the global CLI and skills, run:\nnpm install -g arnstack@latest && arnstack install --global`)
  }
}
