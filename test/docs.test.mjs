import { tmpdir } from 'node:os'
import { join, relative, posix } from 'node:path'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { resolveSource } from 'skills'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import test, { before } from 'node:test'

const base = new URL('https://fossasia.github.io/arnstack/')
let pages
before(() => {
  execFileSync(process.execPath, ['site/build.mjs'])
  pages = readdirSync('_site', { recursive: true }).filter(path => path.endsWith('index.html'))
})

test('the README and generated guide resolve pages, diagrams and anchors under /arnstack/', () => {
  assert.equal(pages.length, 10)
  const home = readFileSync('_site/index.html', 'utf8')
  assert.match(home, /Your software<br><em>factory/)
  assert.doesNotMatch(home, /npm install -g/)
  assert.match(readFileSync('_site/quick-start/index.html', 'utf8'), /arnstack install --global/)
  for (const file of ['issue-triage', 'brd-to-production', 'optimal-brd-to-production']) assert.ok(existsSync('_site/explainers/' + file + '.html'))
  for (const file of ['engine.js', 'engine.css', 'issue-triage.js', 'brd-to-production.js']) assert.ok(existsSync('_site/explainers/' + file))
  for (const file of ['brd-to-production', 'issue-triage']) {
    assert.match(home, new RegExp('<iframe data-explainer[^>]*src="\\./explainers/' + file + '\\.html\\?embed"'))
    assert.ok(readFileSync('README.md', 'utf8').includes('docs/explainer/' + file + '.gif'))
    assert.match(readFileSync('_site/workflows/index.html', 'utf8'), new RegExp('<iframe data-explainer[^>]*src="\\.\\./explainers/' + file + '\\.html\\?embed"'))
  }
  const check = (url, from) => {
    if (url.origin !== base.origin || url.href === base.origin + '/') return
    assert.ok(url.pathname.startsWith(base.pathname), from + ' links outside the project at ' + url)
    const target = '_site/' + url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '')
    assert.ok(existsSync(target), from + ' links to missing ' + target)
    if (url.hash) assert.ok(readFileSync(target, 'utf8').includes('id="' + url.hash.slice(1) + '"'), url.href)
  }
  for (const family of ['inter', 'jetbrains-mono']) {
    assert.ok(existsSync('_site/' + family + '.woff2'))
    assert.ok(existsSync('_site/' + family + '-license.txt'))
  }
  for (const path of pages) {
    const html = readFileSync('_site/' + path, 'utf8')
    for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      check(new URL(ref, new URL(path, base)), path)
    }
  }
  const readme = readFileSync('README.md', 'utf8')
  assert.ok(readme.includes('](' + base.href + ')'))
  for (const [, ref] of readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)) {
    check(new URL(ref), 'README.md')
  }
})

test('the sitemap, social cards and structured data match the published pages', () => {
  const urls = pages.map(path => new URL(path.replace(/index\.html$/, ''), base).href)
  const sitemap = readFileSync('_site/sitemap.xml', 'utf8')
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
  assert.deepEqual(listed.sort(), urls.toSorted())
  const image = readFileSync('_site/social.png')
  assert.equal(image.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(image.readUInt32BE(16), 1200)
  assert.equal(image.readUInt32BE(20), 630)
  const titles = new Set()
  const descriptions = new Set()
  for (const [index, path] of pages.entries()) {
    const html = readFileSync('_site/' + path, 'utf8')
    const url = urls[index]
    const title = html.match(/<title>([^<]+)<\/title>/)[1]
    const meta = Object.fromEntries([...html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]+)"/g)]
      .map(([, key, value]) => [key, value]))
    assert.match(title, /Arnstack/)
    assert.ok(meta.description)
    titles.add(title)
    descriptions.add(meta.description)
    assert.ok(html.includes('<link rel="canonical" href="' + url + '">'))
    assert.equal(meta['og:url'], url)
    assert.equal(meta['twitter:card'], 'summary_large_image')
    for (const prefix of ['og:', 'twitter:']) {
      assert.equal(meta[prefix + 'title'], title)
      assert.equal(meta[prefix + 'description'], meta.description)
      assert.equal(meta[prefix + 'image'], base.href + 'social.png')
      assert.ok(meta[prefix + 'image:alt'])
    }
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1])
    assert.equal(data.url, url)
    assert.equal(data['@type'], url === base.href ? 'SoftwareSourceCode' : 'TechArticle')
  }
  assert.equal(titles.size, pages.length)
  assert.equal(descriptions.size, pages.length)
})

test('the Skills client can discover every bundled skill under the Pages subpath', async t => {
  const root = '_site/.well-known/agent-skills/'
  const index = JSON.parse(readFileSync(root + 'index.json', 'utf8'))
  const guide = readFileSync('_site/llms.txt', 'utf8')
  const names = readdirSync('skills', { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort()
  assert.deepEqual(index.skills.map(s => s.name).sort(), names)
  for (const { name, url, digest, description } of index.skills) {
    assert.equal(url, name + '.zip')
    assert.ok(guide.includes('/skills/' + name + '/SKILL.md): ' + description))
    const bytes = readFileSync(root + url)
    assert.equal(digest, 'sha256:' + createHash('sha256').update(bytes).digest('hex'))
    const files = unzipSync(bytes)
    for (const path of ['LICENSE', 'NOTICE.md', 'licenses/kirocrew.txt']) assert.ok(files[path]?.length)
    const src = 'skills/' + name + '/'
    for (const path of readdirSync(src, { recursive: true, withFileTypes: true })) {
      if (!path.isFile() || path.name.startsWith('.') || path.name.endsWith('.pyc')) continue
      const file = join(path.parentPath, path.name)
      const key = relative(src, file).replaceAll('\\', '/')
      assert.ok(files[key], file)
      if (!key.endsWith('.md')) assert.ok(readFileSync(file).equals(files[key]), file)
    }
    assert.deepEqual(Object.keys(files).filter(f => posix.basename(f) === 'SKILL.md'), ['SKILL.md'])
    // Map archive paths back to the source tree, including transitive dependencies.
    const original = path => path.startsWith('references/related/')
      ? path.slice('references/related/'.length).replace(/^([^/]+)\/instructions\.md$/, '$1/SKILL.md')
      : name + '/' + path
    const canonical = (text, path, toSource) => text.replace(/\]\(([^)]+)\)/g, (match, link) => {
      if (/^https?:|^#/.test(link)) return match
      const [target, ...fragment] = link.split('#')
      const resolved = posix.join(posix.dirname(path), target)
      return '](' + [toSource(resolved), ...fragment].join('#') + ')'
    })
    for (const [path, contents] of Object.entries(files)) {
      if (!path.endsWith('.md')) continue
      const markdown = Buffer.from(contents).toString()
      if (path !== 'NOTICE.md') {
        const sourcePath = original(path)
        const source = readFileSync(join('skills', sourcePath), 'utf8')
        assert.equal(canonical(markdown, path, original), canonical(source, sourcePath, p => p), name + '/' + path)
      }
      for (const [, link] of markdown.matchAll(/\]\(([^)]+)\)/g)) {
        if (/^https?:/.test(link)) continue
        const [target, anchor] = link.split('#')
        const resolved = target ? posix.join(posix.dirname(path), target) : path
        assert.ok(files[resolved], name + '/' + path + ' links to missing ' + link)
        if (anchor) {
          const headings = Buffer.from(files[resolved]).toString().match(/^#+ .+$/gm) ?? []
          assert.ok(headings.some(h => h.replace(/^#+ /, '').toLowerCase().replaceAll(' ', '-') === anchor), link)
        }
      }
    }
    const delivery = ['full-stop', 'full-send', 'orchestrator', 'plan'].includes(name)
    if (delivery) assert.ok(files['references/related/agy-loop/instructions.md'], name)
    if (name === 'takeover') assert.ok(files['references/related/modernise/instructions.md'])
    if (delivery || name === 'takeover') {
      assert.ok(files['references/related/babysit-pr/scripts/pr-wait'], name)
      assert.ok(files['references/related/file-pr/scripts/coderabbit.mjs'])
      assert.ok(files['references/related/leaving-pr-comments/instructions.md'])
    }
  }

  // Exercise real discovery and digest verification without network access.
  t.mock.method(globalThis, 'fetch', async url => {
    const href = String(url)
    if (!href.startsWith(base.href + '.well-known/agent-skills/')) return new Response(null, { status: 404 })
    const path = '_site/' + href.slice(base.href.length)
    return new Response(readFileSync(path))
  })
  const source = await resolveSource(base.href)
  try {
    assert.equal(source.source.type, 'well-known')
    assert.deepEqual(source.skills.map(s => s.name).sort(), names)
  } finally {
    await source.dispose()
  }
})

test('the published review example reproduces the regression and verifies the fix', t => {
  const example = readFileSync('docs/guide.md', 'utf8').split('## AI code review for regressions')[1].split('## Skill catalog')[0]
  const code = example.match(/```js\n([\s\S]*?)\n```/)[1]
  assert.ok(example.includes('`node example.cjs`'))
  const cwd = mkdtempSync(join(tmpdir(), 'arnstack-example-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'package.json'), '{"type":"module"}')
  const run = source => {
    writeFileSync(join(cwd, 'example.cjs'), source)
    execFileSync(process.execPath, ['example.cjs'], { cwd, stdio: 'pipe' })
  }
  assert.throws(() => run(code), /1 !== 20/)
  run(code.replace('offset: page - 1', 'offset: (page - 1) * limit'))
})
