import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createSentryTransport } from '../../src/sentry'
import type { FetchCall } from './helpers'
import { stubEnv, stubFetch } from './helpers'

const DSN = 'https://publickey@o123.ingest.sentry.io/456'
const CLEAR_ENV = {
  SENTRY_DSN: undefined,
  SENTRY_ENVIRONMENT: undefined,
  SENTRY_RELEASE: undefined
}
const SERVER_ERROR = {
  error: { message: 'boom', name: 'Error' },
  status: 500
}

interface SentryEvent {
  exception: { values: { mechanism?: unknown }[] }
  transaction?: string
}

const eventsOf = (calls: FetchCall[]): SentryEvent[] =>
  calls
    .map(call => call.body.split('\n'))
    .filter(
      lines =>
        (JSON.parse(lines[1] ?? '{}') as { type?: unknown }).type === 'event'
    )
    .map(lines => JSON.parse(lines[2] ?? '{}') as SentryEvent)

const eventFor = async (
  meta: Record<string, unknown>
): Promise<SentryEvent | undefined> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createSentryTransport({ dsn: DSN, issues: true })
    transport.log('ERROR', 'boom', meta)
    await transport.flush()
    return eventsOf(stub.calls)[0]
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/sentry issue fields', () => {
  test('names the route as the transaction and marks the error handled', async () => {
    const event = await eventFor({
      ...SERVER_ERROR,
      request: {
        method: 'GET',
        route: '/orders/:id',
        url: 'http://localhost/orders/8231'
      }
    })

    expect(event?.transaction).toBe('GET /orders/:id')
    expect(event?.exception.values[0]?.mechanism).toEqual({
      handled: true,
      type: 'generic'
    })
  })

  test('falls back to the path without its query string', async () => {
    const event = await eventFor({
      ...SERVER_ERROR,
      request: { method: 'GET', url: 'http://localhost/orders/8231?ref=mail' }
    })

    expect(event?.transaction).toBe('GET /orders/8231')
  })

  test.each<[string, string | undefined]>([
    ['/orders/8231#access_token=secret', 'GET /orders/8231'],
    ['//user:secret@example.com/orders/8231?ref=mail', 'GET /orders/8231'],
    ['http://user:secret@bad host/orders?x=1', undefined]
  ])('takes the path of %s only from a parsed URL', async (url, expected) => {
    const event = await eventFor({
      ...SERVER_ERROR,
      request: { method: 'GET', url }
    })

    expect(event).toBeDefined()
    expect(event?.transaction).toBe(expected)
    if (expected === undefined) {
      expect(event).not.toHaveProperty('transaction')
    }
    const transaction = JSON.stringify(event?.transaction ?? '')
    expect(transaction).not.toContain('secret')
    expect(transaction).not.toContain('#')
  })

  test('a log made outside a request has no transaction', async () => {
    const event = await eventFor(SERVER_ERROR)

    expect(event).toBeDefined()
    expect(event).not.toHaveProperty('transaction')
    expect(event?.exception.values[0]?.mechanism).toEqual({
      handled: true,
      type: 'generic'
    })
  })

  test('a route that throws sends its pattern as the transaction', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({ dsn: DSN, issues: true })
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              logQueryParams: true,
              transports: [transport],
              useTransportsOnly: true
            }
          })
        )
        .get('/orders/:id', () => {
          throw new Error('boom')
        })
      await app.handle(new Request('http://localhost/orders/8231?ref=mail'))
      await transport.flush()

      expect(eventsOf(stub.calls).map(event => event.transaction)).toEqual([
        'GET /orders/:id'
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
})
