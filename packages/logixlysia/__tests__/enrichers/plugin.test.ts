import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import {
  deploymentEnricher,
  geoEnricher,
  sizeEnricher,
  traceparentEnricher,
  userAgentEnricher
} from '../../src/enrichers'
import { HttpError } from '../../src/interfaces'
import type {
  EnricherFields,
  EnricherLike,
  Options
} from '../../src/interfaces'
import { otelEnricher } from '../../src/otel'
import { isElysia2 } from '../_helpers/elysia'
import { sleep } from '../_helpers/sleep'

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'

interface CapturedEvent {
  level: string
  meta: Record<string, unknown>
}

const createCaptureTransport = () => {
  const events: CapturedEvent[] = []
  const transport = mock(
    (level: string, _message: string, meta?: Record<string, unknown>) => {
      events.push({ level, meta: meta ?? {} })
    }
  )
  return { events, transport }
}

const buildApp = (
  config: NonNullable<Options['config']>,
  transport: ReturnType<typeof createCaptureTransport>['transport']
) =>
  new Elysia()
    .use(
      logixlysia({
        config: {
          ...config,
          disableFileLogging: true,
          disableInternalLogger: true,
          transports: [{ log: transport }]
        }
      })
    )
    .get('/ok', () => 'ok')
    .get('/custom', ({ log }) => {
      log.info('handled')
      return 'ok'
    })
    .get('/boom', () => {
      throw new HttpError(503, 'downstream')
    })

const contextOf = (event: CapturedEvent | undefined) =>
  event?.meta.context as Record<string, unknown> | undefined

describe('enrichers through the plugin', () => {
  test('request-phase fields reach the access log context', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp(
      { enrichers: [traceparentEnricher(), userAgentEnricher()] },
      transport
    )

    await app.handle(
      new Request('http://localhost/ok', {
        headers: {
          traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
          'user-agent': 'curl/8.5.0'
        }
      })
    )

    expect(contextOf(events[0])).toMatchObject({
      trace_id: TRACE_ID,
      ua: { bot: false, device: 'desktop' }
    })
  })

  test('a bare function is treated as the request phase', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp(
      { enrichers: [request => ({ tenant: new URL(request.url).host })] },
      transport
    )

    await app.handle(new Request('http://localhost/ok'))

    expect(contextOf(events[0])).toMatchObject({ tenant: 'localhost' })
  })

  test('response-phase fields land on the access log', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp(
      {
        enrichers: [
          sizeEnricher(),
          {
            response: ({ durationMs, status }) => ({
              ok: status < 400,
              slow: durationMs > 10_000
            })
          }
        ]
      },
      transport
    )

    await app.handle(new Request('http://localhost/ok'))

    expect(contextOf(events[0])).toMatchObject({ ok: true, slow: false })
  })

  test('enriched fields also reach custom logs made later in the request', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp({ enrichers: [traceparentEnricher()] }, transport)

    await app.handle(
      new Request('http://localhost/custom', {
        headers: { traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` }
      })
    )

    expect(contextOf(events[0])).toMatchObject({ trace_id: TRACE_ID })
  })

  test('enrichment runs on the error path too', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp(
      {
        enrichers: [
          traceparentEnricher(),
          { response: ({ status }) => ({ finalStatus: status }) }
        ]
      },
      transport
    )

    await app.handle(
      new Request('http://localhost/boom', {
        headers: { traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` }
      })
    )

    expect(contextOf(events[0])).toMatchObject({
      finalStatus: 503,
      trace_id: TRACE_ID
    })
  })

  test('a throwing enricher is reported and does not break the request', async () => {
    const { events, transport } = createCaptureTransport()
    const onError = mock((_context: { error: unknown; sink: string }) => {})
    const app = buildApp(
      {
        enrichers: [
          () => {
            throw new Error('enricher exploded')
          },
          () => ({ survivor: true })
        ],
        onError
      },
      transport
    )

    const response = await app.handle(new Request('http://localhost/ok'))

    expect(response.status).toBe(200)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]?.[0].sink).toBe('enricher')
    expect(contextOf(events[0])).toMatchObject({ survivor: true })
  })

  test.each(['request', 'response'] as const)(
    'a %s-phase enricher whose fields throw while read is reported and the next one still runs',
    async phase => {
      const { events, transport } = createCaptureTransport()
      const onError = mock((_context: { error: unknown; sink: string }) => {})
      const fieldError = new Error('field getter exploded')
      const inPhase = (hook: () => EnricherFields): EnricherLike =>
        phase === 'request' ? { request: hook } : { response: hook }
      const app = buildApp(
        {
          enrichers: [
            inPhase(() =>
              Object.defineProperty({}, 'broken', {
                enumerable: true,
                get: () => {
                  throw fieldError
                }
              })
            ),
            inPhase(() => ({ survivor: true }))
          ],
          onError
        },
        transport
      )

      const response = await app.handle(new Request('http://localhost/ok'))

      expect(await response.text()).toBe('ok')
      expect(response.status).toBe(200)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0]?.[0]).toEqual({
        error: fieldError,
        sink: 'enricher'
      })
      expect(events).toHaveLength(1)
      expect(contextOf(events[0])).toMatchObject({ survivor: true })
    }
  )

  test.each(['request', 'response'] as const)(
    'a %s-phase enricher that returns a promise is reported and merges nothing',
    async phase => {
      const { events, transport } = createCaptureTransport()
      const onError = mock((_context: { error: unknown; sink: string }) => {})
      const asyncHook = (async () => {
        await Promise.resolve()
        return { fromAsync: 1 }
      }) as unknown as () => EnricherFields
      const inPhase = (hook: () => EnricherFields): EnricherLike =>
        phase === 'request' ? { request: hook } : { response: hook }
      const app = buildApp(
        {
          enrichers: [inPhase(asyncHook), inPhase(() => ({ fromSync: 2 }))],
          onError
        },
        transport
      )

      const response = await app.handle(new Request('http://localhost/ok'))

      expect(response.status).toBe(200)
      expect(onError).toHaveBeenCalledTimes(1)
      const reported = onError.mock.calls[0]?.[0] as {
        error: unknown
        sink: string
      }
      expect(reported.sink).toBe('enricher')
      expect(reported.error).toBeInstanceOf(TypeError)
      expect((reported.error as Error).message).toContain('synchronous')
      expect(events).toHaveLength(1)
      expect(contextOf(events[0])).toMatchObject({ fromSync: 2 })
      expect(contextOf(events[0])).not.toHaveProperty('fromAsync')
    }
  )

  test.each(['request', 'response'] as const)(
    'a rejected promise from a %s-phase enricher is not an unhandled rejection',
    async phase => {
      const { transport } = createCaptureTransport()
      const onError = mock((_context: { error: unknown; sink: string }) => {})
      const onUnhandledRejection = mock((_reason: unknown) => {})
      const rejectingHook = (async () => {
        await Promise.resolve()
        throw new Error('lookup failed')
      }) as unknown as () => EnricherFields
      const app = buildApp(
        {
          enrichers: [
            phase === 'request'
              ? { request: rejectingHook }
              : { response: rejectingHook }
          ],
          onError
        },
        transport
      )

      process.on('unhandledRejection', onUnhandledRejection)
      try {
        const response = await app.handle(new Request('http://localhost/ok'))
        await sleep(20)

        expect(response.status).toBe(200)
        expect(onUnhandledRejection).not.toHaveBeenCalled()
        expect(onError).toHaveBeenCalledTimes(1)
      } finally {
        process.off('unhandledRejection', onUnhandledRejection)
      }
    }
  )

  // The types reject one, so only plain JavaScript passes it.
  test.each(
    Object.entries({
      deploymentEnricher,
      geoEnricher,
      otelEnricher,
      sizeEnricher,
      traceparentEnricher,
      userAgentEnricher
    })
  )(
    '%s passed without a call is reported and adds nothing',
    async (_, make) => {
      const { events, transport } = createCaptureTransport()
      const onError = mock((_context: { error: unknown; sink: string }) => {})
      const app = buildApp(
        { enrichers: [make as never, () => ({ after: 1 })], onError },
        transport
      )

      const response = await app.handle(new Request('http://localhost/ok'))

      expect(response.status).toBe(200)
      expect(onError.mock.calls).toEqual([
        [
          {
            error: new TypeError(
              'an enricher returned another enricher, not fields; call the function you passed, as in geoEnricher()'
            ),
            sink: 'enricher'
          }
        ]
      ])
      expect(contextOf(events[0])).toEqual({ after: 1 })
    }
  )

  test('an enricher returning nothing adds no context', async () => {
    const { events, transport } = createCaptureTransport()
    const app = buildApp({ enrichers: [() => {}] }, transport)

    await app.handle(new Request('http://localhost/ok'))

    expect(contextOf(events[0])).toBeUndefined()
  })

  test('sizeEnricher receives headers from a Response object', async () => {
    const { events, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            enrichers: [sizeEnricher()],
            transports: [{ log: transport }]
          }
        })
      )
      .get(
        '/with-response',
        () =>
          new Response('body', {
            headers: { 'content-length': '4' }
          })
      )

    await app.handle(new Request('http://localhost/with-response'))

    expect(contextOf(events[0])).toMatchObject({ responseBytes: 4 })
  })

  test('a header on the returned Response wins over set.headers, as on the wire', async () => {
    const { events, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            enrichers: [sizeEnricher()],
            transports: [{ log: transport }]
          }
        })
      )
      .get('/precedence', ({ set }) => {
        set.headers['content-length'] = '99'
        return new Response('body', { headers: { 'content-length': '4' } })
      })

    const response = await app.handle(
      new Request('http://localhost/precedence')
    )

    expect(response.headers.get('content-length')).toBe('4')
    expect(contextOf(events[0])).toMatchObject({ responseBytes: 4 })
  })

  for (const aot of [true, false]) {
    test(`set-cookie from the returned Response and set.headers both reach the enricher, as on the wire (aot: ${aot})`, async () => {
      const { events, transport } = createCaptureTransport()
      const app = new Elysia({ aot })
        .use(
          logixlysia({
            config: {
              disableFileLogging: true,
              disableInternalLogger: true,
              enrichers: [
                {
                  response: ({ headers }) => ({
                    cookies: headers['set-cookie']
                  })
                }
              ],
              transports: [{ log: transport }]
            }
          })
        )
        .get('/cookies', ({ set }) => {
          set.headers['set-cookie'] = 'b=2'
          return new Response('body', { headers: { 'set-cookie': 'a=1' } })
        })

      const response = await app.handle(new Request('http://localhost/cookies'))

      expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
      expect(contextOf(events[0])).toMatchObject({ cookies: ['a=1', 'b=2'] })
    })
  }

  for (const aot of [true, false]) {
    const cases: [string, () => unknown, string[]][] = [
      [
        'an array set-cookie yields to the returned Response',
        () => new Response('body', { headers: { 'set-cookie': 'a=1' } }),
        // Elysia 2 sends the `set.headers` cookies alongside the Response's.
        isElysia2 ? ['a=1', 'b=2', 'c=3'] : ['a=1']
      ],
      [
        'an array set-cookie is split without a Response',
        () => 'body',
        ['b=2', 'c=3']
      ]
    ]
    for (const [name, returned, expected] of cases) {
      test(`${name}, as on the wire (aot: ${aot})`, async () => {
        const { events, transport } = createCaptureTransport()
        const app = new Elysia({ aot })
          .use(
            logixlysia({
              config: {
                disableFileLogging: true,
                disableInternalLogger: true,
                enrichers: [
                  {
                    response: ({ headers }) => ({
                      cookies: headers['set-cookie']
                    })
                  }
                ],
                transports: [{ log: transport }]
              }
            })
          )
          .get('/cookies', ({ set }) => {
            set.headers['set-cookie'] = ['b=2', 'c=3']
            return returned()
          })

        const response = await app.handle(
          new Request('http://localhost/cookies')
        )

        expect(response.headers.getSetCookie()).toEqual(expected)
        expect(contextOf(events[0])).toMatchObject({
          cookies: expected.length === 1 ? expected[0] : expected
        })
      })
    }
  }

  test('set.headers fills in a header the returned Response lacks', async () => {
    const { events, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            enrichers: [
              { response: ({ headers }) => ({ source: headers['x-source'] }) }
            ],
            transports: [{ log: transport }]
          }
        })
      )
      .get('/fill', ({ set }) => {
        set.headers['x-source'] = 'set-headers'
        return new Response('body')
      })

    const response = await app.handle(new Request('http://localhost/fill'))

    expect(response.headers.get('x-source')).toBe('set-headers')
    expect(contextOf(events[0])).toMatchObject({ source: 'set-headers' })
  })

  test('the request id still reaches the response when a Response is returned', async () => {
    const { transport } = createCaptureTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            enrichers: [sizeEnricher()],
            requestId: true,
            transports: [{ log: transport }]
          }
        })
      )
      .get('/with-response', () => new Response('body'))

    const response = await app.handle(
      new Request('http://localhost/with-response', {
        headers: { 'X-Request-Id': 'req-from-gateway' }
      })
    )

    expect(response.headers.get('X-Request-Id')).toBe('req-from-gateway')
  })
})
