import { describe, expect, test } from 'bun:test'
import { Elysia, t } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord, MemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { spyConsole } from '../_helpers/console'
import {
  isElysia2,
  staticRoute,
  websocketCapability,
  wsContext
} from '../_helpers/elysia'
import { waitFor } from '../_helpers/wait-for'

type Config = NonNullable<Options['config']>

interface RecordRequest {
  method: string
  route?: string
  url: string
}

const config = (memory: MemoryTransport, extra: Partial<Config> = {}) => ({
  config: {
    disableFileLogging: true,
    disableInternalLogger: true,
    showStartupMessage: false,
    transports: [memory],
    ...extra
  }
})

interface Handles {
  handle: (request: Request) => Promise<Response>
}

const send = async (
  app: Handles,
  path: string,
  init?: RequestInit
): Promise<number> => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, init)
  )
  await response.text()
  return response.status
}

const requestOf = (record: MemoryRecord | undefined): RecordRequest =>
  record?.meta.request as RecordRequest

/** The request's final line: the one with a status. */
const finalLine = (
  memory: MemoryTransport,
  path: string
): MemoryRecord | undefined =>
  memory.find(record => record.path === path && record.status !== undefined)

const lineWith = (
  memory: MemoryTransport,
  message: string
): MemoryRecord | undefined => memory.find(record => record.message === message)

const sibling = (memory: MemoryTransport) =>
  new Elysia()
    .use(new Elysia().use(logixlysia(config(memory))).get('/u', () => 'u'))
    .use(
      new Elysia().use(logixlysia(config(memory))).get('/users/:id', () => 'ok')
    )

describe('request.route', () => {
  test('an access line carries the matched route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/users/:id', () => 'ok')

    await send(app, '/users/42')

    expect(requestOf(finalLine(memory, '/users/42'))).toEqual({
      method: 'GET',
      route: '/users/:id',
      url: 'http://localhost/users/42'
    })
  })

  test('a static route is reported as written where Elysia reports it', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/health', () => 'ok')

    await send(app, '/health')

    expect(requestOf(finalLine(memory, '/health'))).toEqual({
      method: 'GET',
      ...staticRoute('/health'),
      url: 'http://localhost/health'
    })
  })

  test('a line the handler writes carries the route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/users/:id', ({ log }) => {
        log.info('loaded')
        return 'ok'
      })

    await send(app, '/users/42')

    expect(requestOf(lineWith(memory, 'loaded')).route).toBe('/users/:id')
  })

  test('a wildcard route is reported as written', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/files/*', () => 'ok')

    await send(app, '/files/a/b')

    expect(requestOf(finalLine(memory, '/files/a/b')).route).toBe('/files/*')
  })

  test('a route in a group carries the group prefix', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .group('/v1', group => group.get('/items/:id', () => 'ok'))

    await send(app, '/v1/items/7')

    expect(requestOf(finalLine(memory, '/v1/items/7')).route).toBe(
      '/v1/items/:id'
    )
  })

  test('an error line carries the route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/boom/:id', () => {
        throw new Error('boom')
      })

    await send(app, '/boom/1')
    await waitFor(() => memory.records.some(record => record.level === 'ERROR'))

    const line = memory.find(record => record.level === 'ERROR')
    expect(requestOf(line).route).toBe('/boom/:id')
  })

  test.each([
    { path: '/body', route: staticRoute('/body').route, template: '/body' },
    { path: '/forms/7', route: '/forms/:id', template: '/forms/:id' }
  ])(
    'a body that fails to parse on $template carries the route',
    async ({ path, route, template }) => {
      const memory = createMemoryTransport()
      const app = new Elysia()
        .use(logixlysia(config(memory)))
        .guard({ body: t.Object({ n: t.Number() }) }, guarded =>
          guarded.post(template, ({ body }) => body)
        )

      const status = await send(app, path, {
        body: '{bad',
        headers: { 'content-type': 'application/json' },
        method: 'POST'
      })
      await waitFor(() => finalLine(memory, path) !== undefined)

      expect(status).toBe(400)
      const line = finalLine(memory, path)
      expect(line?.status).toBe(400)
      expect(requestOf(line).route).toBe(route)
    }
  )

  test('a 404 has no route and does not put the raw path there', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/users/:id', () => 'ok')

    await send(app, '/nope/secret-42?q=1')
    await waitFor(() => finalLine(memory, '/nope/secret-42') !== undefined)

    const request = requestOf(finalLine(memory, '/nope/secret-42'))
    expect(Object.keys(request)).toEqual(['method', 'url'])
  })

  test('a route without a path is not reported as an empty one', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('', ({ query }) => query.name ?? 'ok')

    await send(app, '/')

    expect(requestOf(finalLine(memory, '/')).route).not.toBe('')
  })

  test('a request an onRequest hook answers has no route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .onRequest(() => new Response('early', { status: 429 }))
      .get('/users/:id', () => 'ok')

    expect(await send(app, '/users/42')).toBe(429)
    await waitFor(() => finalLine(memory, '/users/42') !== undefined)

    const request = requestOf(finalLine(memory, '/users/42'))
    expect(Object.keys(request)).toEqual(['method', 'url'])
  })

  test('a job has no route', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))
    new Elysia().use(plugin).get('/users/:id', () => 'ok')

    await plugin.runJob('nightly', () => {})

    const line = memory.find(record => record.method === 'JOB')
    expect(Object.keys(requestOf(line))).toEqual(['method', 'url'])
  })

  test('a fork from a routed handler has no route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup/:id', ({ log }) => {
        void log.fork('send-email', child => {
          child.info('sent')
        })
        return 'ok'
      })

    await send(app, '/signup/1')
    await waitFor(() => lineWith(memory, 'sent') !== undefined)

    expect(requestOf(finalLine(memory, '/signup/1')).route).toBe('/signup/:id')
    expect(Object.keys(requestOf(lineWith(memory, 'sent')))).toEqual([
      'method',
      'url'
    ])
  })

  test('the route holds no parameter value, wildcard remainder or query', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { logQueryParams: true })))
      .get('/orders/:orderId/items/:itemId', () => 'ok')
      .get('/files/*', () => 'ok')

    await send(app, '/orders/ord-7781/items/itm-5521?token=q-9917')
    await send(app, '/files/private/report-6613.pdf?sig=s-4410')

    const order = requestOf(
      finalLine(memory, '/orders/ord-7781/items/itm-5521')
    )
    expect(order.url).toContain('token=q-9917')
    expect(order.route).toBe('/orders/:orderId/items/:itemId')
    const file = requestOf(finalLine(memory, '/files/private/report-6613.pdf'))
    expect(file.route).toBe('/files/*')
    for (const value of [
      'ord-7781',
      'itm-5521',
      'q-9917',
      'private',
      'report-6613',
      's-4410',
      '?'
    ]) {
      expect(order.route).not.toContain(value)
      expect(file.route).not.toContain(value)
    }
  })

  test('the route survives autoRedact', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { autoRedact: true })))
      .get('/users/:email', () => 'ok')

    await send(app, '/users/ada@x.io')

    const request = requestOf(memory.find(record => record.status === 200))
    expect(request.url).toBe('http://localhost/users/[REDACTED]')
    expect(request.route).toBe('/users/:email')
  })

  test('autoRedact masks a key written into a route', async () => {
    const memory = createMemoryTransport()
    const key = `ghp_${'a'.repeat(36)}`
    const app = new Elysia()
      .use(logixlysia(config(memory, { autoRedact: true })))
      .get(`/hooks/${key}/:event`, () => 'ok')

    await send(app, `/hooks/${key}/push`)

    const line = memory.find(record => record.status === 200)
    expect(requestOf(line).route).toBeDefined()
    expect(JSON.stringify(line?.meta)).not.toContain(key)
  })

  test('redactPatterns run on the route as they do on the URL', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia(
          config(memory, { autoRedact: true, redactPatterns: [/v\d+/gu] })
        )
      )
      .get('/v1/users/:id', () => 'ok')

    await send(app, '/v1/users/42')

    const request = requestOf(memory.find(record => record.status === 200))
    expect(request.url).toBe('http://localhost/[REDACTED]/users/42')
    expect(request.route).toBe('/[REDACTED]/users/:id')
  })

  test('a buffered line replayed by tail sampling keeps its route', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia(
          config(memory, {
            sampling: { head: { INFO: 0 }, tail: { status: 500 } }
          })
        )
      )
      .get('/fail/:id', ({ log }) => {
        log.info('step')
        throw new Error('x')
      })

    await send(app, '/fail/9')
    await waitFor(() => lineWith(memory, 'step') !== undefined)

    expect(requestOf(lineWith(memory, 'step')).route).toBe('/fail/:id')
  })

  test.each([
    {
      build: (memory: MemoryTransport) =>
        new Elysia({ aot: false })
          .use(logixlysia(config(memory)))
          .get('/users/:id', () => 'ok'),
      layout: 'aot: false',
      path: '/users/42',
      route: '/users/:id'
    },
    {
      build: (memory: MemoryTransport) =>
        new Elysia().group('/g', group =>
          group.use(logixlysia(config(memory))).get('/users/:id', () => 'ok')
        ),
      layout: 'the plugin inside group()',
      path: '/g/users/42',
      route: '/g/users/:id'
    },
    {
      build: (memory: MemoryTransport) =>
        new Elysia().guard({}, guarded =>
          guarded.use(logixlysia(config(memory))).get('/users/:id', () => 'ok')
        ),
      layout: 'the plugin inside guard()',
      path: '/users/42',
      route: '/users/:id'
    },
    {
      build: sibling,
      layout: 'the plugin of a second sibling module',
      path: '/users/42',
      route: '/users/:id'
    }
  ])(
    '$layout: the access line carries $route',
    async ({ build, path, route }) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, path)
      await waitFor(() => finalLine(memory, path) !== undefined)

      expect(requestOf(finalLine(memory, path)).route).toBe(route)
    }
  )

  test('a mounted handler reports the mount pattern, not the path', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .mount('/legacy', () => new Response('legacy'))

    await send(app, '/legacy/users/42')
    await waitFor(() => finalLine(memory, '/legacy/users/42') !== undefined)

    const { route } = requestOf(finalLine(memory, '/legacy/users/42'))
    expect(route).toBe('/legacy/*')
  })

  test('a WebSocket upgrade and its log carry the route Elysia reports, socket lines never do', async () => {
    let reported: string | undefined
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))
    const app = new Elysia()
      .use(websocketCapability())
      .use(plugin)
      .ws('/rooms/:room', {
        ...plugin.wrapWs('/rooms/:room', {}),
        beforeHandle(context) {
          reported = context.route
        },
        message(ws) {
          wsContext(ws).log.info('joined')
        }
      })
      .listen(0)

    try {
      const socket = new WebSocket(
        `ws://localhost:${app.server?.port}/rooms/lobby-31`
      )
      await awaitOpen(socket)
      socket.send('hello')
      await waitFor(() => lineWith(memory, 'joined') !== undefined)
      socket.close()
      await waitFor(() => finalLine(memory, '/rooms/lobby-31') !== undefined)

      // Elysia 2 reports none before 2.0.0-rc.13.
      const route = isElysia2 ? reported : '/rooms/:room'
      const upgrade = requestOf(finalLine(memory, '/rooms/lobby-31'))
      expect(upgrade.url).toContain('/rooms/lobby-31')
      expect(upgrade.route).toBe(route)
      expect(Object.hasOwn(upgrade, 'route')).toBe(route !== undefined)
      expect(requestOf(lineWith(memory, 'joined')).route).toBe(route)
      const socketLine = memory.find(record => record.method === 'WS')
      expect(Object.keys(requestOf(socketLine))).toEqual(['method', 'url'])
    } finally {
      await app.stop(true)
    }
  })

  test('a text console line does not show the route', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: { disableFileLogging: true, showStartupMessage: false }
          })
        )
        .get('/users/:id', () => 'ok')

      await send(app, '/users/42')
      const printed = () =>
        Object.values(spies)
          .flatMap(spy => spy.mock.calls.flat())
          .map(String)
          .join('\n')
      await waitFor(() => printed().includes('/users/42'))

      expect(printed()).toContain('/users/42')
      expect(printed()).not.toContain(':id')
    } finally {
      restore()
    }
  })
})
