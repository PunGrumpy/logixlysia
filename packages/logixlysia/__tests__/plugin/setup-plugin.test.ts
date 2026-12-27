import { describe, expect, mock, test } from 'bun:test'
import { Elysia, sse, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { HttpError, logixlysia, useLogger as currentLogger } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { isElysia2, websocketCapability, wsContext } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const createCaptureTransport = () => {
  const transport = mock<(lvl: unknown, msg: unknown, meta?: unknown) => void>(
    () => {}
  )
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      showStartupMessage: false,
      transports: [{ log: transport }]
    }
  }
  const urls = (): unknown[] =>
    transport.mock.calls.map(
      call => (call[2] as { request?: { url: string } }).request?.url
    )
  const messages = (): unknown[] => transport.mock.calls.map(call => call[1])
  return { messages, options, transport, urls }
}

describe('logixlysia plugin - installed through a setup plugin', () => {
  test('a route on the app that uses the setup plugin gets log', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' }).use(logixlysia(capture.options))
    const app = new Elysia().use(setup).get('/', ({ log }) => {
      log.info('from the handler')
      return 'ok'
    })

    const response = await app.handle(new Request('http://localhost/'))
    await sleep(30)

    expect(response.status).toBe(200)
    expect(capture.messages()).toContain('from the handler')
  })

  test('a route two levels above the setup plugin gets log', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' }).use(logixlysia(capture.options))
    const feature = new Elysia({ name: 'feature' }).use(setup)
    const app = new Elysia().use(feature).get('/', ({ log }) => {
      log.info('from the handler')
      return 'ok'
    })

    const response = await app.handle(new Request('http://localhost/'))
    await sleep(30)

    expect(response.status).toBe(200)
    expect(capture.messages()).toContain('from the handler')
  })

  test('group and guard routes above the setup plugin get log', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' }).use(logixlysia(capture.options))
    const app = new Elysia()
      .use(setup)
      .group('/g', group =>
        group.get('/', ({ log }) => {
          log.info('from the group')
          return 'ok'
        })
      )
      .guard({}, guard =>
        guard.get('/guarded', ({ log }) => {
          log.info('from the guard')
          return 'ok'
        })
      )

    const grouped = await app.handle(new Request('http://localhost/g/'))
    const guarded = await app.handle(new Request('http://localhost/guarded'))
    await sleep(30)

    expect([grouped.status, guarded.status]).toEqual([200, 200])
    expect(capture.messages()).toContain('from the group')
    expect(capture.messages()).toContain('from the guard')
  })

  test('an onError handler above the setup plugin gets log', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' }).use(logixlysia(capture.options))
    const app = new Elysia()
      .use(setup)
      .onError(({ log }) => {
        log?.warn('from onError')
        return 'handled'
      })
      .get('/', () => {
        throw new Error('boom')
      })

    await app.handle(new Request('http://localhost/'))
    await sleep(30)

    expect(capture.messages()).toContain('from onError')
  })

  test('a WebSocket route above the setup plugin gets log', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' }).use(logixlysia(capture.options))
    const app = new Elysia()
      .use(websocketCapability())
      .use(setup)
      .ws('/ws', {
        open(ws) {
          wsContext(ws).log.info('from the socket')
        }
      })
      .listen(0)

    try {
      const socket = new WebSocket(`ws://localhost:${app.server?.port}/ws`)
      await awaitOpen(socket)
      await waitFor(() => capture.messages().includes('from the socket'))
      socket.close()

      expect(capture.messages()).toContain('from the socket')
    } finally {
      await app.stop(true)
    }
  })

  test('a request through the app and the setup plugin is logged once', async () => {
    const capture = createCaptureTransport()
    const setup = new Elysia({ name: 'setup' })
      .use(logixlysia(capture.options))
      .get('/inner', () => 'inner')
    const app = new Elysia().use(setup).get('/outer', () => 'outer')

    await app.handle(new Request('http://localhost/inner'))
    await app.handle(new Request('http://localhost/outer'))
    await sleep(30)

    expect(capture.urls()).toEqual([
      'http://localhost/inner',
      'http://localhost/outer'
    ])
  })
})

const fail = (): never => {
  throw new Error('boom')
}

const generate = async function* generate(first: unknown) {
  yield first
  await laterTurns()
  currentLogger().mergeContext({ tokens: 12 })
  currentLogger().info('from the body')
  yield 'b'
}

const generateAndFail = async function* generateAndFail(first: unknown) {
  yield first
  await laterTurns()
  fail()
}

// On Elysia 1.x only a hook that also changes what the app answers would see
// these.
const SEEN_BY_HOOKS: Record<string, (app: AnyElysia) => AnyElysia> = {
  'a file that is missing': app =>
    app.get('/', () => Bun.file('/no/such/file')),
  'a generator in a status()': app =>
    app.get('/', () => status(201, generate('a'))),
  'a generator that fails': app => app.get('/', () => generateAndFail('a')),
  'an event stream that fails': app =>
    app.get('/', () => generateAndFail(sse('a')))
}

const ROUTES: Record<string, (app: AnyElysia) => AnyElysia> = {
  'a generator that logs': app => app.get('/', () => generate('a')),
  'a generator that starts with nothing': app =>
    app.get('/', () => generate(null)),
  'a hook that throws': app => app.onBeforeHandle(fail).get('/', () => 'late'),
  'a thrown status()': app =>
    app.get('/', () => {
      throw status(418, 'tea')
    }),
  'an HttpError': app =>
    app.get('/', () => {
      throw new HttpError(402, 'Card declined', { code: 'CARD', why: 'limit' })
    }),
  'an error': app =>
    app.get('/', ({ log }) => {
      log.mergeContext({ user: 'u1' })
      fail()
    }),
  'an error that the app answers': app =>
    app.onError(() => new Response('sorry', { status: 503 })).get('/', fail),
  'an event stream that logs': app => app.get('/', () => generate(sse('a'))),
  ...(isElysia2 ? SEEN_BY_HOOKS : {})
}

const envelope = (app: AnyElysia): AnyElysia =>
  app.mapResponse(({ response, responseValue }) =>
    Response.json({ data: responseValue ?? response ?? 'nothing' })
  )

const HOOKS: Record<string, (app: AnyElysia) => AnyElysia> = {
  'a mapResponse hook': envelope,
  'a mapResponse hook and an onError hook': app =>
    envelope(app).onError(() => 'handled'),
  'no hook': app => app,
  'two mapResponse hooks': app =>
    envelope(app).mapResponse(() => new Response('second'))
}

const ANSWERS = {
  '/error': fail,
  '/generator': () => generate('a'),
  '/no-json': () => ({ id: 1n }),
  '/status': () => status(201, 'made'),
  '/thrown-status': () => {
    throw status(418, 'tea')
  },
  '/value': () => 'fine'
}

const withAnswers = (app: AnyElysia): AnyElysia => {
  for (const [path, handler] of Object.entries(ANSWERS)) {
    app.get(path, handler)
  }
  return app
}

const PLACES: Record<string, (app: AnyElysia) => AnyElysia> = {
  'a module': app => app.use(withAnswers(new Elysia())),
  'group()': app => app.group('', withAnswers),
  'guard()': app => app.guard({}, withAnswers),
  'the app': withAnswers
}

const answerOf = async (app: AnyElysia, path: string) => {
  try {
    const response = await app.handle(new Request(`http://localhost${path}`))
    const type = response.headers.get('content-type')
    return [path, response.status, type, await response.text()]
  } catch (error) {
    return [path, String(error)]
  }
}

const answersOf = async (
  install: (app: AnyElysia) => AnyElysia,
  hooks: (app: AnyElysia) => AnyElysia
) => {
  const apps = Object.entries(PLACES).map(
    ([place, routes]) => [place, routes(hooks(install(new Elysia())))] as const
  )
  const paths = [...Object.keys(ANSWERS), '/nowhere']
  return Object.fromEntries(
    await Promise.all(
      apps.map(async ([place, app]) => [
        place,
        await Promise.all(paths.map(path => answerOf(app, path)))
      ])
    )
  )
}

describe.each([
  [
    'a setup plugin',
    (app, plugin) => app.use(new Elysia({ name: 'setup' }).use(plugin))
  ],
  [
    'a setup plugin of a setup plugin',
    (app, plugin) => app.use(new Elysia().use(new Elysia().use(plugin)))
  ]
] satisfies [string, (app: AnyElysia, plugin: AnyElysia) => AnyElysia][])(
  'logixlysia plugin - an app with %s',
  (_name, mount) => {
    const linesOf = async (
      install: typeof mount,
      routes: (app: AnyElysia) => AnyElysia
    ) => {
      const memory = createMemoryTransport()
      const plugin = logixlysia({
        config: {
          requestId: true,
          transports: [memory],
          useAsyncLocalStorage: true,
          useTransportsOnly: true
        }
      })
      const response = await routes(install(new Elysia(), plugin)).handle(
        new Request('http://localhost/')
      )
      await response.text().catch(() => '')
      await laterTurns()
      const id = response.headers.get('x-request-id')
      return memory.records.map(
        ({ context, error, level, message, requestId, route, ...record }) => ({
          context: { ...context, requestId: requestId === id },
          error: error && {
            ...error,
            stack: error.stack?.split('\n').slice(0, 2)
          },
          level,
          message,
          route,
          status: record.status
        })
      )
    }

    test.each(Object.entries(ROUTES))(
      'has the lines of one that uses the plugin itself: %s',
      async (_ending, routes) => {
        const lines = await linesOf(mount, routes)

        expect(lines).toStrictEqual(
          await linesOf((app, plugin) => app.use(plugin), routes)
        )
        expect(lines).not.toEqual([])
      }
    )

    test.each(Object.entries(HOOKS))(
      'answers as it does without the plugin: %s',
      async (_hooks, hooks) => {
        const memory = createMemoryTransport()
        const plugin = logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        })

        expect(await answersOf(app => mount(app, plugin), hooks)).toStrictEqual(
          await answersOf(app => app, hooks)
        )
        expect(memory.records).not.toEqual([])
      }
    )
  }
)
