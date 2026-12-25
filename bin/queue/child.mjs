// Detached process-group leader. Wait for the scheduler to persist our pid before
// starting any work. An IPC disconnect (even SIGKILL of the scheduler) fences
// this attempt. Only signal our own group, never a pid read back from disk.
import { spawn } from 'node:child_process'

if (!process.send) throw Error('Expected an Arnstack scheduler.')
process.on('SIGTERM', () => {}) // Let a cooperative command finish first.
process.on('disconnect', () => process.kill(-process.pid, 'SIGKILL'))
process.once('message', ({ argv: [file, ...args], timeoutMs }) => {
  // A synchronous Git operation elsewhere in the queue can delay the parent
  // event loop. Enforce a hard stop here after its normal 500 ms grace period.
  setTimeout(() => {
    process.send({ timeout: true })
    process.kill(-process.pid, 'SIGKILL')
  }, timeoutMs + 500)
  const command = spawn(file, args, { stdio: 'inherit' })
  command.on('error', error => process.send({ error: error.code }, () => process.exit(127)))
  command.on('exit', code => process.exit(code ?? 1))
})
