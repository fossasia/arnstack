import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { zipSync } from 'fflate'
import { parse } from 'yaml'
import { buildChat } from './chat.mjs'

const indexPath = '.well-known/agent-skills'
const read = path => readFileSync(path, 'utf8')

// Keep each download self-contained, including upstream license notices.
// Only ship skill resources, never local dotfiles, caches or symlinks.
function resources(root, prefix = '') {
  const files = {}
  for (const item of readdirSync(join(root, prefix), { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.name === '__pycache__') continue
    const path = prefix + item.name
    if (item.isDirectory() && ['scripts', 'agents', 'references', 'assets'].includes(item.name)) {
      Object.assign(files, resources(root, path + '/'))
    } else if (item.isFile() && /(?:^SKILL\.md$|^scripts\/pr-wait$|\.(?:md|mjs|py|yaml|txt)$)/.test(path)) {
      const mode = path === 'scripts/pr-wait' ? 0o755 : 0o644
      files[path] = [readFileSync(join(root, path)), { os: 3, attrs: (0o100000 | mode) << 16 }]
    } else {
      throw Error('Unexpected skill resource: ' + join(root, path))
    }
  }
  return files
}

// Keep exactly one SKILL.md. A linked skill is supporting material, not a
// second installation. A Set also terminates cycles such as plan ↔ orchestrator.
function standalone(name, catalog) {
  const included = new Set([name])
  const files = {}
  const destination = (owner, path) => owner === name ? path :
    'references/related/' + owner + '/' + (path === 'SKILL.md' ? 'instructions.md' : path)

  for (const owner of included) {
    for (const [path, [bytes, options]] of Object.entries(catalog.get(owner))) {
      const output = destination(owner, path)
      if (Object.hasOwn(files, output)) throw Error('Duplicate skill resource: ' + output)
      if (!path.endsWith('.md')) {
        files[output] = [bytes, options]
        continue
      }
      const text = bytes.toString().replace(/\]\(([^#:)]+)(#[^)]*)?\)/g, (_, link, anchor = '') => {
        const target = posix.join(owner, posix.dirname(path), link)
        const [skill, ...parts] = target.split('/')
        const file = parts.join('/')
        if (!catalog.has(skill) || !Object.hasOwn(catalog.get(skill), file)) {
          throw Error('Missing skill link in ' + owner + '/' + path + ': ' + link)
        }
        included.add(skill)
        return '](' + posix.relative(posix.dirname(output), destination(skill, file)) + anchor + ')'
      })
      files[output] = [Buffer.from(text), options]
    }
  }
  return files
}

export function buildDiscovery({ output, base, repo, pages }) {
  const dir = join(output, indexPath)
  mkdirSync(dir, { recursive: true })
  const notice = read('NOTICE.md').replace(/\]\((skills|test)\//g, '](' + repo + '/blob/main/$1/')
  const notices = { LICENSE: readFileSync('LICENSE'), 'NOTICE.md': Buffer.from(notice), licenses: resources('licenses') }
  const catalog = new Map()
  const skills = readdirSync('skills', { withFileTypes: true }).filter(item => item.isDirectory() && !item.name.startsWith('.')).map(({ name }) => {
    const root = join('skills', name)
    const source = read(join(root, 'SKILL.md'))
    const front = parse(source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? '')
    if (front?.name !== name || !/^[a-z0-9-]+$/.test(name) || !front.description?.trim()) {
      throw Error('Invalid skill metadata: ' + name)
    }
    catalog.set(name, resources(root))
    return { name, description: front.description }
  }).map(({ name, description }) => {
    const archive = zipSync({ ...standalone(name, catalog), ...notices }, { mtime: new Date(2000, 0, 1) })
    const hash = createHash('sha256').update(archive).digest('hex')
    const url = name + '.zip'
    writeFileSync(join(dir, url), archive)
    return { name, description, type: 'archive', url, digest: 'sha256:' + hash }
  })
  buildChat({ output, catalog, notices })
  const index = { $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills }
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 2) + '\n')

  const lines = [
    '# Arnstack', '',
    '> Open-source skills for coding agents. Review a diff, debug a regression, plan a feature or coordinate work across sessions using an existing agent.', '',
    'Use review for a read-only assessment, debug for a reproducible failure, and orchestrator for a multi-step brief. A skill grants no repository access or permission to publish. Some workflows need a CLI or host tools.', '',
    '## Start here', '',
    '- [Try a review](' + base + '#try): Install one project skill and check its findings.',
    '- [ChatGPT and Claude](' + base + 'skills/#use-arnstack-with-chatgpt): Copy a prompt or download a chat plugin.',
    '- [Agent Skills index](' + base + indexPath + '/index.json): Downloadable skills with SHA-256 digests.',
    '- [Source and licenses](' + repo + ')', '',
    '## Documentation', '',
    ...pages.map(p => '- [' + p.title + '](' + base + p.path + '): ' + p.description), '',
    '## Skills', '',
    ...skills.map(s => '- [' + s.name + '](' + repo + '/blob/main/skills/' + s.name + '/SKILL.md): ' + s.description), '',
  ]
  writeFileSync(join(output, 'llms.txt'), lines.join('\n'))
}
