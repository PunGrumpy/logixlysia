import { beforeEach, describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { flushLogixlysia, logixlysia, useLogger } from '../../src'
import type { Options, SamplingConfig } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { APP_WIDE, isElysia2 } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'
import { neverSettles } from '../_helpers/never-settles'
import { waitFor } from '../_helpers/wait-for'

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
      await laterTurns()

      expect(flushed).toStrictEqual([
        HIDDEN.has(`${layout}: ${ending}`)
          ? expect.any(Number)
          : response.status
      ])
      expect(statuses()).toStrictEqual(flushed)
    }
  )

  // In `guard()` Elysia runs the error hooks twice for it.
  test('an error after the hooks of the plugin has one error line', async () => {
    const { app, levels } = createLogged(build, routed =>
      routed.onAfterHandle(fail).get('/', () => 'ok')
    )

    const response = await app.handle(new Request('http://localhost/'))
    await laterTurns()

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
      await laterTurns()

      expect(body).toBe('instead')
      expect(statuses()).toStrictEqual([200])
    }
  )

  test.each(endings)('a Request sent again at once: %s', async (_, routes) => {
    const { app, statuses } = createLogged(build, routes)
    const request = new Request('http://localhost/')

    await app.handle(request)
    await app.handle(request)
    await app.handle(request)
    await laterTurns()

    expect(statuses()).toHaveLength(3)
  })
})

type Fill = (module: AnyElysia) => AnyElysia

/** Where an instance can sit. Elysia runs other hooks of it in each. */
const PLACES: [string, (app: AnyElysia, fill: Fill) => AnyElysia][] = [
  ['a module', (app, fill) => app.use(fill(new Elysia()))],
  ['group()', (app, fill) => app.group('', fill as never)],
  ['guard()', (app, fill) => app.guard({}, fill as never)]
]

/** Each takes the plugin of the module, which its hooks can go before. */
const OWN_ENDINGS: [
  string,
  (module: AnyElysia, plugin: AnyElysia) => AnyElysia
][] = [
  [
    'a derive before the plugin that answers',
    (module, plugin) =>
      module
        .derive(() => status(401) as never)
        .use(plugin)
        .get('/', () => 'late')
  ],
  [
    'a derive before the plugin that throws',
    (module, plugin) =>
      module
        .derive(fail)
        .use(plugin)
        .get('/', () => 'late')
  ],
  ...Object.entries(ENDINGS)
    .filter(([ending]) => !OUTSIDE.has(ending))
    .map(([ending, routes]): (typeof OWN_ENDINGS)[number] => [
      ending,
      (module, plugin) => routes(module.use(plugin))
    ])
]

describe.each(PLACES)('an instance in %s', (first, placeFirst) => {
  describe.each([
    ...PLACES,
    ['the app after it', (app, fill) => fill(app)] satisfies (typeof PLACES)[0]
  ])('and another in %s', (second, placeSecond) => {
    /** Where the plugin has its line from hooks alone in the tests above. */
    const hookLayout = (which: string): string | undefined => {
      if (first !== 'a module' && second !== 'a module') {
        return 'group'
      }
      return which === 'second' && first === 'a module'
        ? 'sibling modules'
        : undefined
    }
    test('a request that a hook before both answers has one line', async () => {
      const memory = createMemoryTransport()
      const fill: Fill = module =>
        module
          .use(
            logixlysia({
              config: { transports: [memory], useTransportsOnly: true }
            })
          )
          .get('/', () => 'late')

      const app = new Elysia().onRequest(() => status(401))
      await placeSecond(placeFirst(app, fill), fill).handle(
        new Request('http://localhost/')
      )
      await laterTurns()

      // Elysia 1.x runs nothing of a plugin in a group or a guard for it.
      const isSeen =
        isElysia2 ||
        [first, second].some(place => !['group()', 'guard()'].includes(place))
      expect(memory.records.map(({ meta }) => meta?.status)).toStrictEqual(
        isSeen ? [401] : []
      )
    })

    describe.each(['first', 'second'])('a route of the %s', which => {
      const own = createMemoryTransport()
      const other = createMemoryTransport()
      // Elysia 2.0.0-beta.32 drops the plugin of an app whose module has one.
      const isMerged = which === 'second' && second === 'the app after it'
      const appWith = (
        routes: (typeof OWN_ENDINGS)[number][1],
        between: Fill = app => app,
        config: Options['config'] = {}
      ) => {
        const plugin = (transport: typeof own) =>
          logixlysia({
            config: {
              requestId: true,
              transports: [transport],
              useTransportsOnly: true,
              ...config
            }
          })
        const fillOther: Fill = module =>
          module.use(plugin(other)).get('/other', () => 'ok')
        const fillOwn: Fill = module => routes(module, plugin(own))
        const [one, two] =
          which === 'first' ? [fillOwn, fillOther] : [fillOther, fillOwn]
        return placeSecond(between(placeFirst(new Elysia(), one)), two)
      }

      beforeEach(() => {
        own.clear()
        other.clear()
      })

      test.each(OWN_ENDINGS)(
        '%s has one line, from that instance',
        async (ending, routes) => {
          const response = await appWith(routes).handle(
            new Request('http://localhost/')
          )
          await response.text()
          await laterTurns()

          const lines = isMerged
            ? [...own.records, ...other.records]
            : own.records
          expect(isMerged ? [] : other.records).toEqual([])
          expect(lines.map(({ meta }) => meta?.status)).toStrictEqual([
            HIDDEN.has(`${hookLayout(which)}: ${ending}`)
              ? expect.any(Number)
              : response.status
          ])
        }
      )

      test.each(OWN_ENDINGS)(
        '%s has the id of its answer and what a hook told `log`',
        async (_, routes) => {
          let user: string | undefined
          const response = await appWith((module, plugged) =>
            routes(
              module,
              plugged.onBeforeHandle(APP_WIDE, ({ log }) => {
                user = 'u1'
                log.mergeContext({ user })
              })
            )
          ).handle(new Request('http://localhost/'))
          await response.text()
          await laterTurns()

          expect(
            [...own.records, ...other.records].map(({ context, requestId }) => [
              requestId,
              context?.user
            ])
          ).toStrictEqual([
            [response.headers.get('x-request-id') as string, user]
          ])
        }
      )

      test.each(OWN_ENDINGS)(
        '%s has one line for each time its Request is sent',
        async (_, routes) => {
          const app = appWith(routes)
          const request = new Request('http://localhost/')

          await app.handle(request)
          await laterTurns()
          await app.handle(request)
          await laterTurns()

          expect(isMerged ? [] : other.records).toEqual([])
          expect(
            own.records.length + (isMerged ? other.records.length : 0)
          ).toBe(2)
        }
      )

      test('has one line with the wrap of another plugin between the two', async () => {
        const { headers } = await appWith(
          (module, plugged) => module.use(plugged).get('/', () => 'ok'),
          app =>
            app.wrap(
              fetch => (request: Request, server: unknown) =>
                fetch(request, server)
            )
        ).handle(new Request('http://localhost/'))
        await laterTurns()

        expect(isMerged ? [] : other.records).toEqual([])
        // For toEqual() a last line without an id is not there.
        expect(
          [...own.records, ...other.records].map(({ requestId }) => requestId)
        ).toStrictEqual([headers.get('x-request-id') as string])
      })

      const kept: [string, number, NonNullable<SamplingConfig['tail']>][] = [
        ['a request that tail sampling keeps', 3, { status: 200 }],
        ['a request that tail sampling drops', 0, { status: 500 }]
      ]
      if (!(isMerged && isElysia2)) {
        kept.push([
          'an error that tail sampling keeps',
          3,
          { keep: ({ error }) => error instanceof Error }
        ])
      }
      test.each(kept)(
        '%s has %d lines of its handler, through any logger',
        async (kind, count, tail) => {
          const { headers } = await appWith(
            (module, plugged) =>
              module.use(plugged).get('/', ({ log, request, store }) => {
                log.info('own')
                store.logger.info(request, 'own')
                useLogger().info('own')
                return kind.startsWith('an error') ? fail() : 'ok'
              }),
            undefined,
            {
              sampling: { head: { INFO: 0 }, tail },
              useAsyncLocalStorage: true
            }
          ).handle(new Request('http://localhost/'))
          await laterTurns()

          const id = headers.get('x-request-id') as string
          expect(
            [...own.records, ...other.records]
              .filter(({ message }) => message === 'own')
              .map(({ requestId }) => requestId)
          ).toStrictEqual(Array.from({ length: count }, () => id))
        }
      )

      test('has its line when handle() resolves', async () => {
        await appWith((module, plugged) =>
          module.use(plugged).get('/', () => 'ok')
        ).handle(new Request('http://localhost/'))

        expect(own.records.length + (isMerged ? other.records.length : 0)).toBe(
          1
        )
      })
    })
  })
})

test.each(PLACES)(
  'each of three instances in %s has the lines of its routes with the wrap of another plugin between them',
  async (_, place) => {
    const memories = [1, 2, 3].map(() => createMemoryTransport())
    let app: AnyElysia = new Elysia()
    for (const [index, memory] of memories.entries()) {
      const plugin = logixlysia({
        config: {
          requestId: true,
          transports: [memory],
          useTransportsOnly: true
        }
      })
      app = place(app, module =>
        module.use(plugin).get(`/${index}`, () => 'ok')
      ).wrap(
        fetch => (request: Request, server: unknown) => fetch(request, server)
      )
    }

    const sent = await Array.fromAsync(memories.keys(), async index => {
      const { headers } = await app.handle(
        new Request(`http://localhost/${index}`)
      )
      await laterTurns()
      return headers.get('x-request-id') as string
    })

    expect(
      memories.map(({ records }) => records.map(({ requestId }) => requestId))
    ).toStrictEqual(sent.map(id => [id]))
  }
)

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
    await waitFor(() => statuses().length > 1)
    await laterTurns()

    expect(statuses()).toStrictEqual([403, 403])
  }
)
