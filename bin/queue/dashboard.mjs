import { redact } from './providers.mjs'

const plain = value => redact(value).replace(/[\n\t]/g, ' ')

export function summary(run, offset = 0, size = run.items.length) {
  const count = status => run.items.filter(item => item.status === status).length
  const totals = [
    count('accepted') + '/' + run.items.length + ' complete', count('running') + ' active',
    count('failed') + ' failed', count('blocked') + ' blocked',
    run.used + ' tokens' + (run.unknownUsage ? ' + ' + run.unknownUsage + ' unknown' : ''),
  ]
  const rows = run.items.slice(offset, offset + size).map(item => {
    const who = item.stage === 'review' ? item.reviewer : item.stage === 'test' ? 'test' : item.provider
    const note = item.status === 'accepted' ? item.branch + ' ' + item.commit.slice(0, 12) :
      item.status === 'blocked' ? 'waiting on ' + (item.after.join(', ') || 'provider') : item.error ?? ''
    return [item.id, item.stage || item.status, who, '#' + item.attempt, note].join('  ').trimEnd()
  })
  return ['Queue ' + run.runId + '  ' + run.status, totals.join(' · '), ...rows].map(plain).join('\n')
}

// No terminal escapes in pipes. Raw mode belongs to this view only.
export function dashboard(stop, watching = false) {
  const input = process.stdin
  const output = process.stderr
  if (!input.isTTY || !output.isTTY) throw Error('Interactive dashboard requires a terminal.')
  let offset = 0, run
  const previous = input.isRaw
  const height = () => Math.max(1, output.rows - 5)
  function draw(value = run) {
    run = value
    if (!run) return
    offset = Math.max(0, Math.min(offset, run.items.length - height()))
    const lines = summary(run, offset, height()).split('\n')
    lines.push('j/k scroll · q ' + (watching ? 'quit view' : 'cancel queue') + ' · ' + (offset + 1) + '–' + Math.min(run.items.length, offset + height()))
    output.write('\x1b[H\x1b[2J' + lines.map(line => line.slice(0, Math.max(1, output.columns - 1))).join('\n'))
  }
  function key(data) {
    if (['q', '\x03'].includes(data.toString())) return stop()
    if (['j', '\x1b[B'].includes(data.toString())) offset++
    if (['k', '\x1b[A'].includes(data.toString())) offset--
    draw()
  }
  input.setRawMode(true)
  input.on('data', key)
  input.resume()
  output.on('resize', draw)
  output.write('\x1b[?1049h\x1b[?25l')
  return {
    draw,
    close() {
      output.off('resize', draw)
      input.off('data', key)
      input.setRawMode(previous)
      input.pause()
      output.write('\x1b[?25h\x1b[?1049l')
    },
  }
}
