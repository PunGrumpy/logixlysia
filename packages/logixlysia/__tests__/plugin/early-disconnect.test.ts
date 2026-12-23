import { describe, expect, test } from 'bun:test'
import { connect } from 'node:net'
import { Elysia, sse } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'

const logTo = (transport: MemoryTransport, useAsyncLocalStorage = false) =>
  logixlysia({
    config: {
      transports: [transport],
      useAsyncLocalStorage,
      useTransportsOnly: true
    }
  })

const EVENTS = ['data: 1\n\n', 'data: 2\n\n']

/** Builds what the handler returns. `onRead` runs when its body is first read. */
type Answer = (onRead: () => void) => unknown

const ANSWERS: Record<string, Answer> = {
  'a Response over a stream': onRead => {
    const left = [...EVENTS]
    return new Response(
      new ReadableStream<string>({
        pull: controller => {
          onRead()
          const event = left.shift()
          if (event === undefined) {
            controller.close()
          } else {
            controller.enqueue(event)
          }
        }
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    )
  },
  'a generator': function* generate(onRead) {
    onRead()
    yield* EVENTS
  },
  'an async generator': async function* generate(onRead) {
    onRead()
    yield* EVENTS
  },
  'an sse() generator': async function* generate(onRead) {
    onRead()
    yield sse('1')
    yield sse('2')
  }
}

/** When the client leaves. The answer is handed over after the last of them. */
const MOMENTS = ['before the handler', 'in the handler', 'at the first read']

const CASES = Object.keys(ANSWERS).flatMap(name =>
  MOMENTS.flatMap(moment =>
    [false, true].map(
      useAsyncLocalStorage => [name, moment, useAsyncLocalStorage] as const
    )
  )
)

describe('a client that leaves before the answer is handed over', () => {
  test.each(CASES)(
    'gets its one line for %s: %s, useAsyncLocalStorage %p',
    async (name, moment, useAsyncLocalStorage) => {
      const answerOf = async (
        plugin?: ReturnType<typeof logTo>
      ): Promise<Response> => {
        const client = new AbortController()
        const leave = (when: string): void => {
          if (when === moment) {
            client.abort()
          }
        }
        // Elysia 2 answers a client that has left with an empty response, but
        // only in an app that has a hook. The plugin brings some.
        const app = new Elysia().onAfterHandle(() => {})
        if (plugin) {
          app.use(plugin)
        }
        app.get('/', () => {
          leave('in the handler')
          return ANSWERS[name]?.(() => leave('at the first read'))
        })
        leave('before the handler')
        return await app.handle(
          new Request('http://localhost/', { signal: client.signal })
        )
      }
      const memory = createMemoryTransport()

      const bare = await answerOf()
      const logged = await answerOf(logTo(memory, useAsyncLocalStorage))

      // Bun 1.3 neither reads nor cancels the body of a client that has left.
      expect(memory.records).toMatchObject([{ level: 'INFO', status: 200 }])
      expect(await logged.text()).toBe(await bare.text())
      expect(memory.records).toHaveLength(1)
    }
  )

  test.each(Object.keys(ANSWERS))(
    'is logged by a server too: %s',
    async name => {
      const memory = createMemoryTransport()
      const reached = Promise.withResolvers<undefined>()
      const app = new Elysia()
        .use(logTo(memory))
        .get('/', async ({ request }) => {
          const left = Promise.withResolvers<Event>()
          request.signal.addEventListener('abort', left.resolve)
          reached.resolve(undefined)
          await left.promise
          return ANSWERS[name]?.(() => {})
        })
        .listen(0)
      try {
        const client = connect(app.server?.port ?? 0, 'localhost')
        client.write('GET / HTTP/1.1\r\nhost: localhost\r\n\r\n')
        await reached.promise
        client.destroy()

        expect(
          await memory.waitFor(record => record.path === '/')
        ).toMatchObject({ level: 'INFO', status: 200 })
      } finally {
        await app.stop(true)
      }
    }
  )
})
