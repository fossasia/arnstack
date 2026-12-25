// Run from an Arnstack checkout with "node docs/queue-demo.mjs".
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/arnstack.mjs', import.meta.url))
export const example = fileURLToPath(new URL('./queue/pagination.yaml', import.meta.url))

export function setupDemo() {
  if (process.platform === 'win32') throw Error('Use a POSIX environment for this demo.')
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'arnstack-queue-')))
  const dispose = () => rmSync(home, { recursive: true, force: true })
  try {
    // Child processes see only Git, Node and the two stand-ins, even on a signed-in machine.
    const bin = join(home, 'bin')
    const cwd = join(home, 'catalog')
    mkdirSync(bin)
    mkdirSync(cwd)
    const git = process.env.PATH.split(delimiter).filter(isAbsolute)
      .map(dir => join(dir, 'git')).find(existsSync)
    if (!git) throw Error('Install Git and put its directory on PATH.')
    symlinkSync(git, join(bin, 'git'))
    symlinkSync(process.execPath, join(bin, 'node'))
    writeFileSync(join(bin, 'package.json'), '{"type":"module"}')
    const source = readFileSync(new URL('./queue/fixture.mjs', import.meta.url))
    for (const name of ['codex', 'claude']) writeFileSync(join(bin, name), source, { mode: 0o700 })
    const env = { HOME: home, PATH: bin, CI: '1', GIT_CONFIG_NOSYSTEM: '1' }
    const command = (...args) => execFileSync('git', args, { env, cwd, encoding: 'utf8' }).trim()
    command('init', '-q', '-b', 'main')
    writeFileSync(join(cwd, 'README.md'), '# Catalog pagination\n')
    command('add', 'README.md')
    command('-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-qm', 'Catalog')
    const queue = (...args) => spawnSync(process.execPath, [cli, 'queue', ...args, '--json'], {
      env, cwd, encoding: 'utf8', timeout: 180000,
    })
    const run = (...args) => {
      const result = queue(...args)
      assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout)
      return JSON.parse(result.stdout)
    }
    return { home, bin, cwd, command, queue, run, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export function runDemo({ run, command }) {
  const plan = run('plan', example)
  run('doctor', example)
  // This demo trusts only its bundled example and disposable synthetic repository.
  const result = run('run', example, '--approve', plan.approval)
  assert.equal(result.status, 'completed')
  assert.equal(result.items.length, 4)
  for (const task of result.items) assert.equal(task.status, 'accepted')
  assert.equal(command('rev-parse', 'HEAD'), plan.base)
  assert.equal(command('status', '--porcelain'), '')
  const final = result.items.find(task => task.id === 'paginate')
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { paginate } from './paginate.mjs'
    console.log(JSON.stringify(paginate(['A', 'B', 'C', 'D'], 2, 2)))
  `], { cwd: final.cwd, encoding: 'utf8', env: {} })
  assert.deepEqual(JSON.parse(output), ['C', 'D'])
  return result
}

if (import.meta.main) {
  const demo = setupDemo()
  try {
    console.log('Offline queue demo with scripted Codex and Claude Code responses.')
    const result = runDemo(demo)
    for (const item of result.items) {
      console.log(item.id, item.status, item.commit.slice(0, 10), 'by', item.provider, 'reviewed by', item.reviewer)
    }
    console.log('Page 2 returned C and D. The source checkout is unchanged.')
  } finally {
    demo.dispose()
  }
}
