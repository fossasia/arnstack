import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

test('the README and generated guide resolve pages, diagrams and anchors under /arnstack/', () => {
  execFileSync(process.execPath, ['site/build.mjs'])
  const base = new URL('https://fossasia.github.io/arnstack/')
  const pages = readdirSync('_site', { recursive: true }).filter(path => path.endsWith('index.html'))
  assert.equal(pages.length, 9)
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
  for (const [, ref] of readFileSync('README.md', 'utf8').matchAll(/\]\((https:\/\/angarkar\.tech\/[^)]+)\)/g)) {
    check(new URL(ref), 'README.md')
  }
})
