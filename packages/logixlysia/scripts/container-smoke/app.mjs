// The app run.ts serves in a container: the packed package installed on its
// own, with the stop handler from the Graceful Shutdown docs.
import { setTimeout as sleep } from 'node:timers/promises'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from 'logixlysia'

let held = 0
let delivered = 0
const options = {
  config: {
    transports: [
      {
        flush: () => {
          delivered += held
          held = 0
          // stdout carries only the plugin's JSON lines.
          process.stderr.write(`delivered ${delivered}\n`)
        },
        log: () => {
          held += 1
        }
      }
    ]
  },
  preset: 'prod'
}

const encoder = new TextEncoder()
const app = new Elysia()
  .use(logixlysia(options))
  .get('/plain', () => 'ok')
  .get(
    '/events',
    () =>
      new Response(
        new ReadableStream({
          pull: async controller => {
            await sleep(100)
            controller.enqueue(encoder.encode('data: tick\n\n'))
          }
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      )
  )
  .listen(3000)

process.once('SIGTERM', async () => {
  const closeOpen = async () => {
    await sleep(3000)
    await Promise.race([app.stop(true), sleep(1000)])
  }
  await Promise.race([app.stop(), closeOpen()])
  await flushLogixlysia(options, { close: true, timeoutMs: 4000 })
  process.exit(0)
})
