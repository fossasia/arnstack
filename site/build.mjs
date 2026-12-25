import { readFileSync, mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { buildDiscovery } from './discovery.mjs'
import { chatPicker } from './chat.mjs'
import { marked } from 'marked'

const repo = 'https://github.com/fossasia/arnstack'
const base = 'https://fossasia.github.io/arnstack/'
const routes = {
  'Quick start': {
    path: 'quick-start/', titleTag: 'Install Arnstack skills with npm',
    description: 'Set up Arnstack for one repository or all your projects, run your first coding agent skill and update the CLI and skills.',
  },
  Architecture: {
    path: 'architecture/', titleTag: 'Coding agent orchestration · Arnstack architecture',
    description: 'Compare direct sessions, team leads and orchestrators. See how Arnstack assigns work to sub-agents and verifies their results.',
  },
  'Everyday workflows': {
    path: 'workflows/', titleTag: 'Coding agent workflows for issues and PRs · Arnstack',
    description: 'Follow Arnstack examples for triaging issues, building features from a requirements document, reviewing pull requests and recovering from failed checks.',
  },
  'AI code review for regressions': {
    path: 'ai-code-review/', titleTag: 'How to catch regressions with AI code review · Arnstack',
    description: 'Try a read-only code review prompt with a JavaScript pagination bug. Check the result with a runnable test, then review your own diff with Arnstack.',
  },
  'Skill catalog': {
    path: 'skills/', titleTag: 'Arnstack skills for ChatGPT, Claude and coding agents',
    description: 'Copy an Arnstack prompt or download all 24 skills for ChatGPT or Claude. Plan, debug, test and review code in chat or a coding agent.',
  },
  'Command reference': {
    path: 'commands/', titleTag: 'Arnstack CLI command reference',
    description: 'Find Arnstack commands for project setup, resumable runs, interrupted assignments, model routing and context management.',
  },
  'Privacy and storage': {
    path: 'privacy/', titleTag: 'Project memory, privacy and storage · Arnstack',
    description: 'Learn where Arnstack stores project data, how agents share memory in a checkout and how to review repository facts before saving them.',
  },
  Troubleshooting: {
    path: 'troubleshooting/', titleTag: 'Troubleshoot Arnstack installation and agent runs',
    description: 'Fix missing skills and CLI commands, resolve project setup errors and diagnose blocked assignments or stale checks in Arnstack.',
  },
  'Development and releases': {
    path: 'development/', titleTag: 'Arnstack development, testing and releases',
    description: 'Run the Arnstack tests, check the npm package, build the documentation and learn how Release Please prepares GitHub and npm releases.',
  },
}
const groups = { 0: 'Get started', 2: 'Using Arnstack', 6: 'Resources' }
const slug = s => s.toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-')
const sections = readFileSync('docs/guide.md', 'utf8').split(/^## /m).slice(1)
if (sections.length !== Object.keys(routes).length) throw Error('Update the page routes for the guide sections')
const pages = sections.map(section => {
  const [title, ...lines] = section.split('\n')
  const source = lines.join('\n')
  const headings = [...source.matchAll(/^### (.+)$/gm)].map(m => m[1])
  if (!Object.hasOwn(routes, title)) throw Error('Missing route for ' + title)
  return { title, source, headings, ...routes[title] }
})
const output = '_site'
rmSync(output, { recursive: true, force: true })
mkdirSync(output)
for (const file of ['style.css', 'guide.js', 'mark.svg', 'social.png']) copyFileSync('site/' + file, join(output, file))
for (const family of ['inter', 'jetbrains-mono']) {
  const dir = join('node_modules', '@fontsource-variable', family)
  copyFileSync(join(dir, 'files', family + '-latin-wght-normal.woff2'), join(output, family + '.woff2'))
  copyFileSync(join(dir, 'LICENSE'), join(output, family + '-license.txt'))
}
mkdirSync(join(output, 'explainers'))
for (const file of readdirSync('docs/explainer')) {
  if (/\.(html|js|css)$/.test(file)) copyFileSync(join('docs/explainer', file), join(output, 'explainers', file))
}
copyFileSync('licenses/portfolio.txt', join(output, 'portfolio-license.txt'))
const github = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.1.79-.25.79-.56v-2.18c-3.23.7-3.91-1.37-3.91-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.19 1.78 1.19 1.04 1.78 2.72 1.27 3.38.97.1-.75.4-1.27.74-1.56-2.58-.29-5.29-1.29-5.29-5.74 0-1.27.45-2.31 1.19-3.12-.12-.29-.52-1.47.11-3.07 0 0 .98-.31 3.2 1.19a11 11 0 0 1 5.82 0c2.22-1.5 3.2-1.19 3.2-1.19.63 1.6.23 2.78.11 3.07.74.81 1.19 1.85 1.19 3.12 0 4.46-2.72 5.44-5.31 5.73.42.36.79 1.07.79 2.16v3.02c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z"/></svg>'
const home = {
  titleTag: 'Arnstack · Coding agent skills and multi-agent orchestration', headings: [], path: '', source: '',
  description: 'Use 24 open-source skills to plan, build, test and review pull requests with Codex, Claude Code, T3 Code and Antigravity.',
}
const image = base + 'social.png'
const imageAlt = 'Arnstack skills for coding agents. The orchestrator connects planning, building, testing and review.'
const attribute = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
function metadata(page) {
  const url = base + page.path
  const title = attribute(page.titleTag)
  const description = attribute(page.description)
  const structured = {
    '@context': 'https://schema.org',
    ...(page === home
      ? { '@type': 'SoftwareSourceCode', name: 'Arnstack', codeRepository: repo, programmingLanguage: 'JavaScript' }
      : { '@type': 'TechArticle', headline: page.titleTag, about: { '@id': base } }),
    '@id': url, url, image, description: page.description,
  }
  return `<title>${title}</title>
<meta name="description" content="${description}">
<link rel="alternate" type="text/plain" title="Arnstack documentation index" href="${base}llms.txt">
<link rel="canonical" href="${url}">
<meta property="og:site_name" content="Arnstack">
<meta property="og:type" content="${page === home ? 'website' : 'article'}">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${imageAlt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${imageAlt}">
<script type="application/ld+json">${JSON.stringify(structured).replaceAll('<', '\\u003c')}</script>`
}

writeFileSync(join(output, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[home, ...pages].map(page => `  <url><loc>${base + page.path}</loc></url>`).join('\n')}
</urlset>
`)
buildDiscovery({ output, base, repo, pages })
const landing = readFileSync('site/home.html', 'utf8')
  .replace('{{factory}}', () => readFileSync('site/factory.svg', 'utf8'))
  .replace('{{directory}}', pages.map(p => `<a href="./${p.path}">${p.title}<span>↗</span></a>`).join(''))
const oldAnchors = [pages[0].title, ...pages[0].headings].map(slug)
for (const [i, page] of [...pages, home].entries()) {
  const root = page.path ? '../' : './'
  const link = p => root + p.path
  const nav = pages.map((p, n) =>
    (groups[n] ? '<h2>' + groups[n] + '</h2>' : '') +
    '<a href="' + link(p) + '"' + (p === page ? ' aria-current="page"' : '') + '>' + p.title + '</a>').join('')
  const outline = page.headings.map(h => '<a href="#' + slug(h) + '">' + h + '</a>').join('')
  const sections = pages.flatMap(p => [p.title, ...p.headings].map(h =>
    '<a href="' + link(p) + '#' + slug(h) + '">' + h + '<small>' + p.title + '</small></a>')).join('')
  let html = marked.parse(page.source)
    .replace(/<h3>(.*?)<\/h3>/g, (_, h) => '<h2 id="' + slug(h) + '">' + h + '</h2>')
    .replace(/href="([^"]+)"/g, (_, url) => {
      if (url.startsWith('https://')) return 'href="' + url + '"'
      if (url.startsWith('#')) {
        const target = pages.find(p => [p.title, ...p.headings].some(h => slug(h) === url.slice(1)))
        if (!target) throw Error('Unknown guide anchor ' + url)
        return 'href="' + (target === page ? '' : link(target)) + url + '"'
      }
      if (/^explainer\/[a-z-]+\.html$/.test(url)) {
        if (!existsSync(join('docs', url))) throw Error('Missing explainer ' + url)
        return 'href="' + root + 'explainers/' + posix.basename(url) + '"'
      }
      const path = posix.normalize('docs/' + url)
      if (!existsSync(path.split('#')[0])) throw Error('Missing source ' + path)
      return 'href="' + repo + '/blob/main/' + path + '"'
    })
    .replace(/<iframe ([^>]*)src="explainer\/([a-z-]+\.html)\?embed"/g, (_, attrs, file) => {
      if (!existsSync(join('docs/explainer', file))) throw Error('Missing explainer ' + file)
      return '<iframe ' + attrs + 'src="' + root + 'explainers/' + file + '?embed"'
    })
    .replace(/(<a href="[^"]+">)?<img src="([^"]+)"([^>]+)>/g, (_, anchor, file, attrs) => {
      mkdirSync(join(output, file, '..'), { recursive: true })
      copyFileSync(join('docs', file), join(output, file))
      const img = '<img loading="lazy" src="' + root + file + '"' + attrs + '>'
      // An image that already links to a page, such as an animation, keeps its link.
      return anchor ? anchor.replace('<a ', '<a class="diagram" ') + img : '<a class="diagram" href="' + root + file + '">' + img + '</a>'
    })
    .replace('<!-- chat-picker -->', () => chatPicker(attribute))
    .replaceAll('<table>', '<div class="table"><table>').replaceAll('</table>', '</table></div>')
  const arrow = (n, label) => pages[n] ? '<a href="' + link(pages[n]) + '"><small>' + label + '</small>' + pages[n].title + '</a>' : '<span></span>'
  const heading = page.title
  const content = page === home ? landing : `<div class="layout">
<nav aria-label="Documentation"><details open><summary>Browse documentation</summary>${nav}</details></nav>
<main><article>
<div class="kicker">ARNSTACK &nbsp; / &nbsp; ${i<2?'GET STARTED':i<6?'USING ARNSTACK':'RESOURCES'}</div>
<h1 id="${slug(heading)}">${heading}</h1>
${html}
</article>
<footer>${arrow(i-1,'← Previous')}${arrow(i+1,'Next →')}</footer>
</main>
<aside>${outline?'<h2>On this page</h2>'+outline:''}</aside>
</div>`
  const markup = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${metadata(page)}
<script>try { document.documentElement.classList.toggle('dark', localStorage.getItem('theme') === 'dark') } catch {}</script>
<link rel="preload" href="${root}inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="icon" href="${root}mark.svg"><link rel="stylesheet" href="${root}style.css">
<script defer src="${root}guide.js"></script></head>
<body${page === home ? ' class="front"' : ''}>
${page === home ? `<script>if (${JSON.stringify(oldAnchors)}.includes(location.hash.slice(1))) location.replace('./quick-start/' + location.search + location.hash)</script>` : ''}
<header><div>
<a class="brand" href="https://angarkar.tech/">Arnav Angarkar</a><span class="slash">/</span><a class="docs" href="${root}">Arnstack</a>
<button id="search" aria-label="Search documentation"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><span>Find a page…</span><kbd>/</kbd></button>
<a class="github" aria-label="GitHub repository" href="${repo}">${github}<span>GitHub ↗</span></a>
<button id="theme" aria-label="Toggle dark mode" title="Toggle dark mode">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="17" height="17" aria-hidden="true">
<path class="moon" d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>
<g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g></svg>
</button>
</div></header>
${content}
<dialog aria-label="Find a page"><form method="dialog"><input type="search" aria-label="Search pages and sections" placeholder="Find a page or section…" autofocus><button>Close</button></form>
<div class="results">${sections}<p hidden>No matching section</p></div></dialog>
</body></html>`
  mkdirSync(join(output, page.path), {recursive:true})
  writeFileSync(join(output, page.path, 'index.html'),markup)
}
console.log('Built landing page and ' + pages.length + ' guide pages in ' + output)
