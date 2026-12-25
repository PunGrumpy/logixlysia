import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia, sse, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { isElysia2 } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'
import { neverSettles } from '../_helpers/never-settles'
import { readingHooks } from '../_helpers/reading-hooks'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

let dir = ''
const file = () => Bun.file(path.join(dir, 'file.txt'))

/** Not valid UTF-8, so it does not survive being read as text. */
const IMAGE = Uint8Array.from({ length: 5000 }, (_, index) => (index * 7) % 256)

/** Sends the image in two parts, so that it cannot name a length. */
const upstream = Bun.serve({
  fetch: () =>
    new Response(
      new ReadableStream({
        async pull(controller) {
          controller.enqueue(IMAGE.subarray(0, 2500))
          await Bun.sleep(1)
          controller.enqueue(IMAGE.subarray(2500))
          controller.close()
        }
      }),
      { headers: { 'content-type': 'image/png' } }
    ),
  port: 0
})

const proxied = () => fetch(upstream.url)

// Elysia 2 answers a HEAD to a `.get()` route with 404.
const METHODS = isElysia2 ? ['GET'] : ['GET', 'HEAD']

const streamOf = (text: string): ReadableStream => new Blob([text]).stream()

/** One object for every request and every app, which has no body to use up. */
const shared = new Response(null, { status: 403 })

const ANSWERS: Record<string, () => unknown> = {
  'a Blob': () => new Blob(['{}'], { type: 'application/json' }),
  'a Response over a Blob': () => new Response(new Blob(['a'])),
  'a Response over a Blob with a type': () =>
    new Response(new Blob(['a,b'], { type: 'text/csv' })),
  'a Response over a file': () => new Response(file()),
  'a Response over a form': () => new Response(new URLSearchParams('a=1')),
  'a Response over a stream': () => new Response(streamOf('streamed')),
  'a Response over an event stream': () =>
    new Response(streamOf('data: 1\n\n'), {
      headers: { 'content-type': 'text/event-stream' }
    }),
  'a Response over bytes': () => new Response(IMAGE),
  'a Response over text': () => new Response('hi'),
  'a Response with its own type': () =>
    new Response('<p>', { headers: { 'content-type': 'text/html' } }),
  'a file': () => file(),
  'a generator': function* generate() {
    yield 'a'
    yield 'b'
  },
  'a part of a file': () => file().slice(2, 5),
  'a proxied image': proxied,
  'a redirect': () => Response.redirect('/elsewhere'),
  'an empty Response': () => new Response(),
  'an object': () => ({ a: 1 }),
  'an sse() generator': async function* generateEvents() {
    yield sse('a')
  },
  'one Response for every request': () => shared,
  'status() with a proxied image': async () => status(200, await proxied()),
  'status() with text': () => status(201, 'created'),
  text: () => 'hi'
}

const names = Object.keys(ANSWERS)

/** Answers `/0` with the first kind, `/1` with the second, and so on. */
const answer = ({ request }: { request?: Request }): unknown => {
  const index = Number(new URL(request?.url ?? '').pathname.slice(1))
  return ANSWERS[names[index] ?? '']?.()
}

/** The places where an app can answer a request. */
const PLACES: Record<string, (app: AnyElysia) => AnyElysia> = {
  afterHandle: app => app.onAfterHandle(answer as never).get('/*', () => ''),
  beforeHandle: app => app.onBeforeHandle(answer).get('/*', () => ''),
  handler: app => app.get('/*', answer),
  'handler that empties set.headers': app =>
    app.get('/*', ({ request, set }) => {
      set.headers = {}
      return answer({ request })
    }),
  mapResponse: app => app.mapResponse(answer as never).get('/*', () => ''),
  onRequest: app => app.onRequest(answer as never).get('/*', () => '')
}

/** Answers with what `app` answers to a request of its own, twice over. */
const relay = (
  routes: AnyElysia,
  last: typeof answer,
  app: () => AnyElysia
): AnyElysia =>
  routes.get('/*', ({ request }) => {
    const left = Number(request.headers.get('x-hops') ?? 2)
    return left === 0
      ? last({ request })
      : app().handle(
          new Request(request.url, { headers: { 'x-hops': `${left - 1}` } })
        )
  })

const isCrossOrigin = (request: Request) => request.headers.has('origin')

/** The places where an app can answer with a `Response` it keeps. */
const SENDERS: Record<
  string,
  (app: AnyElysia, response: Response) => AnyElysia
> = {
  afterHandle: (app, response) =>
    app.onAfterHandle(() => response).get('/', () => ''),
  beforeHandle: (app, response) =>
    app.onBeforeHandle(() => response).get('/', () => ''),
  handler: (app, response) => app.get('/', () => response),
  mapResponse: (app, response) =>
    app.mapResponse(() => response).get('/', () => ''),
  onError: (app, response) =>
    app
      .onError(() => response)
      .get('/', () => {
        throw new Error('answered by the hook')
      }),
  onRequest: (app, response) => app.onRequest(() => response).get('/', () => '')
}

class Login extends Response {
  readonly kind = 'login'
}

/** The hooks that can answer in the place of what a handler returned. */
const REPLACERS: Record<
  string,
  (app: AnyElysia, response: Response) => AnyElysia
> = {
  afterHandle: (app, response) => app.onAfterHandle(() => response),
  // Elysia does not wait for a call it finds behind a condition.
  'afterHandle, in a promise': (app, response) =>
    app.onAfterHandle(({ request }) =>
      request.body ? undefined : Promise.resolve(response)
    ),
  mapResponse: (app, response) => app.mapResponse(() => response),
  'onError, after a hook that fails': (app, response) =>
    app
      .onAfterHandle(() => {
        throw new Error('answered by the hook')
      })
      .onError(({ set }) => {
        set.status = 200
        return response
      })
}

/** The hooks that can answer with what the app sends for another route. */
const RELAYS: Record<string, (app: AnyElysia, hook: never) => AnyElysia> = {
  afterHandle: (app, hook) => app.onAfterHandle(hook),
  beforeHandle: (app, hook) => app.onBeforeHandle(hook),
  mapResponse: (app, hook) => app.mapResponse(hook)
}

/** Elysia runs these through the wrap of the plugin, which sees the answer. */
const wrapped = layouts.filter(
  ([layout]) => !['aot: false', 'group', 'guard'].includes(layout)
)

const createPlugin = () => {
  const memory = createMemoryTransport()
  return {
    memory,
    plugin: () =>
      logixlysia({
        config: {
          requestId: true,
          transports: [memory],
          useTransportsOnly: true
        }
      })
  }
}

/** Every kind twice at once, because an app can send one object again. */
const answersOf = (app: AnyElysia) =>
  Promise.all(
    [...names, ...names].map(async (name, index) => {
      const response = await fetch(
        new URL(`/${index % names.length}`, app.server?.url),
        { headers: { 'x-request-id': `r${index}` }, redirect: 'manual' }
      )
      const body = Buffer.from(await response.arrayBuffer()).toString('latin1')
      const headers = Object.fromEntries(response.headers)
      const { 'x-request-id': id } = headers
      const varying = ['connection', 'date', 'x-request-id']
      if (name.endsWith('a proxied image')) {
        // It has a length when all of it is there before the answer goes out.
        varying.push('content-length', 'transfer-encoding')
      }
      for (const header of varying) {
        Reflect.deleteProperty(headers, header)
      }
      return { body, headers, id, index, name, status: response.status }
    })
  )

const CORS = { 'access-control-allow-origin': '*' }

/**
 * Each layout with what another plugin wrote into `set.headers`. Next to that
 * Elysia makes a `Response` anew, and on Elysia 1.x no hook of a plugin that
 * comes in a setup plugin sees what of.
 */
const nextToOthers = (table: typeof layouts) =>
  table.flatMap(([layout, build]) =>
    (layout === 'setup plugin' && !isElysia2 ? [{}] : [{}, CORS]).map(
      others => [layout, others, build] as const
    )
  )

describe('with a request id the client gets the answer of the app', () => {
  let consoleSpy: ReturnType<typeof spyConsole>

  beforeAll(async () => {
    consoleSpy = spyConsole(['warn'])
    dir = await createTempDir()
    await writeFile(path.join(dir, 'file.txt'), '0123456789')
  })

  afterAll(async () => {
    consoleSpy.restore()
    await upstream.stop(true)
    await removeTempDir(dir)
  })

  test.each(
    wrapped.flatMap(([layout, build]) =>
      Object.entries(PLACES).map(
        ([place, routes]) => [place, layout, build, routes] as const
      )
    )
  )('from %s, %s', async (_place, _layout, build, routes) => {
    const { memory, plugin: withId } = createPlugin()
    const start = (plugin: () => AnyElysia) =>
      build({ before: app => app, plugin, routes }).listen(0) as AnyElysia
    const bare = start(() => new Elysia())
    const logged = start(withId)
    try {
      const expected = await answersOf(bare)
      expect(await answersOf(logged)).toEqual(
        expected.map(sent => ({ ...sent, id: `r${sent.index}` }))
      )
      await memory.waitFor(() => memory.records.length === expected.length)
      expect(
        memory.records.map(({ requestId }) => requestId).toSorted()
      ).toStrictEqual(expected.map(({ index }) => `r${index}`).toSorted())
    } finally {
      await Promise.all([bare.stop(true), logged.stop(true)])
    }
  })

  test.each(nextToOthers(wrapped))(
    'from another route of the app, %s, next to %j',
    async (_layout, others, build) => {
      const start = (plugin: () => AnyElysia) => {
        const app: AnyElysia = build({
          before: outer =>
            outer.onRequest(({ set }) => {
              Object.assign(set.headers, others)
            }),
          plugin,
          routes: routes => relay(routes, answer, () => app)
        })
        return app.listen(0)
      }
      const bare = start(readingHooks)
      const logged = start(createPlugin().plugin)
      // Next to another header Elysia alone reads a proxied image as text, and
      // drops the type of a file.
      const isIntact = ({ name }: { name: string }) =>
        others !== CORS ||
        !/a proxied image$|a Response over a file$/u.test(name)
      try {
        const expected = await answersOf(bare)
        const answers = await answersOf(logged)
        expect(answers.map(({ id }) => id)).toEqual(
          expected.map(({ index }) => `r${index}`)
        )
        expect(answers.filter(isIntact)).toEqual(
          expected
            .filter(isIntact)
            .map(sent => ({ ...sent, id: `r${sent.index}` }))
        )
      } finally {
        await Promise.all([bare.stop(true), logged.stop(true)])
      }
    }
  )

  test.each(
    nextToOthers(wrapped).flatMap(([layout, others, build]) =>
      Object.entries(RELAYS).map(
        ([hook, add]) => [hook, layout, others, build, add] as const
      )
    )
  )(
    'from another route of the app through %s, %s, next to %j',
    async (_hook, _layout, others, build, add) => {
      const askOther = ({ request }: { request: Request }) =>
        request.url.endsWith('/other')
          ? undefined
          : app.handle(new Request('http://localhost/other'))
      const app: AnyElysia = build({
        before: outer =>
          outer.onRequest(({ set }) => {
            Object.assign(set.headers, others)
          }),
        plugin: createPlugin().plugin,
        routes: routes =>
          add(routes, askOther as never)
            .get('/', () => '')
            .get('/other', () => 'other')
      })
      const response = await app.handle(
        new Request('http://localhost/', { headers: { 'x-request-id': 'r0' } })
      )
      expect(await response.text()).toBe('other')
      expect(response.headers.get('x-request-id')).toBe('r0')
    }
  )

  test('a client that leaves ends a stream from another route', async () => {
    const reasons: unknown[] = []
    const app: AnyElysia = relay(
      new Elysia().use(createPlugin().plugin()),
      () =>
        new Response(
          new ReadableStream({
            cancel: reason => {
              reasons.push(reason)
            },
            pull: controller => controller.enqueue('a')
          })
        ),
      () => app
    )
    const response = await app.handle(new Request('http://localhost/'))
    await response.body?.cancel('gone')
    expect(reasons).toEqual(['gone'])
  })

  // Bun before 1.4 counts what came in of it like a text it was made of.
  test('a client can leave a proxied stream from another route', async () => {
    const live = Bun.serve({
      fetch: () =>
        new Response(
          new ReadableStream({
            start: controller => {
              controller.enqueue('a')
            }
          })
        ),
      port: 0
    })
    const app: AnyElysia = relay(
      new Elysia().use(createPlugin().plugin()),
      async () => {
        const { body } = await fetch(live.url)
        return new Response(body)
      },
      () => app
    )
    try {
      const response = await app.handle(new Request('http://localhost/'))
      // Of a copy this waits for the original too, which nobody reads.
      expect(await response.body?.cancel()).toBeUndefined()
    } finally {
      await live.stop(true)
    }
  })

  // Elysia builds the response anew where it skips the wrap, and everywhere
  // once another plugin has set a header.
  test.each(nextToOthers(layouts))(
    'a proxied image, %s, next to %j',
    async (_layout, others, build) => {
      const app = build({
        before: outer =>
          outer.onRequest(({ set }) => {
            Object.assign(set.headers, others)
          }),
        plugin: createPlugin().plugin,
        routes: routes =>
          routes
            .onBeforeHandle(async ({ path: route }) =>
              route === '/before-handle' ? await proxied() : undefined
            )
            .get('/before-handle', () => '')
            // Elysia does not see that this one gives a promise.
            .get('/branch', ({ query }) => (query.none ? 'none' : proxied()))
            .get('/handler', proxied)
            .get('/status', async () => status(200, await proxied()))
            .mount('/mounted', proxied)
      }).listen(0)
      try {
        const answers = await Promise.all(
          ['/handler', '/before-handle', '/branch', '/status', '/mounted'].map(
            async route => {
              const response = await fetch(new URL(route, app.server?.url), {
                headers: { 'x-request-id': 'r1' }
              })
              return {
                body: await response.bytes(),
                id: response.headers.get('x-request-id'),
                type: response.headers.get('content-type')
              }
            }
          )
        )
        expect(answers).toEqual(
          answers.map(() => ({ body: IMAGE, id: 'r1', type: 'image/png' }))
        )
      } finally {
        await app.stop(true)
      }
    }
  )

  describe('one Response that the app sends for every request', () => {
    const ids = ['a', 'b', 'c']
    const askAll = (send: (request: Request) => unknown, url: string | URL) =>
      Promise.all(
        ids.map(async id => {
          const headers = { 'x-request-id': id }
          const response = await send(new Request(url, { headers }))
          return (response as Response).headers.get('x-request-id')
        })
      )

    test('for requests that end at the same time', async () => {
      const answers = new Response(null, { status: 403 })
      const everyone = Promise.withResolvers<null>()
      let waiting = 0
      const app = new Elysia()
        .use(createPlugin().plugin())
        .get('/', async () => {
          waiting += 1
          if (waiting === ids.length) {
            everyone.resolve(null)
          }
          await everyone.promise
          return answers
        })
        .listen(0)
      try {
        expect(await askAll(fetch, app.server?.url ?? '')).toEqual(ids)
      } finally {
        await app.stop(true)
      }
    })

    /** An answer without a body, as an app can keep it. */
    const KEPT: Record<string, (init: ResponseInit) => Response> = {
      'a Response': init => new Response(null, init),
      'a Response with a field': init =>
        Object.assign(new Response(null, init), { kind: 'login' }),
      'one of a class with a field': init => new Login(null, init)
    }

    test.each(
      wrapped.flatMap(([layout, build]) =>
        Object.entries(SENDERS).flatMap(([place, routes]) =>
          Object.entries(KEPT).flatMap(([kind, make]) =>
            [302, 200].map(sent => ({
              build,
              kind,
              layout,
              make,
              place,
              routes,
              sent
            }))
          )
        )
      )
    )(
      '$kind from $place with status $sent, for a HEAD and next to another header too, $layout',
      async ({ build, make, place, routes, sent }) => {
        // A text can be used up, and `Response.redirect()` has one in Bun 1.3.
        const redirect = make({ headers: { location: '/login' }, status: sent })
        const { pick } = seededRandom(1)
        const app = build({
          before: outer =>
            outer.onRequest(({ request, set }) => {
              if (isCrossOrigin(request)) {
                set.headers['access-control-allow-origin'] = '*'
              }
            }),
          plugin: createPlugin().plugin,
          routes: routed => routes(routed, redirect)
        }).listen(0) as AnyElysia
        try {
          const answers = await Array.fromAsync(
            Array.from({ length: 20 }, (_, index) => `r${index}`),
            async id => {
              const { headers, status: code } = await fetch(
                app.server?.url ?? '',
                {
                  headers: {
                    ...pick([undefined, { origin: 'http://localhost' }]),
                    'x-request-id': id
                  },
                  method: pick(METHODS),
                  redirect: 'manual'
                }
              )
              return {
                code,
                id: headers.get('x-request-id'),
                location: headers.get('location')
              }
            }
          )
          // Elysia 1.x turns the 200 of an error hook into the status it has set.
          const isTurned = place === 'onError' && sent === 200 && !isElysia2
          const code = isTurned ? 500 : sent
          expect(answers).toEqual(
            answers.map((_, index) => ({
              code,
              id: `r${index}`,
              location: '/login'
            }))
          )
        } finally {
          await app.stop(true)
        }
      }
    )

    test('from a handler, then from a hook next to another header', async () => {
      const kept = new Response(null, {
        headers: { 'content-type': 'text/html' }
      })
      const app = new Elysia()
        .onRequest(({ request, set }) => {
          if (isCrossOrigin(request)) {
            set.headers['access-control-allow-origin'] = '*'
          }
        })
        .use(createPlugin().plugin())
        .mapResponse(({ request }) =>
          isCrossOrigin(request) ? kept : undefined
        )
        .get('/', ({ request }) => (isCrossOrigin(request) ? 'text' : kept))
      const answers = await Array.fromAsync(ids, async (id, index) => {
        const { headers } = await app.handle(
          new Request('http://localhost/', {
            headers: {
              'x-request-id': id,
              ...(index > 0 && { origin: 'http://localhost' })
            }
          })
        )
        return headers.get('x-request-id')
      })
      expect(answers).toEqual(ids)
    })

    test.each(
      wrapped.flatMap(([layout, build]) =>
        Object.entries(REPLACERS).flatMap(([hook, answerWith]) =>
          ['text', 5, undefined, { a: 1 }].map(
            value => [hook, value, layout, build, answerWith] as const
          )
        )
      )
    )(
      'from %s in the place of %p, looking like what Elysia makes, %s',
      async (_hook, value, _layout, build, answerWith) => {
        const kept = new Response()
        const app = build({
          before: outer =>
            outer.onRequest(({ request, set }) => {
              if (isCrossOrigin(request)) {
                set.headers['access-control-allow-origin'] = '*'
              }
            }),
          plugin: createPlugin().plugin,
          routes: routed => answerWith(routed, kept).get('/', () => value)
        })
        const sent = Array.from({ length: 6 }, (_, index) => `r${index}`)
        const answers = await Array.fromAsync(sent, async (id, index) => {
          const { headers } = await app.handle(
            new Request('http://localhost/', {
              headers: {
                'x-request-id': id,
                ...(index % 3 > 0 && { origin: 'http://localhost' })
              }
            })
          )
          return headers.get('x-request-id')
        })
        expect(answers).toEqual(sent)
      }
    )

    test.each([
      ['hangs', neverSettles],
      ['fails', () => Promise.reject(new Error('gone'))]
    ])(
      'from a plugin that answers for a handler whose promise %s',
      async (_name, pending) => {
        const kept = new Response(null, { status: 503 })
        const answering =
          (answerOf: (request: Request, server: unknown) => unknown) =>
          async (request: Request, server: unknown): Promise<unknown> => {
            try {
              return await Promise.race([
                answerOf(request, server),
                laterTurns().then(() => kept)
              ])
            } catch {
              return kept
            }
          }
        const plugin = createPlugin().plugin()
        // It has to answer inside the wrap of the plugin, and Elysia 2 nests
        // wraps the other way round.
        const app = isElysia2
          ? new Elysia().use(plugin).wrap(answering)
          : new Elysia().wrap(answering).use(plugin)
        // Elysia does not wait for a promise it finds behind a condition.
        app.get('/', ({ query }) => (query.none ? 'none' : pending()))
        expect(await askAll(app.handle, 'http://localhost/')).toEqual(ids)
        expect([...kept.headers]).toEqual([])
      }
    )

    test.each([
      ['the id of its request', {}, ids],
      ['an id of its own', { 'x-request-id': 'own' }, ['own', 'own', 'own']]
    ])('without a server, %s', async (_name, headers, expected) => {
      const answers = new Response(null, { headers, status: 403 })
      const app = new Elysia()
        .use(createPlugin().plugin())
        .get('/', () => answers)
      expect(await askAll(app.handle, 'http://localhost/')).toEqual(expected)
    })
  })
})
