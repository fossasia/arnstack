import { execSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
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

// Fixed command strings let Windows resolve npm.cmd without passing args to a shell.
const npmOptions = { cwd: homedir() }
const refreshSkills = 'To refresh skills, repeat your original install command with the same scope, agents, skills, prefix and --no-memory setting.'

function canPrompt(args) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false
  if (args.some(arg => ['--yes', '--dry-run', '--json', '--compact', '--receipt'].includes(arg))) return false
  // -y may follow other boolean short flags, as in -gy or -ly.
  if (args.some(arg => /^-[gl]*y/.test(arg))) return false
  if (args[0] === 'org' && args[1] === 'mcp') return false

  // A checkout, npm link, npx or a project dependency must not replace a different CLI.
  try {
    const root = execSync('npm root -g', {
      ...npmOptions, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    })
    return join(realpathSync(root.trim()), 'arnstack', 'bin') === import.meta.dirname
  } catch {
    return false
  }
}

async function confirmUpdate() {
  const input = createInterface({ input: process.stdin, terminal: false })
  try {
    process.stderr.write('Update the global CLI now? [y/N] ')
    for await (const line of input) return /^y(es)?$/i.test(line.trim())
    return false
  } finally {
    input.close()
  }
}

function updateGlobalCli(current, latest) {
  try {
    // Pin the checked version so a mirror's stale latest tag cannot downgrade.
    execSync(`npm install -g arnstack@${latest}`, { ...npmOptions, stdio: ['ignore', 2, 2] })
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    if (semver.gt(version, current)) return version
  } catch {} // npm may fail or leave the installed version unchanged.
}

export async function notifyUpdate(current, args) {
  const latest = await latestVersion()
  if (!latest || !semver.gt(latest, current)) return

  console.error(`Arnstack update available (${current} → ${latest}).`)
  if (!canPrompt(args)) {
    console.error(`For a global CLI, run npm install -g arnstack@latest. ${refreshSkills}`)
    return
  }
  if (!await confirmUpdate()) return

  const version = updateGlobalCli(current, latest)
  if (!version) {
    console.error(`Update failed. Continuing with Arnstack ${current}. Retry with npm install -g arnstack@latest.`)
    return
  }
  console.error(`Updated Arnstack to ${version}. ${refreshSkills}`)

  // Start fresh so the original command never mixes old imports with new files.
  const command = spawnSync(process.execPath, [join(import.meta.dirname, 'arnstack.mjs'), ...args], {
    stdio: 'inherit', env: { ...process.env, NO_UPDATE_NOTIFIER: '1' },
  })
  if (command.error) console.error(command.error.message)
  if (command.signal) {
    process.kill(process.pid, command.signal)
    return 128 + (constants.signals[command.signal] ?? 0)
  }
  return command.status ?? 1
}
