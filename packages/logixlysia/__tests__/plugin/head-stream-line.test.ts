import { describe, expect, test } from 'bun:test'
import { Elysia, sse } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'

const eventStream = (body: BodyInit): Response =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } })

const liveBody = (): ReadableStream =>
  new ReadableStream({
    start: controller => {
      controller.enqueue('data: 1\n\n')
      controller.close()
    }
  })

describe('a HEAD request answered with a stream', () => {
  test.each(['response', 'stream', 'generator'])(
    'writes one access line (%s)',
    async kind => {
      const memory = createMemoryTransport()
      const app = new Elysia()
        .use(
          logixlysia({
            config: { transports: [memory], useTransportsOnly: true }
          })
        )
        .head('/response', () => eventStream('data: 1\n\n'))
        .head('/stream', () => eventStream(liveBody()))
        .head('/generator', function* generator() {
          yield sse('1')
          yield sse('2')
        })
        .listen(0)
      try {
        const answer = await fetch(new URL(kind, app.server?.url), {
          method: 'HEAD'
        })
        expect(answer.status).toBe(200)

        const line = await memory.waitFor(record => record.method === 'HEAD')
        expect(line).toMatchObject({ level: 'INFO', status: 200 })
        expect(memory.records).toHaveLength(1)
      } finally {
        await app.stop(true)
      }
    }
  )
})
