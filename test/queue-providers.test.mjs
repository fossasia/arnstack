import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { execute, probe, redact, verify } from '../bin/queue/providers.mjs'

const posix = { skip: process.platform === 'win32' }
const help = {
  codex: '--json --sandbox workspace-write read-only --ephemeral --ignore-user-config --ignore-rules --config',
  claude: '--print --output-format json --restricted --safe-mode --permission-mode dontAsk --tools --allowedTools --disallowedTools --no-session-persistence --strict-mcp-config',
}

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'arnstack-process-'))
  const bin = join(cwd, 'bin')
  mkdirSync(bin)
  symlinkSync(process.execPath, join(bin, 'node'))
  const before = process.env
  process.env = {
    PATH: '.:' + bin, HOME: cwd, SSH_AUTH_SOCK: '/private/socket', GH_TOKEN: 'do-not-pass',
    NODE_OPTIONS: '--invalid-if-inherited', CODEX_API_KEY: 'sample-codex', ANTHROPIC_API_KEY: 'sample-claude',
  }
  t.after(() => {
    process.env = before
    rmSync(cwd, { recursive: true, force: true })
  })
  function install(name, capabilities = help[name]) {
    writeFileSync(join(bin, name), `#!/usr/bin/env node
      const fs = require('node:fs')
      const args = process.argv.slice(2)
      if (args.includes('--version')) console.log('test-cli')
      else if (args.includes('--help')) console.log(${JSON.stringify(capabilities)})
      else {
        const { stdout, code } = JSON.parse(fs.readFileSync(0, 'utf8'))
        const { CODEX_API_KEY, ANTHROPIC_API_KEY, GH_TOKEN, SSH_AUTH_SOCK } = process.env
        fs.writeFileSync('seen', JSON.stringify({ args,
          credentials: [!!CODEX_API_KEY, !!ANTHROPIC_API_KEY, !!GH_TOKEN, !!SSH_AUTH_SOCK] }))
        process.stdout.write(stdout)
        process.exitCode = code ?? 0
      }
    `, { mode: 0o700 })
  }
  const options = { cwd, timeoutMs: 10000, maxOutputBytes: 65536 }
  const invoke = (name, role, events, code) => execute(name, role, JSON.stringify({
    stdout: events.map(e => typeof e === 'string' ? e : JSON.stringify(e)).join('\n'), code,
  }), options)
  const seen = () => JSON.parse(readFileSync(join(cwd, 'seen'), 'utf8'))
  return { install, invoke, seen, options }
}

test('probe checks exact local capabilities before using a provider', posix, t => {
  const { install } = fixture(t)
  assert.throws(() => probe('other'), /Expected/)
  assert.throws(() => probe('codex'), /Cannot inspect/)
  install('codex', help.codex.replace('--json', '--jsonl'))
  assert.throws(() => probe('codex'), /Missing --json/)
  install('claude', help.claude.replace('--restricted', ''))
  assert.throws(() => probe('claude'), /Missing --restricted/)
  install('claude')
  assert.deepEqual(probe('claude'), { provider: 'claude', version: 'test-cli' })
})

const message = { type: 'item.completed', item: { type: 'agent_message', text: 'complete' } }
const end = { type: 'turn.completed', usage: { input_tokens: 90, cached_input_tokens: 12, output_tokens: 15 } }
const success = { type: 'result', subtype: 'success', is_error: false, result: 'complete' }

test('Codex uses stdin, scopes credentials and accepts only the last completed answer with usage', posix, async t => {
  const { install, invoke, seen } = fixture(t)
  install('codex')
  const tool = { type: 'item.completed', item: { type: 'command_execution', text: 'not an answer' } }
  const result = await invoke('codex', 'build', [tool, message, end])
  assert.deepEqual(result, { text: 'complete', usage: { input: 90, output: 15, cached: 12 } })
  const { args, credentials } = seen()
  assert.deepEqual(credentials, [true, false, false, false])
  assert.equal(args.at(-1), '-')
  assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write')
  assert.ok(args.includes('--ignore-user-config') && args.includes('--ephemeral'))
  assert.ok(!args.some(arg => /trust|dangerously|complete/.test(arg)))
  for (const events of [[message], [message, tool, end], [message, end, end], ['malformed', message, end],
    [{ ...message, item: { ...message.item, phase: 'commentary' } }, end], [message, { type: 'turn.failed' }, end]]) {
    await assert.rejects(invoke('codex', 'review', events), /invalid final response/)
  }
  assert.ok(seen().args.includes('read-only'))
  await assert.rejects(invoke('codex', 'review', [message, end], 2), e => e.usage?.input === 90 && /exit 2/.test(e.message))
})

test('Claude restricts editing to builds and distinguishes no usage from cache reads and writes', posix, async t => {
  const { install, invoke, seen } = fixture(t)
  install('claude')
  const usage = { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 5 }
  const result = await invoke('claude', 'build', [{ ...success, usage }])
  assert.deepEqual(result.usage, { input: 20, output: 7, cached: 4 })
  const { args, credentials } = seen()
  assert.deepEqual(credentials, [false, true, false, false])
  for (const arg of ['--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence', 'dontAsk', 'mcp__*'])
    assert.ok(args.includes(arg))
  assert.match(args[args.indexOf('--tools') + 1], /Write/)
  assert.ok(!args.some(arg => /Bash|bypass|dangerously|complete/.test(arg)))
  assert.equal((await invoke('claude', 'review', [success])).usage, null)
  assert.ok(!seen().args.some(arg => /Write|Edit/.test(arg)))
  await assert.rejects(invoke('claude', 'review', [{ ...success, is_error: true }]), /invalid final response/)
})

test('provider limits and auth stop automatic retry and raw error payloads stay private', posix, async t => {
  const { install, invoke, options } = fixture(t)
  for (const name of ['codex', 'claude']) {
    install(name)
    for (const message of ['Rate limit exceeded', 'Not logged in']) {
      await assert.rejects(invoke(name, 'review', [{ type: 'error', message: message + ' private-payload' }], 1),
        e => e.permanent && !e.message.includes('private-payload'))
    }
  }
  await assert.rejects(invoke('codex', 'build', ['Error: read-only file system /private/location'], 1),
    e => e.permanent && e.message === 'codex failed (read-only file system).')
  await assert.rejects(invoke('claude', 'build', ['ECONNRESET private-host'], 1),
    e => !e.permanent && e.message === 'claude failed (network connection failed).')
  const tool = { type: 'item.completed', item: { type: 'command_execution', text: 'login and rate limit tests' } }
  await assert.rejects(invoke('codex', 'build', [tool, { type: 'turn.failed', error: { message: 'ECONNRESET' } }], 1),
    e => !e.permanent && e.message.includes('network'))
  symlinkSync(process.cwd(), join(options.cwd, 'linked'))
  process.env.CODEX_HOME = join(options.cwd, 'linked', 'nonexistent')
  await assert.rejects(invoke('codex', 'build', [message, end]), /outside the project/)
  process.env.CODEX_HOME = './config'
  await assert.rejects(invoke('codex', 'build', [message, end]), /absolute directory/)
  process.env.CLAUDE_CONFIG_DIR = process.cwd()
  await assert.rejects(invoke('claude', 'build', [success]), /outside the project/)
})

test('verification uses literal argv, an empty stdin and a disposable home without agent credentials', posix, async t => {
  const { options } = fixture(t)
  const arg = 'file $(echo bad) with spaces'
  const { text } = await verify(['node', '-e', `
    const { HOME, TMPDIR, NODE_OPTIONS, GH_TOKEN, SSH_AUTH_SOCK, ANTHROPIC_API_KEY, CODEX_API_KEY } = process.env
    console.log(JSON.stringify([require('node:fs').readFileSync(0, 'utf8'), process.argv[1],
      HOME, TMPDIR, NODE_OPTIONS, GH_TOKEN, SSH_AUTH_SOCK, ANTHROPIC_API_KEY, CODEX_API_KEY]))
  `, arg], options)
  const [input, file, home, tmp, ...secrets] = JSON.parse(text)
  assert.equal(input, '')
  assert.equal(file, arg)
  assert.equal(home, tmp)
  assert.notEqual(home, options.cwd)
  assert.ok(!existsSync(home))
  assert.deepEqual(secrets, Array(5).fill(null))
  await assert.rejects(verify(['node', '-e', 'console.error("unit failed\\npassword=do-not-log"); process.exitCode=3'], options),
    e => /exit 3/.test(e.message) && e.text.includes('unit failed') && !e.text.includes('do-not-log'))
  await assert.rejects(verify(['missing-command'], options), /ENOENT/)
})

test('redaction removes terminal controls, known auth values, keys and URL credentials', posix, t => {
  fixture(t)
  const safe = redact('sample-codex sample-claude\nhttps://alice:value@host/path\nGH_TOKEN=short\n\x1b[31mDone\x1b[0m\u202e')
  assert.equal(safe, '[redacted] [redacted]\n[redacted]\n[redacted]\nDone')
  assert.equal(redact('-----BEGIN PRIVATE KEY-----\nprivate bytes'), '[redacted]')
})

test('launch fencing, abort, timeout, and aggregate stdout + stderr limits stop the process group', posix, async t => {
  const { options } = fixture(t)
  const marker = join(options.cwd, 'ran')
  const argv = ['node', '-e', 'require("node:fs").writeFileSync("ran", "")']
  await assert.rejects(verify(argv, { ...options, onPid() { throw Error('Failed to persist pid') } }), /persist pid/)
  assert.ok(!existsSync(marker))
  const controller = new AbortController()
  const wait = ['node', '-e', 'setInterval(()=>{},1000)']
  await assert.rejects(verify(wait, { ...options, signal: controller.signal, onPid: () => controller.abort() }), /Cancelled/)
  await assert.rejects(verify(wait, { ...options, timeoutMs: 100 }), /timed out/)
  await assert.rejects(verify(['node', '-e', 'console.log("abc");console.error("def")'],
    { ...options, maxOutputBytes: 6 }), /output limit/)
})

test('supervisor enforces a backup deadline without scheduler intervention', posix, async t => {
  const { options } = fixture(t)
  const script = fileURLToPath(new URL('../bin/queue/child.mjs', import.meta.url))
  const leader = spawn(process.execPath, [script], {
    cwd: options.cwd, detached: true, env: { PATH: process.env.PATH }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const finished = once(leader, 'exit')
  leader.send({ argv: ['node', '-e', 'setTimeout(() => {}, 5000)'], timeoutMs: 100 })
  assert.deepEqual(await finished, [null, 'SIGKILL'])
})

test('a scheduler crash and a successful command exit each terminate background descendants', posix, async t => {
  const { options } = fixture(t)
  const url = new URL('../bin/queue/providers.mjs', import.meta.url).href
  const worker = `const fs = require('node:fs')
    fs.writeFileSync('active', '')
    setTimeout(() => fs.writeFileSync('orphan', ''), 1000)`
  const scheduler = spawn(process.execPath, ['--input-type=module', '-e', `
    import { verify } from '${url}'
    await verify(['node', '-e', ${JSON.stringify(worker)}], ${JSON.stringify(options)})
  `], { env: { PATH: process.env.PATH, TMPDIR: options.cwd }, stdio: 'ignore' })
  const exit = once(scheduler, 'exit')
  const until = Date.now() + 5000
  while (!existsSync(join(options.cwd, 'active')) && Date.now() < until) await delay(20)
  assert.ok(scheduler.kill('SIGKILL'))
  await exit
  await verify(['node', '-e', `
    require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], { stdio: 'inherit' }).unref()
  `], options)
  await delay(1200)
  assert.ok(!existsSync(join(options.cwd, 'orphan')))
})

test('supervisor reaps background commands even while the scheduler cannot process exit', posix, async t => {
  const { options } = fixture(t)
  const script = fileURLToPath(new URL('../bin/queue/child.mjs', import.meta.url))
  const leader = spawn(process.execPath, [script], {
    cwd: options.cwd, detached: true, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'ignore', 'ipc'],
  })
  const finished = once(leader, 'close')
  let status
  leader.on('message', message => { status = message })
  let output = ''
  leader.stdout.on('data', chunk => { output += chunk })
  // No scheduler callback to kill this group. The child inherits stdout until it exits.
  leader.send({ argv: ['node', '-e', `
    require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => console.log("orphan"), 500)'],
      { stdio: 'inherit' }).unref()
    process.exitCode = 7
  `], timeoutMs: 5000 })
  await finished
  assert.equal(output, '')
  assert.deepEqual(status, { code: 7 })
})
