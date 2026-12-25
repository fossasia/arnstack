#!/usr/bin/env node
import { orchestrate } from '../skills/orchestrator/scripts/orchestrate.mjs'
import { memoryActions, memoryCommand } from '../skills/orchestrator/scripts/memory.mjs'
import { projectCommand, projectGuidance, projectRoot } from '../skills/orchestrator/scripts/project.mjs'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

const args = process.argv.slice(2)
const memoryHook = args[0] === 'memory' && args[1] === 'hook'
if (process.stderr.isTTY && !memoryHook && args[0] !== 'queue' && !process.env.CI && !process.env.NO_UPDATE_NOTIFIER) {
  try {
    const { notifyUpdate } = await import('./update.mjs')
    await notifyUpdate(pkg.version)
  } catch {} // An update check must never prevent a command from running.
}
if (args[0] === '--version' || args[0] === '-v') {
  console.log(pkg.version)
  process.exit(0)
}
if (args[0] === 'install') args.shift()
const flags = args.slice(0, args.includes('--') ? args.indexOf('--') : args.length)
if (flags.includes('--help') || flags.includes('-h')) {
  const { connectHelp } = await import('./connect/cli.mjs')
  console.log(`arnstack --version | -v
arnstack setup [directory] [--agent name] [--prefix str]
               [--on-conflict skip|rename|overwrite] [--force] [--dry-run | --yes]
arnstack run [file|-]  (defaults to BRD.md, - reads a private brief from stdin)
             [--precheck executable-path] (failure skips run before initialization)
             [--goal name] [--delivery local|pr] [--parallel N] [--budget tokens] [--host program]
arnstack status | resume [--goal name] [--compact | --json]
arnstack queue plan|doctor <file.yaml|file.json> [--json]
arnstack queue run <file> [--approve fingerprint] [--json]
arnstack queue list | status <run-id> [--watch | --json]
arnstack queue resume <run-id> [--approve fingerprint] [--json]
arnstack queue cleanup <run-id> --confirm <run-id> [--json]
arnstack flow scope|audit [--file path]  (JSON keyed by requirement ID, defaults to stdin)
arnstack flow plan|revise [--file path]  (plan JSON, defaults to stdin)
arnstack flow gap <item-id> <requirement-id> "<condition>"
arnstack flow brief|history|block|reopen|budget|finish
arnstack flow report|accept|reject|failed <id> <attempt> "<evidence>" [--request-id ID]
arnstack flow reserve <id> [--provider name] [--model name] [--workspace label]
arnstack flow start <id> <handle> | attach <id> <attempt> <handle>
arnstack flow ask|answer <id> <key> "<question or answer>"
arnstack flow delegate|lost|retry|cancel|reset|abandon|cleanup <id> <attempt> "<evidence>"
arnstack flow resource <id> <attempt> live|unknown|stopped "<proof>"
arnstack [install] [--global | --project] [--list] [--dry-run]
                   [--skill <name>...] [--agent <name>...] [--prefix str]
                   [--on-conflict skip|rename|overwrite] [--force] [--yes]
Defaults to global installation for Codex, Claude Code and Antigravity (shared with T3 Code).
A global install also connects memory hooks for the --agent list (or the defaults plus agents found); --no-memory skips it.
--project installs at the nearest initialized project or Git root.
--on-conflict defaults to skip so existing project or user skills are kept untouched.
arnstack init [directory] [--dry-run] [--mode direct|team-lead|orchestrator]
              [--effort economy|balanced|thorough] [--learning private|review|off]
              [--tracking ask|github|off]
arnstack memory show|scan [--approve <fingerprint>]|forget
arnstack memory note "<text>" [--global] [--kind decision|context|preference|fact|todo|summary|lesson] [--tag t] [--pin]
arnstack recall "<query>" [--project | --global | --all] [--limit N]
arnstack memory context [--budget chars] [--query text] | notes [--global|--all] | remove <id>
arnstack memory sessions | workspace | register | status | compact [--dry-run] | export [--format md|json]
arnstack memory config [key [value]] | wipe --project|--global|--all --yes
arnstack memory hooks install|uninstall|status [--agent claude|codex|gemini|kiro|antigravity] [--dry-run] [--node path]
arnstack memory hook <agent> <event>  (called by agent hooks with JSON on stdin)
arnstack roles show|set <role> [--tier t] [--model id] [--reasoning low|medium|high]|clear <role>
arnstack checkpoint save|show <goal-id>
${connectHelp}`)
  process.exit(0)
}

try {
  if (!memoryHook && args[0] !== 'queue') await refreshMemoryRuntime()
  if (args[0] === 'queue') {
    const { queue } = await import('./queue/cli.mjs')
    await queue(args.slice(1))
  } else if (args[0] === 'org' || args[0] === 'agent') {
    const { connect } = await import('./connect/cli.mjs')
    const result = await connect(args)
    if (args[0] === 'org' && args[1] === 'check' && !result.allowed) process.exitCode = 1
    if (result !== undefined) console.log(JSON.stringify(result, null, args[1] === 'serve' ? 0 : 2))
  } else if (args[0] === 'setup') {
    await setup(args.slice(1))
  } else if (['run', 'status', 'resume', 'flow'].includes(args[0])) {
    const response = orchestrate(args)
    if (response) console.log(response)
  } else if (args[0] === 'recall' || (args[0] === 'memory' && memoryActions.includes(args[1]))) {
    const result = await memoryCommand(args[0] === 'recall' ? args : args.slice(1))
    if (typeof result?.text === 'string' && Object.keys(result).length === 1) {
      if (result.text) process.stdout.write(result.text + '\n')
    } else console.log(JSON.stringify(result, null, 2))
    if (result?.errors?.length && !result.agents?.length) process.exitCode = 1
  } else if (['init', 'memory', 'checkpoint', 'roles'].includes(args[0])) {
    console.log(JSON.stringify(projectCommand(args), null, 2))
  } else if (!args.length || args[0].startsWith('-')) {
    await install(args)
  } else {
    throw Error('Unknown command. Run arnstack --help.')
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON input or state.' : error.message)
  process.exitCode = 1
}

// The skills installer is loaded only when needed so memory hooks start quickly.
function installer() { return import('./install.mjs') }
async function knownAgentSet() {
  const { getSupportedAgents } = await import('skills')
  return new Set(getSupportedAgents().map(a => a.id))
}

// Memory hooks follow the agents named with --agent. Without --agent they follow the default agents
// plus agents found on this machine.
async function connectMemory(agents, explicit, dryRun) {
  const { detectAgents, manageIntegrations, normalizeAgent } = await import('../skills/orchestrator/scripts/memory-hooks.mjs')
  const named = agents.map(normalizeAgent).filter(agent => agent && agent !== 'plain')
  const chosen = [...new Set(explicit ? named : [...named, ...detectAgents()])]
  if (!chosen.length) return null
  return manageIntegrations(['install', ...chosen.flatMap(a => ['--agent', a]), ...(dryRun ? ['--dry-run'] : [])])
}

// After an upgrade, refresh the private copy of the memory scripts that installed hooks run.
async function refreshMemoryRuntime() {
  try {
    const { refreshRuntimeIfStale } = await import('../skills/orchestrator/scripts/memory-hooks.mjs')
    refreshRuntimeIfStale()
  } catch {}
}

function expandMultiFlags(argv, flags, filter) {
  const out = []
  let active = null
  let count = 0
  const flushEmpty = () => { if (active && count === 0) out.push(active) }
  for (const arg of argv) {
    if (arg === '--') {
      flushEmpty()
      active = null
      out.push(arg)
      continue
    }
    if (flags.includes(arg)) {
      flushEmpty()
      active = arg
      count = 0
      continue
    }
    if (active && !arg.startsWith('-') && (count === 0 || !filter || filter(active, arg))) {
      out.push(active, arg)
      count++
      continue
    }
    flushEmpty()
    active = null
    out.push(arg)
  }
  flushEmpty()
  return out
}

function conflictMode(values) {
  if (values.force && values['on-conflict'] && values['on-conflict'] !== 'overwrite') {
    throw Error('Choose either --force or --on-conflict.')
  }
  return values.force ? 'overwrite' : (values['on-conflict'] ?? 'skip')
}

function formatCollisions(collisions) {
  if (!collisions.length) return []
  const skipped = collisions.filter(c => c.action === 'skip').map(c => c.targetName)
  const renamed = collisions.filter(c => c.action === 'rename').map(c => `${c.name} -> ${c.targetName}`)
  const overwritten = collisions.filter(c => c.action === 'overwrite').map(c => c.targetName)
  const lines = []
  if (skipped.length) {
    lines.push(`Kept existing skills untouched (skipped Arnstack copy): ${skipped.join(', ')}.`)
    lines.push('Use --on-conflict rename (installs arnstack-<skill> alongside), --prefix arnstack-, or --on-conflict overwrite to replace.')
  }
  if (renamed.length) lines.push(`Installed alongside existing skills: ${renamed.join(', ')}.`)
  if (overwritten.length) lines.push(`Replaced existing skills: ${overwritten.join(', ')}.`)
  return lines
}

async function setup(args) {
  const { defaultAgents, planSkillInstall } = await installer()
  const knownAgents = await knownAgentSet()
  const normalized = expandMultiFlags(args, ['--agent', '-a'], (_, value) => knownAgents.has(value))
  const { values, positionals } = parseArgs({
    args: normalized, allowPositionals: true, options: {
      agent: { type: 'string', short: 'a', multiple: true },
      yes: { type: 'boolean', short: 'y' }, 'dry-run': { type: 'boolean' },
      mode: { type: 'string' }, learning: { type: 'string' }, effort: { type: 'string' },
      tracking: { type: 'string' }, prefix: { type: 'string' },
      'on-conflict': { type: 'string' }, force: { type: 'boolean' },
    },
  })
  const init = ['init']
  for (const key of ['mode', 'learning', 'effort', 'tracking']) {
    if (key in values) init.push('--' + key, values[key])
  }
  const agents = values.agent ?? defaultAgents
  if (agents.some(a => !/^[a-z0-9][a-z0-9-]*$/.test(a))) throw Error('Expected an agent name.')
  const onConflict = conflictMode(values)
  const preview = projectCommand([...init, '--dry-run', '--', ...positionals])
  const source = fileURLToPath(new URL('../skills/', import.meta.url))
  const plan = await planSkillInstall({
    source, cwd: preview.root, scope: 'project', agents, onConflict, prefix: values.prefix,
  })
  const guidance = existsSync(preview.root) ? projectGuidance(preview.root) : { projectRules: [], projectSkills: [] }
  if (values['dry-run']) {
    console.log(JSON.stringify({
      ...preview, scope: 'project', agents, skills: 'all',
      onConflict, ...(values.prefix && { prefix: values.prefix }),
      ...guidance, collisions: plan.collisions,
    }, null, 2))
    return
  }
  if (!values.yes) await confirmProject(preview.root, 'Initialize and install skills', plan.collisions, onConflict)
  const { root } = projectCommand([...init, '--', preview.root])
  await install([
    '--project', '--yes',
    '--on-conflict', onConflict,
    ...(values.prefix ? ['--prefix', values.prefix] : []),
    '--agent', ...agents,
  ], root)
  if (process.exitCode === 0) {
    try {
      await memoryCommand(['register'], { cwd: root })
    } catch {}
    console.log('Ready in ' + root + '. Restart your agent session and try $debug or $orchestrator.')
  }
}

async function confirmProject(cwd, action, collisions = [], onConflict = 'skip') {
  if (!process.stdin.isTTY) throw Error('Use --yes to confirm project installation, or --list to inspect the catalog.')
  let notice = ' Existing skills with matching names will be kept untouched.'
  if (collisions.length) {
    const names = collisions.map(c => c.targetName).join(', ')
    if (onConflict === 'overwrite') notice = ` WARNING: existing skills (${names}) will be overwritten.`
    else if (onConflict === 'rename') notice = ` Colliding skills (${names}) will be installed alongside with a prefix.`
    else notice = ` Existing skills (${names}) will be kept untouched (skipped).`
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(action + ' in ' + cwd + '?' + notice + ' [y/N] ')
  prompt.close()
  if (!/^y(es)?$/i.test(answer.trim())) process.exit(1)
}

async function install(args, target) {
  const { defaultAgents, executeSkillInstall, listBundledSkills, planSkillInstall } = await installer()
  const project = args.includes('--project')
  const skipMemory = args.includes('--no-memory')
  args = args.filter(arg => arg !== '--no-memory' && arg !== '--memory')
  args = expandMultiFlags(
    args.map(arg => arg === 'conductor' ? 'orchestrator' : arg.replace(/^--skill=conductor$/, '--skill=orchestrator')),
    ['--skill', '-s', '--agent', '-a']
  )
  const { values } = parseArgs({
    args, strict: false, allowPositionals: true,
    options: {
      global: { type: 'boolean', short: 'g' },
      list: { type: 'boolean', short: 'l' },
      yes: { type: 'boolean', short: 'y' },
      'dry-run': { type: 'boolean' },
      agent: { type: 'string', short: 'a', multiple: true },
      skill: { type: 'string', short: 's', multiple: true },
      prefix: { type: 'string' },
      'on-conflict': { type: 'string' },
      force: { type: 'boolean' },
    },
  })
  if (project && values.global) {
    console.error('Choose either --project or --global.')
    process.exit(1)
  }

  const source = fileURLToPath(new URL('../skills/', import.meta.url))
  if (values.list) {
    const bundled = await listBundledSkills(source)
    for (const s of bundled) console.log(`${s.name} - ${s.description}`)
    process.exitCode = 0
    return
  }

  let cwd = process.cwd()
  if (project) {
    cwd = target ?? projectRoot()
    if (!cwd) {
      console.error('Project installation requires a Git working tree or arnstack init. No skills installed.')
      process.exit(1)
    }
  }

  const scope = project ? 'project' : 'global'
  const agents = values.agent?.length ? values.agent : defaultAgents
  const onConflict = conflictMode(values)
  const requestedSkills = values.skill?.length ? values.skill : undefined
  const plan = await planSkillInstall({
    source, cwd, scope, requestedSkills, agents, onConflict, prefix: values.prefix,
  })
  const guidance = project ? projectGuidance(cwd) : { projectRules: [], projectSkills: [] }

  if (values['dry-run']) {
    const memory = !project && !skipMemory ? await connectMemory(agents, !!values.agent?.length, true).catch(error => ({ error: error.message })) : null
    console.log(JSON.stringify({
      scope, root: cwd, agents, skills: plan.selected,
      toInstall: plan.install, rename: plan.rename, onConflict,
      ...(values.prefix && { prefix: values.prefix }),
      ...guidance, collisions: plan.collisions,
      ...(memory && { memory }),
    }, null, 2))
    process.exitCode = 0
    return
  }

  if (project && !values.yes) {
    await confirmProject(cwd, 'Install selected skills (default: all)', plan.collisions, onConflict)
  }

  const result = await executeSkillInstall({ source, cwd, scope, agents, plan })
  if (result.installed?.length) {
    console.log(`Installed ${plan.install.length} skill(s) (${scope}) for ${agents.join(', ')}.`)
  }
  for (const line of formatCollisions(plan.collisions)) console.log(line)
  if (guidance.projectRules.length || guidance.projectSkills.length) {
    const refs = [...guidance.projectRules, ...guidance.projectSkills.map(s => s.path)]
    console.log(`Detected project guidance (${refs.join(', ')}); Arnstack skills will follow these conventions.`)
  }
  if (result.failed?.length) {
    for (const fail of result.failed) console.error(`${fail.skill} (${fail.agent}): ${fail.message}`)
    process.exitCode = 1
    return
  }
  if (!project && !skipMemory) {
    try {
      const memory = await connectMemory(agents, !!values.agent?.length, false)
      if (memory?.agents.length) {
        console.log(`Connected cross-project memory for ${memory.agents.map(a => a.agent).join(', ')} (undo: arnstack memory hooks uninstall).`)
        for (const note of memory.notes) console.log(note)
      }
      for (const error of memory?.errors ?? []) console.error(`Memory hooks for ${error.agent} skipped: ${error.message}`)
    } catch (error) {
      console.error('Memory hooks skipped: ' + error.message)
    }
  } else if (project) {
    try { await memoryCommand(['register'], { cwd }) } catch {}
  }
  process.exitCode = 0
}
