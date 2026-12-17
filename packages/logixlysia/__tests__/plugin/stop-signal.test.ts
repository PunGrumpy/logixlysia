import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')
/** Ends a child that never exits well before the test's own timeout. */
const CHILD_KILL_MS = 10_000

/** Bun 1.3 never ends a stream that `stop(true)` closes, so it logs no line. */
const CLOSES_STREAMS = Bun.semver.satisfies(Bun.version, '>=1.4.0')

/** The handler from the Graceful Shutdown docs, with shorter limits. */
const handler = `
process.once('SIGTERM', async () => {
  const closeOpen = async () => {
    await sleep(200)
    await Promise.race([app.stop(true), sleep(300)])
  }
  await Promise.race([app.stop(), closeOpen()])
  await flushLogixlysia(options, { close: true, timeoutMs: 4000 })
  process.exit(0)
})
`

const script = `
import { setTimeout as sleep } from 'node:timers/promises'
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
          held.push(new URL(meta.request.url).pathname)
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
    'exits with an event stream still open and flushes what is held',
    async () => {
      const proc = await runScript(script, {
        cwd: packageRoot,
        timeout: CHILD_KILL_MS
      })

      expect(proc.stderr).toBe('')
      expect(proc.exitCode).toBe(0)
      expect(JSON.parse(proc.stdout)).toEqual(
        CLOSES_STREAMS ? ['/plain', '/stream'] : ['/plain']
      )
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})
