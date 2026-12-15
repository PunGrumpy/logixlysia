import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'

type Transport = (lvl: unknown, msg: unknown, meta?: unknown) => void

const captureApp = (config: Options['config'] = {}) => {
  const transport = mock<Transport>(() => {})
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [{ log: transport }],
      ...config
    }
  }
  return { app: new Elysia().use(logixlysia(options)), transport }
}

const accessContext = (
  transport: ReturnType<typeof mock<Transport>>
): unknown =>
  (transport.mock.calls.at(-1)?.[2] as Record<string, unknown> | undefined)
    ?.context

describe('logixlysia request context', () => {
  test('merges accumulated context into auto access log', async () => {
    const transport = mock<
      (lvl: unknown, msg: unknown, meta?: unknown) => void
    >(() => {})
    const options: Options = {
      config: {
        disableFileLogging: true,
        disableInternalLogger: true,
        transports: [{ log: transport }]
      }
    }

    const app = new Elysia()
      .use(logixlysia(options))
      .get('/test', ({ request, store }) => {
        store.logger.mergeContext(request, { userId: 'u1' })
        return 'ok'
      })

    await app.handle(new Request('http://localhost/test'))

    expect(transport).toHaveBeenCalledTimes(1)
    const meta = transport.mock.calls[0]?.[2] as
      | Record<string, unknown>
      | undefined
    expect(meta?.context).toEqual({ userId: 'u1' })
  })

  test('custom log merges accumulated context; explicit context wins on collision', async () => {
    const transport = mock<
      (lvl: unknown, msg: unknown, meta?: unknown) => void
    >(() => {})
    const options: Options = {
      config: {
        disableFileLogging: true,
        disableInternalLogger: true,
        transports: [{ log: transport }]
      }
    }

    const app = new Elysia()
      .use(logixlysia(options))
      .get('/test', ({ request, store }) => {
        store.logger.mergeContext(request, {
          plan: 'pro',
          userId: 'accumulated'
        })
        store.logger.info(request, 'custom', { userId: 'override' })
        return 'ok'
      })

    await app.handle(new Request('http://localhost/test'))

    expect(transport).toHaveBeenCalledTimes(2)
    const meta = transport.mock.calls[0]?.[2] as
      | Record<string, unknown>
      | undefined
    expect(meta?.context).toEqual({ plan: 'pro', userId: 'override' })
    const accessMeta = transport.mock.calls[1]?.[2] as
      | Record<string, unknown>
      | undefined
    expect(accessMeta?.context).toEqual({ plan: 'pro', userId: 'accumulated' })
  })

  test('autoRedact applies to merged request context', async () => {
    const transport = mock<
      (lvl: unknown, msg: unknown, meta?: unknown) => void
    >(() => {})
    const options: Options = {
      config: {
        autoRedact: true,
        disableFileLogging: true,
        disableInternalLogger: true,
        transports: [{ log: transport }]
      }
    }

    const app = new Elysia()
      .use(logixlysia(options))
      .get('/test', ({ request, store }) => {
        store.logger.mergeContext(request, {
          email: 'secret@example.com'
        })
        return 'ok'
      })

    await app.handle(new Request('http://localhost/test'))

    const meta = transport.mock.calls[0]?.[2] as
      | { context?: { email?: string } }
      | undefined
    expect(meta?.context?.email).toBe('[REDACTED]')
  })

  test('does not allocate context field when bag is empty', async () => {
    const transport = mock<
      (lvl: unknown, msg: unknown, meta?: unknown) => void
    >(() => {})
    const options: Options = {
      config: {
        disableFileLogging: true,
        disableInternalLogger: true,
        transports: [{ log: transport }]
      }
    }

    const app = new Elysia().use(logixlysia(options)).get('/test', () => 'ok')

    await app.handle(new Request('http://localhost/test'))

    const meta = transport.mock.calls[0]?.[2] as
      | Record<string, unknown>
      | undefined
    expect(meta?.context).toBeUndefined()
  })

  test('log.mergeContext(null) leaves the request answering 200 with its access line', async () => {
    const { app, transport } = captureApp()
    app.get('/test', ({ log }) => {
      log.mergeContext(null as never)
      log.mergeContext({ userId: 'u1' })
      return 'ok'
    })

    const response = await app.handle(new Request('http://localhost/test'))

    expect(response.status).toBe(200)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(accessContext(transport)).toEqual({ userId: 'u1' })
  })
})

describe('access line context', () => {
  test('carries flat keys', async () => {
    const { app, transport } = captureApp()
    app.get('/test', ({ request, store }) => {
      store.logger.mergeContext(request, { a: 1, b: 'x' })
      return 'ok'
    })

    await app.handle(new Request('http://localhost/test'))

    expect(transport).toHaveBeenCalledTimes(1)
    expect(accessContext(transport)).toEqual({ a: 1, b: 'x' })
  })

  test('carries nested objects merged across calls', async () => {
    const { app, transport } = captureApp()
    app.get('/test', ({ request, store }) => {
      store.logger.mergeContext(request, {
        user: { id: 'u1', org: { flags: { beta: true }, id: 'o1' } }
      })
      store.logger.mergeContext(request, { user: { plan: 'pro' } })
      return 'ok'
    })

    await app.handle(new Request('http://localhost/test'))

    expect(accessContext(transport)).toEqual({
      user: { id: 'u1', org: { flags: { beta: true }, id: 'o1' }, plan: 'pro' }
    })
  })

  test('keeps the order keys were merged in', async () => {
    const { restore, spies } = spyConsole(['info'])
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              consoleFormat: 'json',
              disableFileLogging: true,
              disableInternalLogger: false
            }
          })
        )
        .get('/test', ({ request, store }) => {
          store.logger.mergeContext(request, { z: 1 })
          store.logger.mergeContext(request, {
            a: Object.fromEntries([
              ['y', 1],
              ['b', 2]
            ])
          })
          return 'ok'
        })

      await app.handle(new Request('http://localhost/test'))
      await sleep(10)
    } finally {
      restore()
    }

    const lines = spies.info.mock.calls.map(call => String(call[0]))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"context":{"z":1,"a":{"y":1,"b":2}}')
  })

  test('a merge after the line is written does not change it', async () => {
    const { app, transport } = captureApp()
    let mergeLater: ((context: Record<string, unknown>) => void) | undefined
    app.get('/test', ({ request, store }) => {
      store.logger.mergeContext(request, { user: { plan: 'pro' } })
      mergeLater = context => store.logger.mergeContext(request, context)
      return 'ok'
    })

    await app.handle(new Request('http://localhost/test'))
    expect(mergeLater).toBeDefined()
    mergeLater?.({ user: { plan: 'enterprise' } })

    expect(accessContext(transport)).toEqual({ user: { plan: 'pro' } })
  })

  test('carries the request id sent in the response header', async () => {
    const { app, transport } = captureApp({ requestId: true })
    app.get('/test', () => 'ok')

    const response = await app.handle(new Request('http://localhost/test'))

    const id = response.headers.get('x-request-id')
    expect(id).toBeTruthy()
    expect(accessContext(transport)).toEqual({ requestId: id })
  })

  test('a tail-sampled request writes one access line with its context', async () => {
    const { app, transport } = captureApp({
      sampling: { head: { INFO: 0 }, tail: { paths: ['/kept'] } }
    })
    app
      .get('/kept', ({ request, store }) => {
        store.logger.mergeContext(request, { user: { id: 'u1' } })
        return 'ok'
      })
      .get('/other', ({ request, store }) => {
        store.logger.mergeContext(request, { user: { id: 'u1' } })
        return 'ok'
      })

    await app.handle(new Request('http://localhost/kept'))

    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0]?.[0]).toBe('INFO')
    expect(accessContext(transport)).toEqual({ user: { id: 'u1' } })

    await app.handle(new Request('http://localhost/other'))

    expect(transport).toHaveBeenCalledTimes(1)
  })
})
