import { Elysia } from 'elysia'
import { createHttpTransport } from '../../src/adapters/shared'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options } from '../../src/interfaces'

let dropped = 0
let flushing = false
const options: Options = {
  config: {
    disableInternalLogger: true,
    fileFormat: 'json',
    logFilePath: process.argv[2],
    onError: () => null,
    showStartupMessage: false,
    transports: [
      createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'vendor',
        options: {
          maxBatchSize: 3,
          onDropped: ({ count }) => {
            dropped += count
          },
          onError: () => null
        },
        url: process.env.VENDOR ?? ''
      })
    ]
  }
}
const app = new Elysia()
  .use(logixlysia(options))
  .get('/:id', async ({ log, params, status }) => {
    await Bun.sleep(Number(params.id.slice(1, -1)) % 11)
    // Bun 1.3 still serves an open connection after `stop()` has resolved, and
    // a flush only promises the lines logged before it.
    if (flushing) {
      return status(503)
    }
    log.info(params.id)
    return 'ok'
  })
  .listen({ hostname: '127.0.0.1', port: 0 })
process.once('SIGTERM', async () => {
  await app.stop()
  flushing = true
  const timeoutMs = Number(process.env.STOP_MS)
  await flushLogixlysia(options, { close: true, timeoutMs })
  process.stdout.write(`${dropped}\n`, () => process.exit(0))
})
process.stdout.write(`${app.server?.port}\n`)
