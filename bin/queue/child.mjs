// Detached process-group leader. Wait for the scheduler to persist our pid before
// starting any work. An IPC disconnect (even SIGKILL of the scheduler) fences
// this attempt. Only signal our own group, never a pid read back from disk.
import { spawn } from 'node:child_process'

if (!process.send) throw Error('Expected an Arnstack scheduler.')
process.on('SIGTERM', () => {}) // Let a cooperative command finish first.
const killGroup = () => process.kill(-process.pid, 'SIGKILL')
process.on('disconnect', killGroup)
process.once('message', ({ argv: [file, ...args], timeoutMs }) => {
  // A synchronous Git operation elsewhere in the queue can delay the parent
  // event loop. Enforce a hard stop here after its normal 500 ms grace period.
  setTimeout(() => {
    process.send({ timeout: true })
    killGroup()
  }, timeoutMs + 500)
  const command = spawn(file, args, { stdio: 'inherit' })
  command.on('error', error => process.send({ error: error.code }, () => process.exit(127)))
  // Send the command's status before killing our own group. Descendants must
  // stop even if the scheduler is blocked or dies before handling our exit.
  command.on('exit', code => process.send({ code: code ?? 1 }, killGroup))
})
