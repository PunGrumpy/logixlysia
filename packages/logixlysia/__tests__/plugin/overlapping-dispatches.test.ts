import { describe, expect, spyOn, test } from 'bun:test'
import { setImmediate } from 'node:timers/promises'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import type { Logger, Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { isElysia2, staticRoute } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { layouts as commonLayouts } from '../_helpers/layouts'
import { seededRandom } from '../_helpers/seeded'

const turns = async (count: number): Promise<void> => {
  await Array.fromAsync({ length: count }, () => setImmediate())
}

const optionsOf = (
  memory: MemoryTransport,
  config: Options['config'] = {}
): Options => ({
  config: {
    requestId: true,
    transports: [memory],
    useTransportsOnly: true,
    ...config
  }
})

type Layout = (typeof commonLayouts)[number]

const layouts: Layout[] = [
  ...commonLayouts,
  [
    'modules with aot: false',
    ({ before, plugin, routes }) =>
      new Elysia({ aot: false })
        .use(new Elysia().use(plugin()).get('/sibling', () => 'ok'))
        .use(routes(before(new Elysia()).use(plugin())))
  ]
]

/** Elysia 1.x tells a plugin here nothing of a request that ends before it. */
const isTold = ([name]: Layout): boolean =>
  isElysia2 || !['group', 'guard', 'modules with aot: false'].includes(name)

/** Elysia 1.x runs the hooks of the plugin here, and not its wrap. */
const isWrapped = (layout: Layout): boolean =>
  isElysia2 || (isTold(layout) && !layout[0].includes('aot: false'))

/** Every line of a request waits for its end, and each of them is kept. */
const SAMPLING = { head: { INFO: 0 }, tail: { status: 200 } }

/** What an answer and its line have in common. `visit` is from the context. */
const nameOf = (visit: unknown, status?: number, id?: string | null): string =>
  `visit ${visit}, status ${status}, id ${id ?? undefined}`

const linesOf = (memory: MemoryTransport, isOwn: boolean): string[] =>
  memory.records
    .filter(({ message }) => (message === 'works') === isOwn)
    .map(({ context, requestId, status }) =>
      nameOf(context?.visit, isOwn ? undefined : status, requestId)
    )
    .toSorted()

/** What a hook of the app does before the plugin sees the request. */
const EARLY = ['answers', 'passes', 'sends it again', 'throws'] as const

const planOf = (seed: number) => {
  const { pick, upTo } = seededRandom(seed)
  const layout = pick(layouts)
  return {
    answersErrors: pick([true, false]),
    early: pick(
      EARLY.filter(does => isTold(layout) || !/answers|throws/u.test(does))
    ),
    hook: pick(['onRequest', 'derive'] as const),
    layout,
    order: pick(['at once', 'in turn', 'one by one'] as const),
    sampling: pick([SAMPLING, undefined]),
    sends: 2 + upTo(3),
    useAsyncLocalStorage: pick([true, false]),
    visits: Array.from({ length: 12 }, () => ({
      acts: pick([true, false]),
      asks: pick([true, false]),
      waits: upTo(3),
      works: upTo(5)
    }))
  }
}

/** Handles one Request several times. Every visit has a status of its own. */
const handleAgain = async (seed: number) => {
  const { answersErrors, early, hook, layout, order, sends, ...plan } =
    planOf(seed)
  const { sampling, useAsyncLocalStorage, visits } = plan
  const memory = createMemoryTransport()
  const answers: string[] = []
  const works: string[] = []
  const visitOf = new Map<number, number | string>([[299, 'other']])
  const request = new Request('http://localhost/')
  let started = 0
  let handled = 0
  const send = async (app: AnyElysia, sent = request): Promise<void> => {
    const { headers, status } = await app.handle(sent)
    const id = headers.get('x-request-id')
    const visit = visitOf.get(status)
    answers.push(nameOf(visit, status, id))
    if (typeof visit === 'number') {
      works.push(nameOf(visit, undefined, id))
    }
  }
  const act = async (app: AnyElysia): Promise<Response | undefined> => {
    const mine = started
    started += 1
    if (mine >= visits.length) {
      return
    }
    await turns(visits[mine].waits)
    if (early === 'passes' || !visits[mine].acts) {
      return
    }
    if (early === 'sends it again') {
      await send(app)
      return
    }
    if (early === 'answers') {
      return new Response(null, { status: 240 + mine })
    }
    throw Object.assign(new Error('early'), { status: 440 + mine })
  }
  const [, build] = layout
  const app: AnyElysia = build({
    before: outer => {
      const answering: AnyElysia = answersErrors
        ? outer.onError(
            ({ error }) =>
              new Response('sorry', {
                status: (error as { status?: number }).status
              })
          )
        : outer
      return hook === 'derive' && early !== 'answers'
        ? answering.derive(async () => ({ early: await act(app) }))
        : answering.onRequest(() => act(app))
    },
    plugin: () =>
      logixlysia(optionsOf(memory, { sampling, useAsyncLocalStorage })),
    routes: routed =>
      routed
        .get('/other', ({ log, set }) => {
          log.mergeContext({ visit: 'other' })
          set.status = 299
        })
        .get('/', async ({ log, set }) => {
          handled += 1
          const mine = handled
          const { asks, works: turnsOfWork } = visits[mine % visits.length]
          visitOf.set(200 + mine, mine)
          log.mergeContext({ visit: mine })
          if (useAsyncLocalStorage) {
            // In a second module this is the logger of the first instance.
            useLogger().mergeContext({ visit: mine })
          }
          if (asks) {
            await send(app, new Request('http://localhost/other'))
          }
          await turns(turnsOfWork)
          // Without a wrap, a request that awaits leaves its caller its logger.
          const isKept = useAsyncLocalStorage && (!asks || isWrapped(layout))
          ;(isKept ? useLogger() : log).info('works')
          set.status = 200 + mine
        })
  })
  if (order === 'at once') {
    await Promise.all(Array.from({ length: sends }, () => send(app)))
  } else {
    const all = await Array.fromAsync({ length: sends }, async (_, index) => {
      const sent = send(app)
      await (order === 'in turn' ? sent : turns(visits[index].waits))
      return [sent]
    })
    await Promise.all(all.flat())
  }
  await laterTurns()
  return { answers, memory, works }
}

describe('one Request handled several times', () => {
  test.each(Array.from({ length: 80 }, (_, seed) => seed))(
    'keeps its visits apart (seed %d)',
    async seed => {
      const { answers, memory, works } = await handleAgain(seed)

      expect(linesOf(memory, false)).toEqual(answers.toSorted())
      expect(linesOf(memory, true)).toEqual(works.toSorted())
    }
  )
})

describe.each(layouts.filter(isTold))(
  'a Request that a hook before the plugin sometimes ends, %s',
  (_, build) => {
    test.each<
      [string, (app: AnyElysia, end: () => Response | undefined) => AnyElysia]
    >([
      ['answers', (app, end) => app.onRequest(end)],
      [
        'throws, and an error hook answers',
        (app, end) => {
          let answer: Response | undefined
          return app
            .onError(() => answer)
            .onRequest(() => {
              answer = end()
              if (answer) {
                throw new Error('early')
              }
            })
        }
      ]
    ])('has one line each time: it %s', async (_name, endWith) => {
      const memory = createMemoryTransport()
      let visits = 0
      const app = build({
        before: outer =>
          endWith(outer, () => {
            visits += 1
            return visits % 2 === 1
              ? new Response(null, { status: 210 + visits })
              : undefined
          }),
        plugin: () => logixlysia(optionsOf(memory)),
        routes: routed =>
          routed.get('/', async () => {
            // The hooks that run after the answer before this one are due.
            await turns(3)
            return 'ok'
          })
      })
      const request = new Request('http://localhost/')

      const statuses = await Array.fromAsync({ length: 4 }, async () => {
        const { status } = await app.handle(request)
        return status
      })
      await laterTurns()

      // An error hook of a module does not answer it on Elysia 2.
      expect(statuses.map(status => status === 200)).toEqual([
        false,
        true,
        false,
        true
      ])
      expect(
        memory.records.map(({ status }) => status ?? 0).toSorted()
      ).toEqual(statuses.toSorted())
    })
  }
)

test.each(layouts.filter(isTold))(
  'a Request that a line was written for has its own when a hook answers, %s',
  async (_, build) => {
    const memory = createMemoryTransport()
    const stored: { logger?: Logger } = {}
    let isOpen = true
    const app = build({
      before: outer =>
        outer.onRequest(() =>
          isOpen ? undefined : new Response(null, { status: 211 })
        ),
      plugin: () => logixlysia(optionsOf(memory)),
      routes: routed =>
        routed.get('/logger', ({ store }) => {
          stored.logger = store.logger
        })
    })
    await app.handle(new Request('http://localhost/logger'))
    await laterTurns()
    memory.clear()
    isOpen = false
    const request = new Request('http://localhost/')

    stored.logger?.info(request, 'before')
    await app.handle(request)
    await laterTurns()

    expect(memory.records.map(({ status }) => status)).toStrictEqual([
      undefined,
      211
    ])
  }
)

test.each(['before', 'after'])(
  'a wrap %s the plugin that hands the Request to its app again leaves each run its line',
  async place => {
    const memory = createMemoryTransport()
    const app: AnyElysia = new Elysia()
    let runs = 0
    const wrapApp = (): AnyElysia =>
      app.wrap(fetch => (request: Request, server: unknown) => {
        runs += 1
        return runs === 1 ? app.handle(request) : fetch(request, server)
      })
    if (place === 'before') {
      wrapApp()
    }
    app.use(logixlysia(optionsOf(memory))).get('/', ({ log }) => {
      log.mergeContext({ run: runs })
    })
    if (place === 'after') {
      wrapApp()
    }

    await app.handle(new Request('http://localhost/'))
    await laterTurns()

    // The last wrap is the outer one on Elysia 1.x, and the first on Elysia 2.
    const isSeenTwice = (place === 'after') === isElysia2
    expect(memory.records.map(({ context }) => context?.run)).toStrictEqual(
      isSeenTwice ? [2, undefined] : [2]
    )
  }
)

/** An app hands its Request to another one that logs too. */
const handInTwoApps = async (seed: number) => {
  const { pick, upTo } = seededRandom(seed)
  const [outer, inner] = [pick(layouts), pick(layouts)]
  const from = pick(['a hook', 'the handler', 'both'] as const)
  const isAnswered = isTold(inner) && pick([true, false])
  // The hooks of one plugin cannot tell two apps apart before it has run.
  const isOnePlugin =
    (isWrapped(inner) || from === 'the handler') && pick([true, false])
  const sends = 1 + upTo(3)
  // Without a wrap, nothing tells which of several visits a line belongs to.
  const isClear = isWrapped(inner) || isWrapped(outer) || sends === 1
  const memory = createMemoryTransport()
  const one = logixlysia(optionsOf(memory))
  const plugin = () => (isOnePlugin ? one : logixlysia(optionsOf(memory)))
  const answers: string[] = []
  const works: string[] = []
  const send = async (app: AnyElysia, request: Request): Promise<void> => {
    const { headers, status } = await app.handle(request)
    const id = headers.get('x-request-id')
    const visit = { 201: 'outer', 202: 'inner' }[status]
    answers.push(nameOf(visit, status, id))
    if (isClear && visit === 'inner') {
      works.push(nameOf(visit, undefined, id))
    }
  }
  const innerApp = inner[1]({
    before: app =>
      isAnswered
        ? app.onRequest(() => new Response(null, { status: 203 }))
        : app,
    plugin,
    routes: routed =>
      routed.get('/', async ({ log, request, set, store }) => {
        log.mergeContext({ visit: 'inner' })
        await turns(upTo(3))
        if (isClear) {
          store.logger.info(request, 'works', { visit: 'inner' })
        }
        set.status = 202
      })
  })
  const outerApp = outer[1]({
    before: app =>
      from === 'the handler'
        ? app
        : app.onRequest(async ({ request }) => {
            await send(innerApp, request)
            await turns(upTo(3))
          }),
    plugin,
    routes: routed =>
      routed.get('/', async ({ log, request, set }) => {
        log.mergeContext({ visit: 'outer' })
        if (from !== 'a hook') {
          await send(innerApp, request)
        }
        set.status = 201
      })
  })
  const request = new Request('http://localhost/')
  await Promise.all(
    Array.from({ length: sends }, () => send(outerApp, request))
  )
  await laterTurns()
  return { answers, memory, works }
}

describe('one Request that two apps handle', () => {
  test.each([
    ['the handler of one with the same plugin', true],
    ['a hook before the plugin of the other', false]
  ])(
    'has the line of an app that answers in a hook, asked by %s',
    async (_, isHandler) => {
      const memory = createMemoryTransport()
      const plugin = logixlysia(optionsOf(memory))
      const inner = new Elysia({ aot: false })
        .onRequest(() => new Response(null, { status: 203 }))
        .use(plugin)
      const ask = async ({ request }: { request: Request }) => {
        await inner.handle(request)
        // Its last hooks run before the other app goes on.
        await turns(3)
      }
      const outer = isHandler
        ? new Elysia().use(plugin).get('/', ask)
        : new Elysia()
            .onRequest(ask)
            .use(logixlysia(optionsOf(memory)))
            .get('/', () => 'ok')

      await outer.handle(new Request('http://localhost/'))
      await laterTurns()

      expect(memory.records.map(({ status }) => status)).toStrictEqual([
        203, 200
      ])
    }
  )

  test.each(Array.from({ length: 80 }, (_, seed) => seed))(
    'has a line from each (seed %d)',
    async seed => {
      const { answers, memory, works } = await handInTwoApps(seed)

      expect(linesOf(memory, false)).toEqual(answers.toSorted())
      expect(linesOf(memory, true)).toEqual(works.toSorted())
    }
  )
})

describe.each(layouts)(
  'the loggers of two apps that one Request goes through, %s',
  (_outer, buildOuter) => {
    test.each(
      layouts.flatMap(([name, build]) =>
        ['/', '/fails', '/none'].map((path): [string, string, Layout[1]] => [
          path,
          name,
          build
        ])
      )
    )(
      'each write for their own, %s in %s',
      async (path, _inner, buildInner) => {
        const memory = createMemoryTransport()
        const loggers = new Map<string, Logger>()
        const ids = new Map<unknown, string | null>()
        const request = new Request(`http://localhost${path}`)
        const write = (app: string): void => {
          loggers.get(app)?.mergeContext(request, { app })
          loggers.get(app)?.info(request, 'works')
        }
        const partsOf = (app: string) => ({
          before: (outer: AnyElysia) => outer,
          plugin: () => logixlysia(optionsOf(memory)),
          routes: (routed: AnyElysia) =>
            routed.get('/logger', ({ store }) => {
              loggers.set(app, store.logger)
            })
        })
        const answer = (): string => {
          write('outer')
          write('inner')
          if (path === '/fails') {
            throw new Error('inner')
          }
          return 'ok'
        }
        const inner = buildInner({
          ...partsOf('inner'),
          routes: routed =>
            partsOf('inner')
              .routes(routed)
              .get('/', answer)
              .get('/fails', answer)
        })
        const ask = async (): Promise<string> => {
          const asked = inner.handle(request)
          write('outer')
          const { headers } = await asked
          ids.set('inner', headers.get('x-request-id'))
          write('outer')
          return 'ok'
        }
        const outer = buildOuter({
          ...partsOf('outer'),
          routes: routed => partsOf('outer').routes(routed).get('/*', ask)
        })
        await inner.handle(new Request('http://localhost/logger'))
        await outer.handle(new Request('http://localhost/logger'))
        await laterTurns()
        memory.clear()

        const { headers } = await outer.handle(request)
        ids.set('outer', headers.get('x-request-id'))
        write('outer')
        await laterTurns()
        write('outer')
        // In `group()` and `guard()` nothing sees a request without a route.
        if (ids.get('inner')) {
          write('inner')
        }

        const lines = memory.records.filter(
          ({ message }) => message === 'works'
        )
        expect(lines.length).toBeGreaterThanOrEqual(4)
        expect(lines.map(({ requestId }) => requestId)).toEqual(
          lines.map(({ context }) => ids.get(context?.app) ?? '')
        )
        const routes = {
          inner: path === '/none' ? undefined : staticRoute(path).route,
          outer: '/*'
        }
        expect(lines.map(({ route }) => route)).toStrictEqual(
          lines.map(
            ({ context }) => routes[context?.app as keyof typeof routes]
          )
        )
      }
    )
  }
)

describe.each(layouts)('the logger of the store, %s', (name, build) => {
  test('writes for the visit it is called in', async () => {
    const memory = createMemoryTransport()
    const elsewhere = new Request('http://localhost/elsewhere')
    let visits = 0
    const app: AnyElysia = build({
      before: outer => outer,
      plugin: () => logixlysia(optionsOf(memory)),
      routes: routed =>
        routed.get('/', async ({ log, request, store }) => {
          visits += 1
          const visit = visits
          log.mergeContext({ visit })
          if (visit === 1) {
            await app.handle(request)
          }
          store.logger.info(request, 'works', { visit })
          store.logger.info(elsewhere, 'works', { visit: 'none' })
        })
    })

    await app.handle(new Request('http://localhost/'))
    await laterTurns()

    const { records } = memory
    expect(linesOf(memory, true)).toEqual(
      [
        ...records
          .filter(({ message }) => message !== 'works')
          .map(({ context, requestId }) =>
            nameOf(context?.visit, undefined, requestId)
          ),
        nameOf('none'),
        nameOf('none')
      ].toSorted()
    )
    expect(records).toHaveLength(6)
  })

  test('writes for the last visit once it is over', async () => {
    const memory = createMemoryTransport()
    const stored: { logger?: Logger } = {}
    const app = build({
      before: outer => outer,
      plugin: () => logixlysia(optionsOf(memory)),
      routes: routed =>
        routed
          .get('/logger', ({ store }) => {
            stored.logger = store.logger
          })
          .get('/', () => 'ok')
    })
    await app.handle(new Request('http://localhost/logger'))
    await laterTurns()
    memory.clear()
    const request = new Request('http://localhost/')
    stored.logger?.mergeContext(request, { visit: 'first' })

    const ids = await Array.fromAsync(['first', 'second'], async () => {
      const { headers } = await app.handle(request)
      await laterTurns()
      stored.logger?.info(request, 'works')
      return headers.get('x-request-id')
    })

    // The store has the logger of the first instance on Elysia 1.x and of the
    // last one on Elysia 2. A line has the context of the one that writes it.
    const isOwn = isElysia2
      ? name !== 'nested module'
      : !name.includes('modules')
    expect(linesOf(memory, false)).toEqual(
      [
        nameOf(isOwn ? 'first' : undefined, 200, ids[0]),
        nameOf(undefined, 200, ids[1])
      ].toSorted()
    )
    expect(linesOf(memory, true)).toEqual(
      [
        nameOf('first', undefined, ids[0]),
        nameOf(undefined, undefined, ids[1])
      ].toSorted()
    )
  })
})

/** On Elysia 2 the store has the logger of the module that comes last. */
const buildModules = (
  first: Options,
  second: Options,
  routes: (module: AnyElysia, plugin: AnyElysia) => AnyElysia,
  others: (module: AnyElysia) => AnyElysia = module => module
): AnyElysia =>
  new Elysia()
    .use(others(new Elysia().use(logixlysia(first))))
    .use(routes(new Elysia(), logixlysia(second)))

test('a line before the plugin of a module belongs to the same request', async () => {
  const memory = createMemoryTransport()
  let enriched = 0
  // The first roll of the dice keeps all lines of the request.
  const random = spyOn(Math, 'random')
    .mockReturnValue(0.9)
    .mockReturnValueOnce(0.1)
  const app = buildModules(
    optionsOf(createMemoryTransport(), { requestId: false }),
    optionsOf(memory, {
      enrichers: [
        () => {
          enriched += 1
          return {}
        }
      ],
      sampling: { head: { INFO: 50 } }
    }),
    (module, plugin) =>
      module
        .derive(({ request, store }) => {
          store.logger.info(request, 'early')
        })
        .use(plugin)
        .get('/', () => 'ok')
  )

  const { headers } = await app.handle(new Request('http://localhost/'))
  await laterTurns()
  random.mockRestore()

  const id = headers.get('x-request-id')
  expect(id).toBeString()
  expect(memory.last()?.requestId).toBe(id as string)
  expect(enriched).toBe(1)
})

test('a line through another module gives its request no id', async () => {
  const app = buildModules(
    optionsOf(createMemoryTransport(), { requestId: false }),
    optionsOf(createMemoryTransport()),
    (module, plugin) => module.use(plugin),
    module =>
      module.get('/', ({ request, store }) => {
        store.logger.info(request, 'works')
        return 'ok'
      })
  )

  const { headers } = await app.handle(new Request('http://localhost/'))

  expect(headers.get('x-request-id')).toBeNull()
})

test('a body that fails keeps what it logged through another module', async () => {
  const memory = createMemoryTransport()
  const plugin = () =>
    logixlysia(
      optionsOf(memory, {
        sampling: { head: { INFO: 0 }, tail: { status: 500 } },
        useAsyncLocalStorage: true
      })
    )
  const app = new Elysia()
    .use(new Elysia().use(plugin()).get('/sibling', () => 'ok'))
    .use(
      new Elysia().use(plugin()).get('/', () => {
        const logger = useLogger()
        const body = new ReadableStream({
          pull: async controller => {
            // The line of the module is written by then.
            await turns(5)
            logger.info('works')
            controller.error(new Error('late'))
          }
        })
        return new Response(body, {
          headers: { 'content-type': 'text/event-stream' }
        })
      })
    )

  const response = await app.handle(new Request('http://localhost/'))
  await expect(response.text()).rejects.toThrow('late')
  await laterTurns()

  expect(linesOf(memory, true)).toHaveLength(1)
})

test.each([true, false])(
  'a promise that rejects unawaited keeps what its handler logged through another module (aot: %p)',
  async aot => {
    const memory = createMemoryTransport()
    const returned: unknown[] = []
    const options = optionsOf(memory, {
      sampling: {
        head: { INFO: 0 },
        tail: { keep: ({ error }) => error instanceof Error }
      }
    })
    const app = new Elysia({ aot })
      .use(new Elysia().use(logixlysia(options)).get('/sibling', () => 'ok'))
      .use(
        new Elysia().use(logixlysia(options)).get('/', ({ request, store }) => {
          store.logger.info(request, 'works')
          const later = Bun.sleep(0).then(() => {
            throw new Error('late')
          })
          // Without a second use Bun puts the call after `return`, where Elysia
          // sees it and awaits it.
          returned.push(later)
          return later
        })
      )

    // A compiled route of Elysia 1.4 passes the rejection on.
    await Promise.allSettled([app.handle(new Request('http://localhost/'))])
    await laterTurns()

    expect(linesOf(memory, true)).toHaveLength(1)
  }
)

test.each(layouts)(
  'an app that replaces its store keeps the line of a request, %s',
  async (_, build) => {
    const memory = createMemoryTransport()
    const app = build({
      before: outer => outer,
      plugin: () => logixlysia(optionsOf(memory)),
      routes: routed => routed.state(() => ({})).get('/', () => 'ok')
    })

    const { headers } = await app.handle(new Request('http://localhost/'))
    await laterTurns()

    expect(linesOf(memory, false)).toEqual([
      nameOf(undefined, 200, headers.get('x-request-id'))
    ])
  }
)
