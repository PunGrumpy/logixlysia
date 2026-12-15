import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia, HttpError, isHttpErrorPayload } from '../../src'
import { normalizeLoggedError } from '../../src/utils/error'
import { waitFor } from '../_helpers/wait-for'

const INTERNAL_SECRET = 'sk_live_do_not_leak'

const richError = () =>
  new HttpError(402, 'Card declined', {
    code: 'PAYMENT_DECLINED',
    fix: 'Try a different card, or contact your bank.',
    internal: { gatewayCode: 'do_not_honor', token: INTERNAL_SECRET },
    link: 'https://docs.example.com/errors/payment-declined',
    why: 'The issuing bank rejected the charge.'
  })

describe('HttpError', () => {
  test('keeps the existing two-argument shape working', () => {
    const error = new HttpError(404, 'Not found')

    expect(error).toBeInstanceOf(Error)
    expect(error.status).toBe(404)
    expect(error.message).toBe('Not found')
    expect(error.name).toBe('HttpError')
    expect(error.code).toBeUndefined()
  })

  test('exposes the structured fields', () => {
    const error = richError()

    expect(error.code).toBe('PAYMENT_DECLINED')
    expect(error.why).toBe('The issuing bank rejected the charge.')
    expect(error.fix).toBe('Try a different card, or contact your bank.')
    expect(error.link).toBe('https://docs.example.com/errors/payment-declined')
    expect(error.internal).toEqual({
      gatewayCode: 'do_not_honor',
      token: INTERNAL_SECRET
    })
  })

  test('toJSON omits internal', () => {
    expect(richError().toJSON()).toEqual({
      code: 'PAYMENT_DECLINED',
      fix: 'Try a different card, or contact your bank.',
      link: 'https://docs.example.com/errors/payment-declined',
      message: 'Card declined',
      status: 402,
      why: 'The issuing bank rejected the charge.'
    })
  })

  test('internal survives no serialization path', () => {
    const error = richError()

    expect(JSON.stringify(error)).not.toContain(INTERNAL_SECRET)
    expect(JSON.stringify({ ...error })).not.toContain(INTERNAL_SECRET)
    expect(Object.keys(error)).not.toContain('internal')
  })

  test('name is non-enumerable, as on a native Error', () => {
    expect(Object.keys(new HttpError(404, 'Not found'))).not.toContain('name')
  })
})

const whyOf = (value: unknown): string | undefined =>
  isHttpErrorPayload(value) ? value.why : undefined

describe('isHttpErrorPayload', () => {
  test('accepts the body toResponse sends', async () => {
    const body: unknown = await richError().toResponse?.().json()

    expect(isHttpErrorPayload(body)).toBe(true)
  })

  test.each([204, 205, 304])(
    'names 500 in the body of a %i sent as 500',
    async status => {
      const response = new HttpError(status, 'x', { code: 'X' }).toResponse?.()
      const body: unknown = await response?.json()

      expect(response?.status).toBe(500)
      expect(isHttpErrorPayload(body)).toBe(true)
      expect(body).toMatchObject({ status: 500 })
    }
  )

  test('accepts a bare message and status', () => {
    expect(isHttpErrorPayload({ message: 'x', status: 404 })).toBe(true)
  })

  test.each([
    ['null', null],
    ['a string', 'x'],
    ['a number', 42],
    ['a body without status', { message: 'x' }],
    ['a body without message', { status: 402 }],
    ['a string status', { message: 'x', status: '402' }],
    ['a numeric code', { code: 7, message: 'x', status: 402 }],
    ['a null why', { message: 'x', status: 402, why: null }]
  ])('rejects %s', (_name, value) => {
    expect(isHttpErrorPayload(value)).toBe(false)
  })

  test('narrows to a payload whose optional fields are strings', async () => {
    const body: unknown = await richError().toResponse?.().json()

    expect(whyOf(body)).toBe('The issuing bank rejected the charge.')
    expect(whyOf({ message: 'x', status: 404 })).toBeUndefined()
  })
})

describe('HttpError cause', () => {
  const INNER_MESSAGE = 'upstream socket closed'

  test('stores the cause on the error', () => {
    const inner = new Error(INNER_MESSAGE)
    const error = new HttpError(502, 'Upstream failed', { cause: inner })

    expect(error.cause).toBe(inner)
  })

  test('toJSON and JSON.stringify never carry the cause', () => {
    const error = new HttpError(502, 'Upstream failed', {
      cause: new Error(INNER_MESSAGE),
      code: 'UPSTREAM_FAILED'
    })

    expect('cause' in error.toJSON()).toBe(false)
    expect(JSON.stringify(error)).not.toContain(INNER_MESSAGE)
  })

  test('the logged error carries the normalized cause', () => {
    const error = new HttpError(502, 'Upstream failed', {
      cause: new Error(INNER_MESSAGE)
    })

    expect(normalizeLoggedError(error, false).error.cause).toEqual({
      message: INNER_MESSAGE,
      name: 'Error',
      stack: expect.any(String)
    })
  })

  test('a bare error has no cause', () => {
    const error = new HttpError(404, 'Not found')

    expect('cause' in error).toBe(false)
    expect('cause' in normalizeLoggedError(error, false).error).toBe(false)
  })
})

describe('HttpError responses', () => {
  const app = new Elysia()
    .use(
      logixlysia({
        config: { disableFileLogging: true, disableInternalLogger: true }
      })
    )
    .get('/plain', () => {
      throw new HttpError(404, 'Not found')
    })
    .get('/rich', () => {
      throw richError()
    })

  test('a plain error still responds with the bare message', async () => {
    const response = await app.handle(new Request('http://localhost/plain'))

    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found')
  })

  test('a structured error responds as JSON with the client-safe payload', async () => {
    const response = await app.handle(new Request('http://localhost/rich'))

    expect(response.status).toBe(402)
    expect(await response.json()).toEqual({
      code: 'PAYMENT_DECLINED',
      fix: 'Try a different card, or contact your bank.',
      link: 'https://docs.example.com/errors/payment-declined',
      message: 'Card declined',
      status: 402,
      why: 'The issuing bank rejected the charge.'
    })
  })

  test('the response never carries internal', async () => {
    const response = await app.handle(new Request('http://localhost/rich'))

    expect(await response.text()).not.toContain(INTERNAL_SECRET)
  })

  test('toResponse uses status 500 when the original status is invalid', () => {
    const error = new HttpError(0, 'Bad status', { code: 'BAD_STATUS' })
    const response = error.toResponse?.()

    expect(response?.status).toBe(500)
  })

  test('toResponse uses status 500 when the original status is 600+', () => {
    const error = new HttpError(600, 'Out of range', { code: 'OUT_OF_RANGE' })
    const response = error.toResponse?.()

    expect(response?.status).toBe(500)
  })

  test('toResponse uses status 500 for body-disallowed status like 204', () => {
    const error = new HttpError(204, 'No Content', { code: 'NO_CONTENT' })
    const response = error.toResponse?.()

    expect(response?.status).toBe(500)
  })

  test('toResponse uses status 500 for body-disallowed status like 304', () => {
    const error = new HttpError(304, 'Not Modified', { code: 'NOT_MODIFIED' })
    const response = error.toResponse?.()

    expect(response?.status).toBe(500)
  })

  test('toResponse uses the original valid status when appropriate', () => {
    const error = new HttpError(400, 'Bad Request', { code: 'BAD_REQUEST' })
    const response = error.toResponse?.()

    expect(response?.status).toBe(400)
  })
})

describe('HttpError logging', () => {
  test('normalizeLoggedError keeps every structured field, internal included', () => {
    const { error, message } = normalizeLoggedError(richError(), false)

    expect(message).toBe('Card declined')
    expect(error).toMatchObject({
      code: 'PAYMENT_DECLINED',
      fix: 'Try a different card, or contact your bank.',
      internal: { gatewayCode: 'do_not_honor', token: INTERNAL_SECRET },
      link: 'https://docs.example.com/errors/payment-declined',
      message: 'Card declined',
      name: 'HttpError',
      status: 402,
      why: 'The issuing bank rejected the charge.'
    })
  })

  test('the transport sees the full error, including internal', async () => {
    const events: Record<string, unknown>[] = []
    const transport = mock(
      (_level: string, _message: string, meta?: Record<string, unknown>) => {
        events.push(meta ?? {})
      }
    )

    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            transports: [{ log: transport }]
          }
        })
      )
      .get('/rich', () => {
        throw richError()
      })

    await app.handle(new Request('http://localhost/rich'))

    expect(events[0]?.error).toMatchObject({
      code: 'PAYMENT_DECLINED',
      internal: { token: INTERNAL_SECRET }
    })
  })

  test('the console context tree lists code, why, fix, link, and internal', async () => {
    const lines: string[] = []
    const original = console.warn
    console.warn = ((message: string) => {
      lines.push(String(message))
    }) as typeof console.warn

    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              disableFileLogging: true,
              showContextTree: true,
              useColors: false
            }
          })
        )
        .get('/rich', () => {
          throw richError()
        })

      await app.handle(new Request('http://localhost/rich'))
    } finally {
      console.warn = original
    }

    const output = lines.join('\n')
    expect(output).toContain('error.code')
    expect(output).toContain('error.why')
    expect(output).toContain('error.fix')
    expect(output).toContain('error.link')
    expect(output).toContain('error.internal')
  })
})

const INVALID_STATUSES = [0, 99, 101, 600, 700, 1.5]
const AOT_MODES = [true, false]

const bareRoutes = () =>
  new Elysia().get('/bare/:status', ({ params }) => {
    throw new HttpError(Number(params.status), 'boom')
  })

const captureLogs = () => {
  const events: { level: string; meta: Record<string, unknown> }[] = []
  const plugin = logixlysia({
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [
        {
          log: (
            level: string,
            _message: string,
            meta?: Record<string, unknown>
          ) => {
            events.push({ level, meta: meta ?? {} })
          }
        }
      ]
    }
  })
  return { events, plugin }
}

const request = async (
  app: { handle: (request: Request) => Promise<Response> },
  path: string
) => {
  const response = await app.handle(new Request(`http://localhost${path}`))
  const body = await response.text()
  return { body, status: response.status }
}

describe('an HttpError with a status no response can carry', () => {
  test.each(INVALID_STATUSES)('status %p is stored as 500', status => {
    const error = new HttpError(status, 'boom', { code: 'BOOM' })

    expect(error.status).toBe(500)
    expect(error.toJSON().status).toBe(500)
  })

  describe.each(AOT_MODES)('with aot %p', aot => {
    test.each(INVALID_STATUSES)(
      'status %p reaches onError as 500 and sends its response',
      async status => {
        const seen: unknown[] = []
        const app = new Elysia({ aot })
          .use(captureLogs().plugin)
          .onError(({ error }) => {
            seen.push(error instanceof HttpError ? error.status : error)
            return new Response('handled', { status: 503 })
          })
          .use(bareRoutes())

        const response = await request(app, `/bare/${status}`)

        expect(seen).toEqual([500])
        expect(response).toEqual({ body: 'handled', status: 503 })
      }
    )

    test.each(INVALID_STATUSES)(
      'status %p answers 500 with the message and logs ERROR 500',
      async status => {
        const { events, plugin } = captureLogs()
        const app = new Elysia({ aot }).use(plugin).use(bareRoutes())

        const response = await request(app, `/bare/${status}`)
        await waitFor(() => events.length >= 1)

        expect(response).toEqual({ body: 'boom', status: 500 })
        expect(events).toHaveLength(1)
        expect(events[0]?.level).toBe('ERROR')
        expect(events[0]?.meta.status).toBe(500)
      }
    )

    test('a module used inside group() answers 500 and logs ERROR 500', async () => {
      const { events, plugin } = captureLogs()
      const app = new Elysia({ aot }).group('/api', group =>
        group.use(new Elysia().use(plugin).use(bareRoutes()))
      )

      const response = await request(app, '/api/bare/700')
      await waitFor(() => events.length >= 1)

      expect(response).toEqual({ body: 'boom', status: 500 })
      expect(events).toHaveLength(1)
      expect(events[0]?.level).toBe('ERROR')
      expect(events[0]?.meta.status).toBe(500)
    })
  })

  test.each([404, 418, 503])('status %p keeps its status', async status => {
    const app = new Elysia().use(captureLogs().plugin).use(bareRoutes())

    const response = await request(app, `/bare/${status}`)

    expect(response).toEqual({ body: 'boom', status })
  })

  test('a bare 204 keeps its status', async () => {
    const app = new Elysia().use(captureLogs().plugin).use(bareRoutes())

    const response = await request(app, '/bare/204')

    expect(response.status).toBe(204)
  })

  test('a running server answers 500 with the message, not an HTML page', async () => {
    const app = new Elysia().use(captureLogs().plugin).use(bareRoutes())
    app.listen(0)

    try {
      const response = await fetch(
        `http://localhost:${app.server?.port}/bare/700`
      )

      expect(response.status).toBe(500)
      expect(await response.text()).toBe('boom')
      expect(response.headers.get('content-type') ?? '').not.toStartWith(
        'text/html'
      )
    } finally {
      await app.stop()
    }
  })
})
