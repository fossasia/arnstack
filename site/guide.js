// Share the portfolio preference across pages on angarkar.tech.
const theme = document.querySelector('#theme')
function setDark(dark) {
  document.documentElement.classList.toggle('dark', dark)
  theme.setAttribute('aria-pressed', String(dark))
}
setDark(document.documentElement.classList.contains('dark'))
theme.onclick = () => {
  const dark = !document.documentElement.classList.contains('dark')
  setDark(dark)
  try { localStorage.setItem('theme', dark ? 'dark' : 'light') } catch {}
}
window.addEventListener('storage', event => {
  if (event.key === 'theme') setDark(event.newValue === 'dark')
})

// Embedded explainers report their height so the frame fits them.
addEventListener('message', event => {
  if (event.origin !== location.origin || typeof event.data?.arnstackHeight !== 'number') return
  for (const frame of document.querySelectorAll('iframe[data-explainer]')) {
    if (frame.contentWindow === event.source) frame.style.height = Math.ceil(event.data.arnstackHeight) + 'px'
  }
})

const menu = document.querySelector('nav details')
const mobile = matchMedia('(max-width: 780px)')
function resize() { if (menu) menu.open = !mobile.matches }
resize()
mobile.addEventListener('change', resize)

const dialog = document.querySelector('dialog')
const input = dialog.querySelector('input')
const links = [...dialog.querySelectorAll('a')]
function openSearch() {
  input.value = ''
  filter()
  dialog.showModal()
  input.focus()
}
function filter() {
  const term = input.value.trim().toLowerCase()
  for (const a of links) a.hidden = !a.textContent.toLowerCase().includes(term)
  dialog.querySelector('p').hidden = links.some(a => !a.hidden)
}
document.querySelector('#search').onclick = openSearch
document.addEventListener('keydown', e => {
  if (e.key === '/' && !dialog.open && !e.metaKey && !e.ctrlKey) {
    e.preventDefault()
    openSearch()
  }
})
input.oninput = filter
input.onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault()
    links.find(a => !a.hidden)?.click()
  }
}
for (const a of links) a.onclick = () => dialog.close()

for (const block of document.querySelectorAll('pre')) {
  const button = document.createElement('button')
  button.textContent = 'Copy'
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(block.querySelector('code').textContent.trimEnd())
      button.textContent = 'Copied'
    } catch {
      button.textContent = 'Select text'
    }
    setTimeout(() => button.textContent = 'Copy', 1800)
  }
  block.prepend(button)
}

const choices = document.querySelector('.choices')
if (choices) {
  const buttons = choices.querySelectorAll('button')
  function select(active) {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button === active))
      document.getElementById(button.getAttribute('aria-controls')).hidden = button !== active
    }
  }
  for (const button of buttons) button.onclick = () => select(button)
  select(buttons[0])
  choices.hidden = false
}

const skill = document.querySelector('#chat-skill')
if (skill) {
  const prompt = document.querySelector('#chat-prompt')
  const copy = document.querySelector('#chat-copy')
  const status = document.querySelector('#chat-status')
  const download = document.querySelector('#chat-download')
  function showPrompt() {
    prompt.value = skill.selectedOptions[0].dataset.prompt
    prompt.scrollTop = 0
    download.href = './one/arnstack-' + skill.value + '.zip'
    download.textContent = skill.value + ' only ↓'
    status.textContent = ''
  }
  skill.onchange = showPrompt
  showPrompt()
  skill.disabled = false
  copy.hidden = false
  copy.onclick = async () => {
    const text = prompt.value
    try {
      await navigator.clipboard.writeText(text)
      if (text === prompt.value) status.textContent = 'Copied'
    } catch {
      if (text !== prompt.value) return
      prompt.focus()
      prompt.select()
      status.textContent = 'Prompt selected. Use Copy on your device.'
    }
  }
}
