import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')
/** Ends a child that never exits well before the test's own timeout. */
const CHILD_KILL_MS = 10_000

/** The handler from the Graceful Shutdown docs, with a 200 ms stop limit. */
const handler = `
process.once('SIGTERM', async () => {
  const closeOpen = setTimeout(() => app.stop(true), 200)
  await app.stop()
  clearTimeout(closeOpen)
  await flushLogixlysia(options, { close: true, timeoutMs: 5000 })
  process.exit(0)
})
`

const script = `
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from './src'

const held = []
const flushed = []
const options = {
  config: {
    disableFileLogging: true,
    disableInternalLogger: true,
    showStartupMessage: false,
    transports: [
      {
        flush: () => {
          flushed.push(...held.splice(0))
        },
        log: (_level, _message, meta) => {
          held.push(meta?.request?.route)
        }
      }
    ]
  }
}
const encoder = new TextEncoder()
const app = new Elysia()
  .use(logixlysia(options))
  .get('/plain', () => 'ok')
  .get(
    '/stream',
    () =>
      new Response(
        new ReadableStream({
          pull: async controller => {
            await Bun.sleep(20)
            controller.enqueue(encoder.encode('data: tick\\n\\n'))
          }
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      )
  )
  .listen({ hostname: '127.0.0.1', port: 0 })

const base = 'http://127.0.0.1:' + app.server.port
await (await fetch(base + '/plain')).text()
const stream = (await fetch(base + '/stream')).body.getReader()
await stream.read()
stream.closed.catch(() => {})

process.on('exit', () => {
  process.getBuiltinModule('node:fs').writeSync(1, JSON.stringify(flushed))
})
${handler}
process.kill(process.pid, 'SIGTERM')
`

describe('the documented SIGTERM handler', () => {
  test(
    'exits with an event stream still open and flushes every access line',
    async () => {
      const proc = await runScript(script, {
        cwd: packageRoot,
        timeout: CHILD_KILL_MS
      })

      expect(proc.stderr).toBe('')
      expect(proc.exitCode).toBe(0)
      expect(JSON.parse(proc.stdout)).toEqual(['/plain', '/stream'])
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})
