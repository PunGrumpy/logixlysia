import { describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { neverSettles } from '../_helpers/never-settles'

class TeapotError extends Error {
  readonly name = 'TeapotError'

  toResponse(): Response {
    return new Response(this.message, { status: 418 })
  }
}

const fail = (): never => {
  throw new Error('boom')
}

/** The ways a request can end. Each of them skips other hooks. */
const ENDINGS: Record<string, (app: AnyElysia) => AnyElysia> = {
  'a Response': app => app.get('/', () => new Response('ok', { status: 202 })),
  'a beforeHandle that answers': app =>
    app.onBeforeHandle(() => status(400)).get('/', () => 'late'),
  'a missing route': app => app,
  'a hook that reads one value of a generator and answers': app =>
    app
      .onAfterHandle(async ({ response, responseValue }) => {
        await ((responseValue ?? response) as Generator).next()
        return 'instead'
      })
      .get('/', function* generate() {
        yield 'one'
      }),
  'a derive that answers': app =>
    app.derive(() => status(403) as never).get('/', () => 'late'),
  'a thrown Response': app =>
    app.get('/', () => {
      throw new Response('no', { status: 409 })
    }),
  'a thrown status()': app =>
    app.get('/', () => {
      throw status(429)
    }),
  'a value': app => app.get('/', () => 'ok'),
  'an error': app => app.get('/', fail),
  'an error that a hook answers': app =>
    app.onError(() => new Response('sorry', { status: 503 })).get('/', fail),
  'an error with toResponse()': app =>
    app.get('/', () => {
      throw new TeapotError('short and stout')
    }),
  'an onRequest that answers': app =>
    app.onRequest(() => status(401)).get('/', () => 'late')
}

/** These end before Elysia runs the hooks of a `group()` or `guard()`. */
const OUTSIDE = new Set(['a missing route', 'an onRequest that answers'])

/** Here Elysia does not show the hooks the status that it sends. */
const HIDDEN = new Set([
  'group: an error that a hook answers',
  'guard: an error that a hook answers',
  // Elysia 2.0.0-beta.32 only. The others show it.
  ...(isElysia2 ? ['sibling modules: an error with toResponse()'] : [])
])

const streamOf = (text: string): ReadableStream<Uint8Array> =>
  new ReadableStream({
    pull: controller => {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    }
  })

const createLogged = (
  build: (typeof layouts)[number][1],
  routes: (app: AnyElysia) => AnyElysia
) => {
  const memory = createMemoryTransport()
  const options = { config: { transports: [memory], useTransportsOnly: true } }
  const app = build({
    before: each => each,
    plugin: () => logixlysia(options),
    routes
  })
  const levels = () => memory.records.map(({ level }) => level)
  const statuses = () => memory.records.map(({ meta }) => meta?.status)
  return { app, levels, options, statuses }
}

describe.each(layouts)('%s', (layout, build) => {
  const isInside = layout === 'group' || layout === 'guard'
  const endings = Object.entries(ENDINGS).filter(
    ([ending]) => !isInside || !OUTSIDE.has(ending)
  )

  test.each(endings)(
    'a flush right after %s has its one line',
    async (ending, routes) => {
      const { app, options, statuses } = createLogged(build, routes)

      const response = await app.handle(new Request('http://localhost/'))
      await flushLogixlysia(options)
      const flushed = statuses()
      await Bun.sleep(5)

      expect(flushed).toEqual([
        HIDDEN.has(`${layout}: ${ending}`)
          ? expect.any(Number)
          : response.status
      ])
      expect(statuses()).toEqual(flushed)
    }
  )

  // In `guard()` Elysia runs the error hooks twice for it.
  test('an error after the hooks of the plugin has one error line', async () => {
    const { app, levels } = createLogged(build, routed =>
      routed.onAfterHandle(fail).get('/', () => 'ok')
    )

    const response = await app.handle(new Request('http://localhost/'))
    await Bun.sleep(5)

    // With `aot: false` Elysia 1.x answers with what the handler returned.
    expect(levels().filter(level => level === 'ERROR')).toEqual(
      response.ok ? [] : ['ERROR']
    )
  })

  // Nothing ends a generator that was read and then left.
  test.each([
    ['a stream', {}],
    ['an event stream', { 'content-type': 'text/event-stream' }]
  ])(
    'a hook that reads one value of a generator and answers with %s has its one line',
    async (_, headers) => {
      const { app, statuses } = createLogged(build, routed =>
        routed
          .onAfterHandle(async ({ response, responseValue }) => {
            await ((responseValue ?? response) as Generator).next()
            return new Response(streamOf('instead'), { headers })
          })
          .get('/', function* generate() {
            yield 'one'
            yield 'two'
          })
      )

      const response = await app.handle(new Request('http://localhost/'))
      const body = await response.text()
      await Bun.sleep(5)

      expect(body).toBe('instead')
      expect(statuses()).toEqual([200])
    }
  )

  test.each(endings)('a Request sent again at once: %s', async (_, routes) => {
    const { app, statuses } = createLogged(build, routes)
    const request = new Request('http://localhost/')

    await app.handle(request)
    await app.handle(request)
    await app.handle(request)
    await Bun.sleep(5)

    expect(statuses()).toHaveLength(3)
  })
})

test.each([
  ['hangs', () => neverSettles()],
  ['is slow', () => Bun.sleep(10)]
])(
  'the first module writes the line when a hook before the plugin of the second %s',
  async (_, hook) => {
    const { app, statuses } = createLogged(
      ({ plugin, routes }) =>
        new Elysia()
          .use(new Elysia().use(plugin()).get('/sibling', () => 'ok'))
          .use(routes(new Elysia().onAfterResponse(hook).use(plugin()))),
      module => module.derive(() => status(403) as never).get('/', () => 'late')
    )
    const request = new Request('http://localhost/')

    await app.handle(request)
    await app.handle(request)
    await Bun.sleep(30)

    expect(statuses()).toEqual([403, 403])
  }
)
