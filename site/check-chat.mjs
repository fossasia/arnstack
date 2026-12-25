// Run after the docs build. Serve the real Pages layout to Chrome without
// contacting a provider, using a loopback server for actual download requests.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'
import { chatSkills } from './chat-prompts.mjs'

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.zip': 'application/zip',
}
const files = new Map()
for (const file of readdirSync('_site', { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !types[extname(file.name)]) continue
  const path = join(file.parentPath, file.name)
  const url = path.replaceAll('\\', '/').replace(/^_site\//, '/arnstack/').replace(/index\.html$/, '')
  files.set(url, path)
}
const server = createServer((req, res) => {
  const file = files.get(req.url)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(file)] })
  res.end(readFileSync(file))
})
let base
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })

async function checkPage(width, javaScriptEnabled) {
  const page = await browser.newPage({
    viewport: { width, height: 900 }, javaScriptEnabled,
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (!url.startsWith(base)) {
      errors.push('Unexpected request to ' + url)
      return route.abort()
    }
    return route.continue()
  })
  await page.goto(base + 'skills/#use-arnstack-with-chatgpt')
  const picker = page.locator('[data-chat]')
  const skill = picker.locator('#chat-skill')
  const prompt = picker.locator('#chat-prompt')
  const copy = picker.locator('#chat-copy')
  assert.equal(await skill.inputValue(), 'review')
  assert.ok((await prompt.inputValue()).includes(chatSkills.review.example))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

  async function download(path) {
    console.log('Downloading ' + path + ' at ' + width + 'px')
    const [result] = await Promise.all([
      page.waitForEvent('download'),
      picker.locator('a[download][href="./' + path + '"]').click(),
    ])
    assert.equal(result.suggestedFilename(), path.split('/').at(-1))
    assert.ok(readFileSync(join('_site/skills', path)).equals(readFileSync(await result.path())), path)
  }
  await download('arnstack-chatgpt.zip')
  await download('arnstack-claude.zip')
  if (javaScriptEnabled) {
    for (const [name, { example, steps }] of Object.entries(chatSkills)) {
      await skill.selectOption(name)
      const text = await prompt.inputValue()
      assert.ok(text.includes(example) && text.includes(steps), name)
      await copy.click()
      await picker.getByText('Copied', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
      // Verify every selection over HTTP without relying on dozens of
      // consecutive native downloads in one tab, which Chrome can throttle.
      const path = 'one/arnstack-' + name + '.zip'
      const href = await picker.locator('#chat-download[download]').getAttribute('href')
      assert.equal(href, './' + path)
      const response = await page.request.get(new URL(href, page.url()).href, { maxRedirects: 0 })
      assert.equal(response.status(), 200, path)
      assert.ok(readFileSync(join('_site/skills', path)).equals(await response.body()), path)
      await response.dispose()
    }
    // Exercise a native download after changing away from the default.
    await skill.selectOption('debug')
    await download('one/arnstack-debug.zip')
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await copy.click()
    assert.ok(await prompt.evaluate(el => document.activeElement === el &&
      el.selectionStart === 0 && el.selectionEnd === el.value.length))
  } else {
    assert.ok(await skill.isDisabled() && await copy.isHidden())
    await download('one/arnstack-review.zip')
  }
  assert.deepEqual(errors, [])
  await page.close()
  console.log('Checked chat picker at ' + width + 'px with JavaScript ' + (javaScriptEnabled ? 'enabled' : 'disabled'))
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port + '/arnstack/'
  await checkPage(1280, true)
  await checkPage(390, true)
  await checkPage(320, false)
} finally {
  server.close()
  await browser.close()
}
