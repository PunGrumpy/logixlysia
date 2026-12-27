import { describe, expect, test } from 'bun:test'
import { Elysia, sse, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type { EnricherLike, EnricherResponseInput } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { losesCookies } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

type Build = (typeof layouts)[number][1]
type ResponseHeaders = EnricherResponseInput['headers']
/** What a handler does with `set`, and what it returns. */
type Answer = (set: { headers: object }) => unknown

const appOf = (
  build: Build,
  enrichers: EnricherLike[],
  routes: (app: AnyElysia) => AnyElysia,
  requestId = false
) => {
  const memory = createMemoryTransport()
  const app = build({
    before: bare => bare,
    plugin: () =>
      logixlysia({
        config: {
          enrichers,
          requestId,
          transports: [memory],
          useTransportsOnly: true
        }
      }),
    routes
  })
  return { app, memory }
}

const cookiesOf = (headers: ResponseHeaders): unknown[] =>
  [headers['set-cookie'] ?? []].flat()

const NAMES = ['x-cache', 'vary', 'etag', 'x-own', 'x-request-id']

const describeHeaders = (
  valueOf: (name: string) => unknown,
  cookies: unknown[]
): string =>
  [
    ...NAMES.map(name => `${name} ${valueOf(name) ?? 'none'}`),
    ...(losesCookies ? [] : [`cookies ${cookies.join(' ')}`])
  ].join(', ')

/** Every answer whose enricher read other headers than the client got. */
const faultsOf = async (
  build: Build,
  answers: [string, Answer][],
  requestId: boolean
): Promise<string[]> => {
  const enricher = {
    response: ({ headers }: EnricherResponseInput) => ({
      read: describeHeaders(name => headers[name], cookiesOf(headers))
    })
  }
  const { app, memory } = appOf(
    build,
    [enricher],
    module =>
      module.get('/:index', ({ params, set }) =>
        answers[Number(params.index)]?.[1](set)
      ),
    requestId
  )
  const faults = await Promise.all(
    answers.map(async ([answer], index) => {
      const path = `/${index}`
      const { headers } = await app.handle(
        new Request(`http://localhost${path}`)
      )
      const got = describeHeaders(
        name => headers.get(name),
        headers.getSetCookie()
      )
      const { context } = await memory.waitFor(record => record.path === path)
      return context.read === got
        ? []
        : [`${answer}: the client got ${got}, and the enricher ${context.read}`]
    })
  )
  return faults.flat()
}

const writing = (headers: [string, string][], returned: () => unknown) =>
  ((set): unknown => {
    for (const [name, value] of headers) {
      Reflect.set(set.headers, name, value)
    }
    return returned()
  }) satisfies Answer

const assigning = (headers: object, returned: () => unknown) =>
  (set => {
    set.headers = headers
    return returned()
  }) satisfies Answer

const TWO_SPELLINGS: [string, string][] = [
  ['vary', 'accept'],
  ['Vary', 'origin'],
  ['Set-Cookie', 'a=1'],
  ['set-cookie', 'b=2']
]
const COOKIES: [string, string][] = [
  ['X-Cache', 'HIT'],
  ['Set-Cookie', 'a=1'],
  ['Set-Cookie', 'b=2']
]

const pinned: [string, Answer][] = [
  ['two spellings of a name', writing(TWO_SPELLINGS, () => 'ok')],
  [
    'two spellings of a name and a Response',
    writing(TWO_SPELLINGS, () => new Response('ok'))
  ],
  [
    'a Set-Cookie and a Response with a cookie of its own',
    writing(
      [['Set-Cookie', 'a=1']],
      () => new Response('ok', { headers: { 'set-cookie': 'r=1' } })
    )
  ],
  ['a Headers object', assigning(new Headers(COOKIES), () => 'ok')],
  [
    'a Headers object and a Response',
    assigning(new Headers(COOKIES), () => new Response('ok'))
  ]
]

/** What a handler can write for each header, spelled in the ways apps do. */
const WRITES: [string, string][][][] = [
  [[], [['x-cache', 'HIT']], [['X-Cache', 'HIT']], [['X-CACHE', 'HIT']]],
  [[], [['vary', 'accept']], [['Vary', 'accept']]],
  [[], [['ETag', '"1"']]],
  [
    [],
    [['set-cookie', 'a=1']],
    [['Set-Cookie', 'a=1']],
    [
      ['Set-Cookie', 'a=1'],
      ['set-cookie', 'b=2']
    ]
  ]
]

const OWN_HEADERS: [string, string][] = [
  ['X-Cache', 'OWN'],
  ['Set-Cookie', 'r=1'],
  ['Set-Cookie', 's=2'],
  ['X-Own', '1']
]

const seeded = (seed: number): Answer => {
  const random = seededRandom(seed)
  const written = WRITES.flatMap(random.pick)
  const own = OWN_HEADERS.slice(random.upTo(OWN_HEADERS.length + 1))
  const returned = random.pick([
    () => 'ok',
    () => status(418, 'teapot'),
    () => new Response('ok', { headers: own }),
    () => {
      throw new Error('boom')
    }
  ])
  return random.upTo(3) === 0
    ? assigning(Object.fromEntries(written), returned)
    : writing(written, returned)
}

const generate = async function* generate(): AsyncGenerator<string> {
  yield 'a'
  await Promise.resolve()
  yield 'b'
}

const STREAMS: Record<string, () => unknown> = {
  'a Response of events': () =>
    new Response(new Blob(['data: 1\n\n']).stream(), {
      headers: { 'content-type': 'text/event-stream' }
    }),
  'a generator': generate,
  'a generator in sse()': () => sse(generate()),
  'a generator in status()': () => status(202, generate()),
  'a generator that fails': async function* fail() {
    yield 'a'
    throw new Error('boom')
  },
  'a sync generator': function* count() {
    yield 1
    yield 2
  }
}

const withAndWithoutId = layouts.flatMap(([layout, build]) => [
  [layout, 'no request id', build, false] as const,
  [layout, 'a request id', build, true] as const
])

/** The layouts in which the plugin sees the response that goes out. */
const wrapped = layouts.filter(([layout]) =>
  ['nested module', 'root', 'two plugins'].includes(layout)
)

const HEADERS = {
  'content-length': '5',
  'content-type': 'text/plain',
  'x-cache': 'HIT'
}

const sized = () => new Response('hello', { headers: HEADERS })

const sizedLater = async () => {
  await sleep(1)
  return sized()
}

const slowly = async function* slowly() {
  yield 'hel'
  await sleep(5)
  yield 'lo'
}

/** Elysia fails to send each of these, so the client gets an error. */
const WITHOUT_TEXT = [
  { 'Set-Cookie': Object.create(null) },
  { 'Set-Cookie': Object.create(null), 'set-cookie': 'a=1' },
  { Vary: 'accept', vary: Symbol('vary') }
]

describe('the response headers an enricher reads', () => {
  test.each(layouts)(
    'hold an X-Cache and a Set-Cookie, as the enrichers of the docs read them (%s)',
    async (_layout, build) => {
      const cacheEnricher = {
        response: ({ headers }: EnricherResponseInput) => ({
          cacheHit: headers['x-cache'] === 'HIT'
        })
      }
      const cookieEnricher = {
        response: ({ headers }: EnricherResponseInput) => ({
          cookiesSet: cookiesOf(headers).length
        })
      }
      const { app, memory } = appOf(
        build,
        [cacheEnricher, cookieEnricher],
        module =>
          module.get('/', ({ set }) => {
            set.headers['X-Cache'] = 'HIT'
            set.headers['Set-Cookie'] = 'a=1'
            return 'ok'
          })
      )

      const { headers } = await app.handle(new Request('http://localhost/'))
      await memory.waitFor(() => true)

      expect(headers.get('x-cache')).toBe('HIT')
      expect(headers.getSetCookie()).toEqual(['a=1'])
      expect(memory.last()?.context).toMatchObject({
        cacheHit: true,
        cookiesSet: 1
      })
    }
  )

  test.each(withAndWithoutId)(
    'are the ones the client gets (%s, %s)',
    async (_layout, _name, build, requestId) => {
      expect(await faultsOf(build, pinned, requestId)).toEqual([])
    }
  )

  test.each(withAndWithoutId)(
    'are the ones the client gets, whatever the handler wrote (seeded, %s, %s)',
    async (_layout, _name, build, requestId) => {
      const answers = Array.from(
        { length: 200 },
        (_, seed): [string, Answer] => [`seed ${seed}`, seeded(seed)]
      )

      expect(await faultsOf(build, answers, requestId)).toEqual([])
    }
  )

  test.each(
    wrapped.flatMap(([layout, build]) => [
      ['none of its own', layout, build, {}] as const,
      ['one of its own', layout, build, { 'x-cache': 'HIT' }] as const
    ])
  )(
    'of an answer that streams, with %s, are the ones the client gets (%s)',
    async (_name, _layout, build, own) => {
      const enricher = {
        response: ({ headers }: EnricherResponseInput) => ({ headers })
      }
      const streams = Object.entries(STREAMS)
      const { app, memory } = appOf(
        build,
        [enricher],
        module =>
          module.get('/:index', ({ params, set }) => {
            Object.assign(set.headers, own)
            return streams[Number(params.index)]?.[1]()
          }),
        true
      )

      const answers = await Promise.all(
        streams.map(async ([name], index) => {
          const path = `/${index}`
          const answer = await app.handle(
            new Request(`http://localhost${path}`)
          )
          const got = Object.fromEntries(answer.headers)
          await Promise.allSettled([answer.text()])
          const { context } = await memory.waitFor(
            record => record.path === path
          )
          return { got, name, read: context.headers }
        })
      )

      expect(answers).toEqual(
        answers.map(({ got, name }) => ({ got, name, read: got }))
      )
      for (const { got } of answers) {
        expect(got).toMatchObject({
          ...own,
          'x-request-id': expect.any(String)
        })
      }
    }
  )

  // Bun takes the headers out of a `Response` as it sends it.
  test.each([
    ...layouts,
    [
      'a route next to two modules',
      ({ plugin, routes }) =>
        routes(
          new Elysia()
            .use(new Elysia().use(plugin()).get('/a', () => 'a'))
            .use(new Elysia().use(plugin()).get('/b', () => 'b'))
        )
    ] satisfies (typeof layouts)[number]
  ])(
    'are still there when the line is written after the answer went out (%s)',
    async (_layout, build) => {
      const enricher = {
        response: ({ headers }: EnricherResponseInput) => ({
          read: `${headers['content-length']} ${headers['x-cache']}`
        })
      }
      const { app, memory } = appOf(build, [enricher], module =>
        module
          .get('/now', () => sized())
          // Elysia does not see that this one has to be awaited.
          .get('/later', ({ query }) => (query.none ? 'none' : sizedLater()))
          .get('/stream', ({ set }) => {
            Object.assign(set.headers, HEADERS)
            return slowly()
          })
      )
      app.listen(0)

      const paths = Array.from({ length: 8 }, () => [
        '/now',
        '/later',
        '/stream'
      ]).flat()
      await Promise.all(
        paths.map(async path => {
          const answer = await fetch(new URL(path, app.server?.url))
          expect(await answer.text()).toBe('hello')
        })
      )
      await waitFor(() => memory.records.length >= paths.length)
      await app.stop(true)

      expect(
        memory.records
          .map(({ context, path }) => `${path} ${context?.read}`)
          .toSorted()
      ).toEqual(paths.map(path => `${path} 5 HIT`).toSorted())
    }
  )

  test.each(layouts)(
    'cost no line when a value has no text (%s)',
    async (_layout, build) => {
      const enricher = { response: () => ({ read: true }) }
      const { app, memory } = appOf(build, [enricher], module =>
        module.get('/:index', ({ params, set }) =>
          assigning(WITHOUT_TEXT[Number(params.index)] ?? {}, () => 'ok')(set)
        )
      )

      const lines = await Promise.all(
        WITHOUT_TEXT.map(async (_headers, index) => {
          const path = `/${index}`
          await Promise.allSettled([
            app.handle(new Request(`http://localhost${path}`))
          ])
          const { context } = await memory.waitFor(
            record => record.path === path
          )
          return context.read
        })
      )

      expect(lines).toEqual([true, true, true])
    }
  )
})
