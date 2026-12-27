import { describe, expect, mock, test } from 'bun:test'
import { Elysia, status as answerWith } from 'elysia'
import type { AnyElysia } from 'elysia'
import { HttpError, logixlysia, useLogger } from '../../src'
import type { Options } from '../../src/interfaces'
import { isElysia2 } from '../_helpers/elysia'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

interface CapturedMeta {
  context?: Record<string, unknown>
  durationMs: number
  error?: { message?: string }
  request?: { url: string }
  status?: number
}

const createCaptureTransport = (config: Options['config'] = {}) => {
  const transport = mock<(lvl: unknown, msg: unknown, meta?: unknown) => void>(
    () => {}
  )
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [{ log: transport }],
      ...config
    }
  }
  return { options, transport }
}

type Transport = ReturnType<typeof createCaptureTransport>['transport']

const metas = (transport: Transport): CapturedMeta[] =>
  transport.mock.calls.map(call => call[2] as CapturedMeta)

const hasLines = (transport: Transport, count: number): boolean =>
  transport.mock.calls.length >= count

const linesPerRequest = (transport: Transport): Map<string, number> => {
  const groups = new Map<string, number>()
  for (const meta of metas(transport)) {
    const url = meta.request?.url ?? ''
    groups.set(url, (groups.get(url) ?? 0) + 1)
  }
  return groups
}

/** Holds once some request has lines and every request seen has `count`. */
const everyRequestHasLines = (transport: Transport, count: number): boolean => {
  const groups = linesPerRequest(transport)
  return groups.size > 0 && [...groups.values()].every(lines => lines === count)
}

describe('logixlysia plugin - several instances', () => {
  test('each sibling module logs its own routes through its own instance', async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport()
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/x', ({ log }) => {
        log.mergeContext({ tenant: 'b' })
        return 'b'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    await app.handle(new Request('http://localhost/a/x'))
    await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(a.transport, 1) && hasLines(b.transport, 1))

    expect(metas(a.transport).map(meta => meta.request?.url)).toStrictEqual([
      'http://localhost/a/x'
    ])
    const [line] = metas(b.transport)
    expect(metas(b.transport)).toHaveLength(1)
    expect(line?.request?.url).toBe('http://localhost/b/x')
    expect(line?.context).toEqual({ tenant: 'b' })
  })

  test("a second instance's line is timed from the start of the request", async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport()
    const moduleA = new Elysia().use(logixlysia(a.options)).get('/a', () => 'a')
    const moduleB = new Elysia()
      .use(logixlysia(b.options))
      .onBeforeHandle(async () => {
        await sleep(25)
      })
      .get('/b', () => 'b')
    const app = new Elysia().use(moduleA).use(moduleB)

    await app.handle(new Request('http://localhost/b'))
    await waitFor(() => hasLines(b.transport, 1))

    expect(metas(b.transport)[0]?.durationMs).toBeGreaterThanOrEqual(20)
  })

  test('an app that forwards a request to another app with its own plugin keeps its line', async () => {
    const outer = createCaptureTransport()
    const inner = createCaptureTransport()
    const innerApp = new Elysia()
      .use(logixlysia(inner.options))
      .get('/legacy', ({ set }) => {
        set.status = 202
        return 'inner'
      })
    const outerApp = new Elysia()
      .use(logixlysia(outer.options))
      .get('/legacy', ({ request }) => innerApp.handle(request))

    const response = await outerApp.handle(
      new Request('http://localhost/legacy')
    )
    await waitFor(
      () => hasLines(inner.transport, 1) && hasLines(outer.transport, 1)
    )

    expect(response.status).toBe(202)
    expect(metas(inner.transport).map(meta => meta.status)).toEqual([202])
    expect(metas(outer.transport).map(meta => meta.status)).toEqual([202])
  })

  test('an app that forwards a request to another app with its own plugin leaves it its own request id', async () => {
    const outer = createCaptureTransport({
      requestId: { generator: () => 'id-outer' }
    })
    const inner = createCaptureTransport({
      requestId: { generator: () => 'id-inner' }
    })
    const innerApp = new Elysia()
      .use(logixlysia(inner.options))
      .get('/legacy', () => 'inner')
    const outerApp = new Elysia()
      .use(logixlysia(outer.options))
      .get('/legacy', ({ request }) => innerApp.handle(request))

    const response = await outerApp.handle(
      new Request('http://localhost/legacy')
    )
    await waitFor(() => hasLines(inner.transport, 1))

    expect(response.headers.get('x-request-id')).toBe('id-inner')
    expect(
      metas(inner.transport).map(meta => meta.context?.requestId)
    ).toStrictEqual(['id-inner'])
  })
})

describe('logixlysia plugin - several instances, tail sampling', () => {
  test('the first instance replays what it buffered for a request a later instance logged', async () => {
    const a = createCaptureTransport({
      sampling: { head: { INFO: 0 }, tail: { status: 200 } },
      useAsyncLocalStorage: true
    })
    const b = createCaptureTransport()
    const moduleA = new Elysia().use(logixlysia(a.options)).get('/a', () => 'a')
    const moduleB = new Elysia().use(logixlysia(b.options)).get('/b', () => {
      useLogger().info('from a later instance route')
      return 'b'
    })
    const app = new Elysia().use(moduleA).use(moduleB)

    await app.handle(new Request('http://localhost/b'))
    await waitFor(() =>
      a.transport.mock.calls.some(
        call => call[1] === 'from a later instance route'
      )
    )

    expect(a.transport.mock.calls.map(call => call[1])).toContain(
      'from a later instance route'
    )
  })
})

describe('logixlysia plugin - several instances, request scope', () => {
  test("a later instance's lines carry the request id the response carries, and its enrichers' fields", async () => {
    const a = createCaptureTransport({
      enrichers: [() => ({ enriched: 'yes' })],
      requestId: true
    })
    const b = createCaptureTransport({
      enrichers: [() => ({ enriched: 'yes' })],
      requestId: true
    })
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/x', ({ log }) => {
        log.info('one')
        log.info('two')
        return 'b'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    const response = await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(b.transport, 3))

    const requestId = response.headers.get('x-request-id')
    expect(requestId).toBeString()
    expect(metas(b.transport)).toHaveLength(3)
    for (const meta of metas(b.transport)) {
      expect(meta.context).toEqual({ enriched: 'yes', requestId })
    }
    expect(
      metas(a.transport).filter(
        meta => meta.request?.url === 'http://localhost/b/x'
      )
    ).toHaveLength(0)
  })

  test('a later instance with a request id sets the header when the first instance has none', async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport({ requestId: true })
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/x', () => 'b')
    const app = new Elysia().use(moduleA).use(moduleB)

    const response = await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(b.transport, 1))

    const requestId = response.headers.get('x-request-id')
    expect(requestId).toBeString()
    expect(metas(b.transport)).toHaveLength(1)
    expect(metas(b.transport)[0]?.context?.requestId).toBe(requestId)
  })

  test('a later instance samples a request as a whole', async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport({ sampling: { head: { INFO: 50 } } })
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/:id', ({ log }) => {
        log.info('one')
        log.info('two')
        return 'b'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    const requestCount = 200
    await Promise.all(
      Array.from({ length: requestCount }, (_, index) =>
        app.handle(new Request(`http://localhost/b/${index}`))
      )
    )
    await waitFor(() => everyRequestHasLines(b.transport, 3))

    const groups = linesPerRequest(b.transport)
    expect([...new Set(groups.values())]).toEqual([3])
    expect(groups.size).toBeGreaterThan(0)
    expect(groups.size).toBeLessThan(requestCount)
  })

  test("a later instance's tail rule rescues the handler's lines", async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport({
      sampling: { head: { INFO: 0 }, tail: { status: 200 } }
    })
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/x', ({ log }) => {
        log.info('one')
        log.info('two')
        return 'b'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(b.transport, 3))

    expect(
      b.transport.mock.calls.map(call => String(call[1])).toSorted()
    ).toEqual(['', 'one', 'two'])
  })

  test('instances whose request id headers differ only by case send one id and log it', async () => {
    const a = createCaptureTransport({ requestId: true })
    const b = createCaptureTransport({ requestId: { header: 'x-request-id' } })
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(b.options))
      .get('/x', ({ log }) => {
        log.info('one')
        return 'b'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    const response = await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(b.transport, 2))

    const requestId = response.headers.get('x-request-id')
    expect(requestId).toBeString()
    expect(requestId).not.toContain(',')
    expect(
      metas(b.transport).map(meta => meta.context?.requestId)
    ).toStrictEqual([requestId, requestId])
  })

  test('instances that use two request id headers in turn log the id of their own', async () => {
    const headers = ['x-request-id', 'x-trace-id', 'x-request-id']
    const captures = headers.map(header =>
      createCaptureTransport({ requestId: { header } })
    )
    let app: AnyElysia = new Elysia()
    for (const [index, { options }] of captures.entries()) {
      app = app.group(`/${index}`, group =>
        group.use(logixlysia(options)).get('/x', () => 'ok')
      )
    }

    const sent = await Array.fromAsync(headers, async (header, index) => {
      const response = await app.handle(
        new Request(`http://localhost/${index}/x`)
      )
      return response.headers.get(header)
    })
    await waitFor(() =>
      captures.every(({ transport }) => hasLines(transport, 1))
    )

    expect(
      captures.map(({ transport }) =>
        metas(transport).map(meta => meta.context?.requestId)
      )
    ).toStrictEqual(sent.map(id => [id]))
  })

  test('a later instance logs a request its own resolve answers with a status', async () => {
    const a = createCaptureTransport()
    const b = createCaptureTransport()
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const withPlugin = new Elysia({ prefix: '/b' }).use(logixlysia(b.options))
    // Elysia 2 folds `resolve` into `derive`, which may answer with a status.
    const guarded = isElysia2
      ? withPlugin.derive(({ status }) => status(401, 'no'))
      : withPlugin.resolve(({ status }) => status(401, 'no'))
    const moduleB = guarded.get('/x', () => 'b')
    const app = new Elysia().use(moduleA).use(moduleB)

    const response = await app.handle(new Request('http://localhost/b/x'))
    await waitFor(() => hasLines(b.transport, 1))

    expect(response.status).toBe(401)
    expect(metas(b.transport).map(meta => meta.status)).toEqual([401])
  })

  test('a later instance keeps its line when its route forwards the request to another app with its own plugin', async () => {
    const a = createCaptureTransport()
    const outer = createCaptureTransport()
    const inner = createCaptureTransport()
    const innerApp = new Elysia()
      .use(logixlysia(inner.options))
      .get('/b/legacy', () => 'inner')
    const moduleA = new Elysia({ prefix: '/a' })
      .use(logixlysia(a.options))
      .get('/x', () => 'a')
    const moduleB = new Elysia({ prefix: '/b' })
      .use(logixlysia(outer.options))
      .get('/legacy', async ({ request, set }) => {
        await innerApp.handle(request)
        set.status = 503
        return 'outer'
      })
    const app = new Elysia().use(moduleA).use(moduleB)

    const response = await app.handle(new Request('http://localhost/b/legacy'))
    await waitFor(
      () => hasLines(inner.transport, 1) && hasLines(outer.transport, 1)
    )

    expect(response.status).toBe(503)
    expect(metas(inner.transport).map(meta => meta.status)).toEqual([200])
    expect(metas(outer.transport).map(meta => meta.status)).toEqual([503])
  })
})

const buildSiblingApp = (
  users: Options,
  orders: Options,
  aot: boolean,
  usersRoute: () => unknown = () => 'u'
) => {
  const usersModule = new Elysia({ prefix: '/users' })
    .use(logixlysia(users))
    .get('/:id', usersRoute)
  const ordersModule = new Elysia({ prefix: '/orders' })
    .use(logixlysia(orders))
    .get('/boom', () => {
      throw new Error('db down')
    })
    .get('/missing', () => {
      throw new HttpError(404, 'order not found')
    })
    .get('/later', async () => {
      await sleep(3)
      throw new Error('later')
    })
  return new Elysia({ aot }).use(usersModule).use(ordersModule)
}

const records = (
  transport: ReturnType<typeof createCaptureTransport>['transport']
) =>
  transport.mock.calls.map(([level, , meta]) => ({
    error: (meta as CapturedMeta).error?.message,
    level,
    status: (meta as CapturedMeta).status
  }))

describe('logixlysia plugin - several instances, errors', () => {
  test.each(
    [true, false].flatMap(aot => [
      {
        aot,
        level: 'ERROR',
        message: 'db down',
        path: '/orders/boom',
        status: 500
      },
      {
        aot,
        level: 'WARNING',
        message: 'order not found',
        path: '/orders/missing',
        status: 404
      },
      {
        aot,
        level: 'ERROR',
        message: 'later',
        path: '/orders/later',
        status: 500
      }
    ])
  )(
    "an error thrown in a later module's route is logged once ($path, aot $aot)",
    async ({ aot, level, message, path, status }) => {
      const shared = createCaptureTransport()
      const app = buildSiblingApp(shared.options, shared.options, aot)

      const response = await app.handle(new Request(`http://localhost${path}`))
      await waitFor(() => hasLines(shared.transport, 1))

      expect(response.status).toBe(status)
      expect(records(shared.transport)).toEqual([
        { error: message, level, status }
      ])
    }
  )

  test("the first module's transport gets nothing for a later module's error", async () => {
    const users = createCaptureTransport()
    const orders = createCaptureTransport()
    const app = buildSiblingApp(users.options, orders.options, true)

    await app.handle(new Request('http://localhost/orders/boom'))
    await waitFor(() => hasLines(orders.transport, 1))

    expect(users.transport).not.toHaveBeenCalled()
    expect(records(orders.transport)).toEqual([
      { error: 'db down', level: 'ERROR', status: 500 }
    ])
  })

  test("a later module that excludes its route leaves the first module's line unwritten and its record finalized", async () => {
    const users = createCaptureTransport({
      sampling: { head: { INFO: 0 }, tail: { status: 500 } },
      useAsyncLocalStorage: true
    })
    const orders = createCaptureTransport({
      logFilter: { exclude: ['/orders/**'] }
    })
    const app = new Elysia()
      .use(new Elysia({ prefix: '/users' }).use(logixlysia(users.options)))
      .use(
        new Elysia({ prefix: '/orders' })
          .use(logixlysia(orders.options))
          .get('/boom', () => {
            useLogger().info('before failing')
            throw new Error('db down')
          })
      )

    const response = await app.handle(
      new Request('http://localhost/orders/boom')
    )
    await waitFor(() => hasLines(users.transport, 1))

    expect(response.status).toBe(500)
    expect(orders.transport).not.toHaveBeenCalled()
    expect(users.transport.mock.calls.map(call => call[1])).toEqual([
      'before failing'
    ])
  })

  test("an error in the first module's route is still logged once", async () => {
    const shared = createCaptureTransport()
    const app = buildSiblingApp(shared.options, shared.options, true, () => {
      throw new Error('user lookup failed')
    })

    const response = await app.handle(new Request('http://localhost/users/1'))
    await waitFor(() => hasLines(shared.transport, 1))

    expect(response.status).toBe(500)
    expect(records(shared.transport)).toEqual([
      { error: 'user lookup failed', level: 'ERROR', status: 500 }
    ])
  })
})

const INNER_LAYOUTS = ['an app with aot: false', 'a later module'] as const

const FORWARD_CASES = INNER_LAYOUTS.flatMap(inner =>
  [true, false].map(aot => ({ aot, inner }))
)

const failInner = () => {
  throw new Error('inner failed')
}

/** An app that fails `/x` in a route its first instance did not wrap. */
const buildFailingInnerApp = (
  inner: Options,
  layout: (typeof INNER_LAYOUTS)[number]
) => {
  if (layout === 'an app with aot: false') {
    return new Elysia({ aot: false })
      .use(logixlysia(inner))
      .get('/x', failInner)
  }
  return new Elysia()
    .use(
      new Elysia({ prefix: '/a' }).use(logixlysia(inner)).get('/y', () => 'a')
    )
    .use(
      new Elysia({ prefix: '/x' }).use(logixlysia(inner)).get('/', failInner)
    )
}

/** Where an app that a hook of another app asks mounts its plugin. */
const ASKED_APPS: [string, (options: Options) => AnyElysia][] = [
  ['one plugin', options => new Elysia().use(logixlysia(options))],
  [
    'a second plugin in a group',
    options =>
      new Elysia()
        .group('/a', group =>
          group.use(logixlysia(options)).get('/x', () => 'a')
        )
        .use(logixlysia(options))
  ]
]

const urlAndStatus = ({ request, status }: CapturedMeta): string =>
  `${new URL(request?.url ?? '').pathname} ${status}`

describe('logixlysia plugin - several instances, forwarded requests', () => {
  test.each(FORWARD_CASES)(
    'an app keeps its line when the app it forwards to fails in $inner (aot $aot)',
    async ({ aot, inner: layout }) => {
      const outer = createCaptureTransport()
      const inner = createCaptureTransport()
      const innerApp = buildFailingInnerApp(inner.options, layout)
      const outerApp = new Elysia({ aot })
        .use(logixlysia(outer.options))
        .get('/x', ({ request }) => innerApp.handle(request))

      const response = await outerApp.handle(new Request('http://localhost/x'))
      await waitFor(
        () => hasLines(inner.transport, 1) && hasLines(outer.transport, 1)
      )

      expect(response.status).toBe(500)
      expect(records(inner.transport)).toEqual([
        { error: 'inner failed', level: 'ERROR', status: 500 }
      ])
      expect(records(outer.transport)).toEqual([
        { error: undefined, level: 'ERROR', status: 500 }
      ])
    }
  )

  test.each(ASKED_APPS)(
    'an app keeps its line when a hook before its plugin asks an app with %s',
    async (_name, mount) => {
      const outer = createCaptureTransport()
      const asked = createCaptureTransport()
      const legacy = mount(asked.options).get('/legacy', () => 'legacy')
      const app = new Elysia()
        .onRequest(async ({ request }) => {
          const answer = await legacy.handle(request)
          return answer.ok ? answer : undefined
        })
        .use(logixlysia(outer.options))
        .get('/', () => 'outer')

      for await (const path of ['/legacy', '/', '/none']) {
        await app.handle(new Request(`http://localhost${path}`))
      }
      await waitFor(
        () => hasLines(asked.transport, 3) && hasLines(outer.transport, 3)
      )

      expect(metas(asked.transport).map(urlAndStatus)).toEqual([
        '/legacy 200',
        '/ 404',
        '/none 404'
      ])
      expect(metas(outer.transport).map(urlAndStatus)).toEqual([
        '/legacy 200',
        '/ 200',
        '/none 404'
      ])
    }
  )

  test.each(FORWARD_CASES)(
    'an app logs its own error after the app it forwards to fails in $inner (aot $aot)',
    async ({ aot, inner: layout }) => {
      const outer = createCaptureTransport()
      const inner = createCaptureTransport()
      const innerApp = buildFailingInnerApp(inner.options, layout)
      const outerApp = new Elysia({ aot })
        .use(logixlysia(outer.options))
        .get('/x', async ({ request }) => {
          const answer = await innerApp.handle(request)
          if (!answer.ok) {
            throw new Error('outer failed')
          }
          return answer
        })

      const response = await outerApp.handle(new Request('http://localhost/x'))
      await waitFor(
        () => hasLines(inner.transport, 1) && hasLines(outer.transport, 1)
      )

      expect(response.status).toBe(500)
      expect(records(inner.transport)).toEqual([
        { error: 'inner failed', level: 'ERROR', status: 500 }
      ])
      expect(records(outer.transport)).toEqual([
        { error: 'outer failed', level: 'ERROR', status: 500 }
      ])
    }
  )
})

const answerWithTeapot = ({ set }: { set: { status?: number | string } }) => {
  set.status = 418
  return 'answered'
}

const siblingsUnder = (
  app: AnyElysia,
  options: Parameters<typeof logixlysia>[0]
) =>
  app
    .use(
      new Elysia({ prefix: '/users' })
        .use(logixlysia(options))
        .get('/:id', () => 'u')
    )
    .use(
      new Elysia({ prefix: '/orders' })
        .use(logixlysia(options))
        .get('/boom', () => {
          throw new Error('db down')
        })
    )

describe('logixlysia plugin - several instances, an earlier onError', () => {
  test.each([true, false])(
    "an error an app-wide onError answers in a later module's route is logged with its message once (aot %p)",
    async aot => {
      const shared = createCaptureTransport()
      const app = siblingsUnder(
        new Elysia({ aot }).onError(answerWithTeapot),
        shared.options
      )

      const response = await app.handle(
        new Request('http://localhost/orders/boom')
      )
      await waitFor(() =>
        records(shared.transport).some(record => record.error === 'db down')
      )

      expect(response.status).toBe(418)
      const withMessage = records(shared.transport).filter(
        record => record.error === 'db down'
      )
      expect(withMessage).toHaveLength(1)
    }
  )

  test.each([true, false])(
    "an error in a later module's route is still logged when an app-wide onError throws (aot %p)",
    async aot => {
      const shared = createCaptureTransport()
      const app = siblingsUnder(
        new Elysia({ aot }).onError(() => {
          throw new Error('handler broke')
        }),
        shared.options
      )

      // Compiled Elysia 1.x lets the hook's error escape `handle()`; a server
      // answers 500 either way.
      await app
        .handle(new Request('http://localhost/orders/boom'))
        .catch(() => {})
      await waitFor(() => hasLines(shared.transport, 1))

      expect(records(shared.transport)).toHaveLength(1)
    }
  )
})

const failEarly = () => {
  throw new Error('no tenant')
}

describe('logixlysia plugin - several instances, an error before the handler', () => {
  test.each([true, false])(
    "a body that fails to parse in a later module's route is logged once (aot %p)",
    async aot => {
      const users = createCaptureTransport()
      const orders = createCaptureTransport()
      const app = new Elysia({ aot })
        .use(
          new Elysia({ prefix: '/users' })
            .use(logixlysia(users.options))
            .get('/:id', () => 'u')
        )
        .use(
          new Elysia({ prefix: '/orders' })
            .use(logixlysia(orders.options))
            .post('/', ({ body }) => body)
        )

      const response = await app.handle(
        new Request('http://localhost/orders', {
          body: '{',
          headers: { 'content-type': 'application/json' },
          method: 'POST'
        })
      )
      await waitFor(() => hasLines(orders.transport, 1))

      // Compiled Elysia answers 400; without `aot` it answers 500.
      expect(records(users.transport)).toHaveLength(0)
      expect(records(orders.transport).map(record => record.status)).toEqual([
        response.status
      ])
    }
  )

  test.each([true, false])(
    "an error a derive throws before a later module's plugin is logged once (aot %p)",
    async aot => {
      const users = createCaptureTransport()
      const orders = createCaptureTransport()
      const app = new Elysia({ aot })
        .use(
          new Elysia({ prefix: '/users' })
            .use(logixlysia(users.options))
            .get('/:id', () => 'u')
        )
        .use(
          new Elysia({ prefix: '/orders' })
            .derive(failEarly)
            .use(logixlysia(orders.options))
            .get('/', () => 'o')
        )

      const response = await app.handle(new Request('http://localhost/orders'))
      await waitFor(() => hasLines(orders.transport, 1))

      expect(response.status).toBe(500)
      expect(records(users.transport)).toHaveLength(0)
      expect(records(orders.transport).map(record => record.error)).toEqual([
        'no tenant'
      ])
    }
  )
})

/** Each ends a request before the plugin of its module sees it. */
const EARLY_ENDINGS: [
  string,
  (module: AnyElysia, plugin: AnyElysia) => AnyElysia
][] = [
  [
    'a derive that answers',
    (module, plugin) =>
      module
        .derive(() => answerWith(403) as never)
        .use(plugin)
        .post('/', () => 'late')
  ],
  [
    'a derive that throws',
    (module, plugin) =>
      module
        .derive(failEarly)
        .use(plugin)
        .post('/', () => 'late')
  ],
  [
    'a body that fails to parse',
    (module, plugin) => module.use(plugin).post('/', ({ body }) => body)
  ]
]

describe.each(EARLY_ENDINGS)(
  "logixlysia plugin - several instances, %s before a later module's plugin",
  (_, routes) => {
    const send = async (first: Options['config']) => {
      const later = createCaptureTransport({
        enrichers: [{ request: () => ({ tenant: 'acme' }) }],
        requestId: true
      })
      const app = new Elysia()
        .use(
          new Elysia()
            .use(logixlysia(createCaptureTransport(first).options))
            .get('/first', () => 'ok')
        )
        .use(routes(new Elysia(), logixlysia(later.options)))

      const response = await app.handle(
        new Request('http://localhost/', {
          body: '{',
          headers: { 'content-type': 'application/json' },
          method: 'POST'
        })
      )
      await waitFor(() => hasLines(later.transport, 1))
      return {
        contexts: metas(later.transport).map(({ context }) => context),
        id: response.headers.get('x-request-id')
      }
    }

    test('its line has the id the client got', async () => {
      const { contexts, id } = await send({ requestId: true })

      expect(id).toBeString()
      expect(contexts).toEqual([{ requestId: id, tenant: 'acme' }])
    })

    test('its line has no id when the client got none', async () => {
      const { contexts, id } = await send({})

      expect(id).toBeNull()
      expect(contexts).toEqual([{ tenant: 'acme' }])
    })
  }
)

test('the line of a request a derive answers leaves the headers the app shares alone', async () => {
  const { options, transport } = createCaptureTransport({ requestId: true })
  const shared = { 'x-app': 'a' }
  const app = new Elysia()
    .use(new Elysia().use(logixlysia(options)).get('/first', () => 'ok'))
    .use(
      new Elysia()
        .derive(({ set }) => {
          set.headers = shared
          return answerWith(403) as never
        })
        .use(logixlysia({ config: { ...options.config } }))
        .get('/', () => 'late')
    )

  await app.handle(new Request('http://localhost/'))
  await waitFor(() => hasLines(transport, 1))

  expect(Reflect.ownKeys(shared)).toEqual(['x-app'])
})
