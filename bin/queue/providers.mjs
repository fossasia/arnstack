import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { containsSecret } from '../../skills/orchestrator/scripts/learning.mjs'

const supervisor = fileURLToPath(new URL('./child.mjs', import.meta.url))
const required = {
  codex: ['--json', '--sandbox', 'workspace-write', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--config'],
  claude: ['--print', '--output-format', 'json', '--restricted', '--safe-mode', '--permission-mode', 'dontAsk',
    '--tools', '--allowedTools', '--disallowedTools', '--no-session-persistence', '--strict-mcp-config'],
}

export function redact(text) {
  text = stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) return '[redacted]'
  for (const secret of [process.env.ANTHROPIC_API_KEY, process.env.CODEX_API_KEY]) {
    if (secret) text = text.replaceAll(secret, '[redacted]')
  }
  return text.split('\n').map(line => containsSecret(line) ||
    /(?:\bbearer\s+\S+|authorization["']?\s*[:=]\s*["']?basic\s+|(?:token|secret|password|api[-_]?key)["']?\s*[:=]\s*\S+|:\/\/[^/\s]+@|github_pat_\w+)/i.test(line)
    ? '[redacted]' : line).join('\n')
}

// Never inherit shell startup, npm, Git, SSH agent, or unrelated provider secrets.
// The operator must control PATH. Ignore relative and checkout-local search paths.
function environment(provider, authenticated = false) {
  const cwd = process.cwd()
  const path = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(normalize)
    .filter(dir => dir !== cwd && !dir.startsWith(cwd + sep))
  if (!path.length) throw Error('Set PATH to trusted absolute command directories outside the project.')
  const env = { PATH: path.join(delimiter), LANG: 'C.UTF-8', CI: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  if (provider) {
    env.HOME = homedir()
    const [config, secret] = provider === 'codex' ? ['CODEX_HOME', 'CODEX_API_KEY'] : ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY']
    if (authenticated && process.env[secret]) env[secret] = process.env[secret]
    if (process.env[config]) env[config] = process.env[config]
    for (const key of ['HOME', config]) {
      if (!env[key]) continue
      const invalid = Error(key + ' must be an existing absolute directory outside the project.')
      if (!isAbsolute(env[key])) throw invalid
      let dir
      try { dir = realpathSync(env[key]) } catch { throw invalid }
      if (!statSync(dir).isDirectory() || dir === cwd || dir.startsWith(cwd + sep)) throw invalid
      env[key] = dir
    }
  }
  return env
}

const checked = new Map()
export function probe(provider) {
  if (process.platform === 'win32') throw Error('Queue execution requires POSIX process groups.')
  if (!Object.hasOwn(required, provider)) throw Error('Expected codex or claude.')
  checked.delete(provider)
  const env = environment(provider)
  function inspect(args) {
    const result = spawnSync(provider, args, {
      cwd: '/', env, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
    })
    if (result.status !== 0 || result.error)
      throw Error(`Cannot inspect ${provider} ${args.join(' ')} (${result.error?.code ?? 'exit ' + result.status}).`)
    return result.stdout + '\n' + result.stderr
  }
  const version = redact(inspect(['--version'])).trim().split('\n')[0].slice(0, 100)
  const help = inspect(provider === 'codex' ? ['exec', '--help'] : ['--help'])
  const tokens = new Set(help.match(/[\w-]+/g))
  const missing = required[provider].filter(token => !tokens.has(token))
  if (!version || missing.length) throw Error(`Unsupported ${provider} CLI. Missing ${missing.join(', ') || 'version'}.`)
  checked.set(provider, env.PATH)
  return { provider, version }
}

function command(provider, role) {
  if (!['build', 'review'].includes(role)) throw Error('Expected build or review.')
  const review = role === 'review'
  if (provider === 'codex') {
    // User and project rules can pre-authorize commands outside the sandbox.
    // Use isolated exec defaults and deny any request to escalate permissions.
    const config = [
      'approval_policy="never"', 'web_search="disabled"', 'project_doc_max_bytes=0', 'allow_login_shell=false',
      'features.apps=false', 'features.plugins=false', 'features.hooks=false', 'features.multi_agent=false',
      'shell_environment_policy.include_only=["PATH","LANG","GIT_*"]', 'features.shell_snapshot=false',
      'sandbox_workspace_write.exclude_slash_tmp=true', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
      'sandbox_workspace_write.network_access=false',
    ]
    return ['codex', 'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      '--sandbox', review ? 'read-only' : 'workspace-write', ...config.flatMap(c => ['--config', c]), '-']
  }
  const tools = review ? 'Read,Glob,Grep' : 'Read,Glob,Grep,Edit,Write'
  return ['claude', '--print', '--output-format', 'json', '--no-session-persistence', '--safe-mode',
    '--restricted', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--tools', tools,
    '--allowedTools', tools, '--disallowedTools', 'mcp__*']
}

// Record the group leader before dispatch. Kill the remaining group on exit,
// including background children that kept the output pipes open.
function run(argv, input, env, { cwd, timeoutMs, maxOutputBytes, signal, onPid }) {
  signal?.throwIfAborted()
  if (process.platform === 'win32') throw Error('Queue execution requires POSIX process groups.')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [supervisor], { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'ipc'] })
    let failure, grace, commandCode, exited = false, bytes = 0
    const stdout = [], stderr = []
    function group(sig) {
      if (!child.pid) return
      try { process.kill(-child.pid, sig) } catch (error) {
        if (error.code !== 'ESRCH') failure ??= error
      }
    }
    function stop(error) {
      if (failure) return
      failure = error
      if (exited) return
      group('SIGTERM')
      grace = setTimeout(() => group('SIGKILL'), 500)
    }
    const abort = () => stop(Error('Cancelled.'))
    const timer = setTimeout(() => stop(Error('Command timed out.')), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    for (const [stream, chunks] of [[child.stdout, stdout], [child.stderr, stderr]]) {
      stream.on('error', stop)
      stream.on('data', chunk => {
        bytes += chunk.length
        if (bytes > maxOutputBytes) stop(Error('Command exceeded output limit.'))
        else chunks.push(chunk)
      })
    }
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') stop(error) })
    child.on('error', stop)
    child.on('message', ({ error, timeout, code }) => {
      if (code !== undefined) commandCode = code
      else stop(timeout ? Error('Command timed out.') :
        Object.assign(Error('Command launch failed (' + error + ').'), { permanent: true }))
    })
    child.on('exit', () => {
      exited = true
      clearTimeout(grace)
      group('SIGKILL')
      // A command that creates its own session can escape a POSIX process
      // group. Don't hang forever if such a process also inherits our pipes.
      grace = setTimeout(() => {
        stop(Error('Command left open output pipes.'))
        child.stdout.destroy()
        child.stderr.destroy()
      }, 1000)
    })
    child.on('close', () => {
      clearTimeout(timer)
      clearTimeout(grace)
      signal?.removeEventListener('abort', abort)
      if (failure) return reject(failure)
      resolve({ code: commandCode ?? 1, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() })
    })
    if (child.pid) {
      try {
        onPid?.(child.pid)
        if (failure) return
        child.send({ argv, timeoutMs })
        child.stdin.end(input)
      } catch (error) { stop(error) }
    }
  })
}

// Codex includes cached tokens in the input count. Claude reports cache reads
// and writes separately. Preserve unknown amounts as unknown.
function usage(provider, counts) {
  if (!counts) return null
  const claude = provider === 'claude'
  const { input_tokens: input, output_tokens: output } = counts
  const cached = claude ? counts.cache_read_input_tokens : counts.cached_input_tokens
  const written = claude ? counts.cache_creation_input_tokens ?? 0 : 0
  const total = claude ? input + (cached ?? 0) + written : input
  if (![input, output, cached ?? 0, written, total, total + output].every(n => Number.isSafeInteger(n) && n >= 0) ||
    cached > total) return null
  return { input: total, output, ...(cached != null && { cached }) }
}

function failure(provider, detail, code, usage) {
  let reason = code ? 'exit ' + code : 'invalid final response'
  let permanent = true
  if (/read[- ]only file[- ]?system|\bEROFS\b|os error 30\b/i.test(detail)) reason = 'read-only file system'
  else if (/quota|rate[_ -]?limit|usage[_ -]?limit|credit balance|billing|\b429\b/i.test(detail)) reason = 'quota or rate limit'
  else if (/unauthori[sz]ed|not logged in|sign in|log ?in|authenticat|api[_ -]?key|missing credentials|\b(401|403)\b/i.test(detail))
    reason = 'authentication required'
  else {
    permanent = false
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|network (is )?unreachable|dns error|connection refused|error sending request|stream disconnected|certificate verify failed/i.test(detail))
      reason = 'network connection failed'
  }
  // An error response can contain arbitrary tool output, prompts or secrets.
  return Object.assign(Error(`${provider} failed (${reason}).`), { usage, permanent })
}

function result(provider, { code, stdout, stderr }) {
  let text, counts, success = false
  // Never let a matching phrase in a tool transcript pause the whole provider.
  let diagnostic = ''
  try {
    if (provider === 'claude') {
      const data = JSON.parse(stdout)
      if (data.type === 'error' || data.is_error || data.subtype !== 'success') {
        diagnostic = [data.message, data.error?.message, data.result, data.error, data.errors].flat().filter(v => typeof v === 'string').join(' ')
      }
      counts = data.usage
      text = data.result
      success = data.type === 'result' && data.subtype === 'success' && data.is_error === false
    } else {
      // Never interpret a tool result, commentary, or incomplete stream as
      // the final response, even if the process itself exited successfully.
      for (const [line] of stdout.matchAll(/[^\n]+/g)) {
        if (!line.trim()) continue
        const { type, item, usage, message, error } = JSON.parse(line)
        if (type === 'error' || type === 'turn.failed') diagnostic = message ?? error?.message ?? ''
        if (type === 'turn.failed') counts = usage
        if (success || !type || type === 'error' || type === 'turn.failed') throw Error()
        if (type === 'item.started' || type === 'turn.started') text = undefined
        if (type === 'item.completed')
          text = item.type === 'agent_message' && (item.phase == null || item.phase === 'final_answer') ? item.text : undefined
        if (type === 'turn.completed') { success = true; counts = usage }
      }
    }
  } catch {
    success = false
    // Some launchers stop before producing a structured event.
    if (!/^[\s]*[\[{]/.test(stdout)) diagnostic = stdout.slice(0, 4096)
  }
  const tokens = usage(provider, counts)
  if (code !== 0 || !success || typeof text !== 'string' || !text.trim())
    throw failure(provider, stderr + '\n' + diagnostic, code, tokens)
  // Validate a review verbatim. The scheduler redacts excerpts before logging.
  return { text, usage: tokens }
}

export async function execute(provider, role, prompt, options) {
  const env = environment(provider, true)
  if (checked.get(provider) !== env.PATH) probe(provider)
  return result(provider, await run(command(provider, role), prompt, env, options))
}

// Tests are explicitly approved host commands, not a sandbox. Give them no
// provider credentials, user configuration directory, or interactive stdin.
export async function verify(argv, options) {
  const home = mkdtempSync(join(tmpdir(), 'arnstack-check-'))
  try {
    const { code, stdout, stderr } = await run(argv, '', { ...environment(), HOME: home, TMPDIR: home }, options)
    let output = [stdout, stderr].filter(Boolean).join('\n')
    // Keep only complete lines at the cutoff. Avoid splitting a huge record
    // into millions of tiny strings or leaking part of a private key.
    if (output.length > 16384) {
      const boundary = output.indexOf('\n', output.length - 16384)
      output = boundary < 0 || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(output)
        ? '[output withheld]' : output.slice(boundary + 1)
    }
    const text = redact(output)
    if (code !== 0) throw Object.assign(Error(`Verification failed (exit ${code}).`), { exit: code, text: text.slice(-4096) })
    return { text }
  } finally { rmSync(home, { recursive: true, force: true }) }
}
