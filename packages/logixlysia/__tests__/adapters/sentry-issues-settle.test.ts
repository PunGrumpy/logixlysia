import { describe, expect, test } from 'bun:test'
import type { AdapterTransport } from '../../src/sentry'
import { createSentryTransport } from '../../src/sentry'
import { stubEnv } from './helpers'

const CLEAR_ENV = {
  SENTRY_DSN: undefined,
  SENTRY_ENVIRONMENT: undefined,
  SENTRY_RELEASE: undefined
}

const DSN = 'https://publickey@o123.ingest.sentry.io/456'
const LOGS_DELAY_MS = 50
const HTTP_BAD_REQUEST = 400

const SERVER_ERROR = {
  error: { message: 'boom', name: 'Error' },
  status: 500
}

const itemType = (body: string): unknown =>
  (JSON.parse(body.split('\n')[1] ?? '{}') as { type?: unknown }).type

/**
 * Answers an event envelope with a 400 at once and a logs envelope with a 200
 * after `LOGS_DELAY_MS`, so the event queue fails while logs are on the wire.
 */
const stubSlowLogsFailingEvents = (): {
  logsAnswered: () => boolean
  restore: () => void
} => {
  const original = globalThis.fetch
  let answered = false
  const fake = (
    _input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const body = typeof init?.body === 'string' ? init.body : ''
    if (itemType(body) === 'event') {
      return Promise.resolve(new Response('{}', { status: HTTP_BAD_REQUEST }))
    }
    const { promise, resolve }: PromiseWithResolvers<Response> =
      Promise.withResolvers()
    setTimeout(() => {
      answered = true
      resolve(new Response('{}', { status: 200 }))
    }, LOGS_DELAY_MS)
    return promise
  }
  globalThis.fetch = fake as unknown as typeof fetch
  return {
    logsAnswered: () => answered,
    restore: () => {
      globalThis.fetch = original
    }
  }
}

const settleWithBothQueues = async (
  run: (transport: AdapterTransport) => Promise<void> | void,
  batchSize?: number
): Promise<{ error: unknown; logsAnsweredFirst: boolean }> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubSlowLogsFailingEvents()
  try {
    const transport = createSentryTransport({
      dsn: DSN,
      issues: true,
      ...(batchSize !== undefined && { maxBatchSize: batchSize })
    })
    let error: unknown
    try {
      await run(transport)
    } catch (caught) {
      error = caught
    }
    const logsAnsweredFirst = stub.logsAnswered()
    // Let the logs request finish before the stub goes away.
    await transport.close().catch(() => {})
    return { error, logsAnsweredFirst }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/sentry issues, one queue failing', () => {
  test('flush waits for the logs request after the event fails', async () => {
    const { error, logsAnsweredFirst } = await settleWithBothQueues(
      transport => {
        transport.log('ERROR', 'boom', SERVER_ERROR)
        return transport.flush()
      }
    )

    expect(logsAnsweredFirst).toBe(true)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).toContain('HTTP 400')
  })

  test('close waits for the logs request after the event fails', async () => {
    const { error, logsAnsweredFirst } = await settleWithBothQueues(
      transport => {
        transport.log('ERROR', 'boom', SERVER_ERROR)
        return transport.close()
      }
    )

    expect(logsAnsweredFirst).toBe(true)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).toContain('HTTP 400')
  })

  test('the promise log returns waits for the logs request after the event fails', async () => {
    const { error, logsAnsweredFirst } = await settleWithBothQueues(
      transport => transport.log('ERROR', 'boom', SERVER_ERROR),
      1
    )

    expect(logsAnsweredFirst).toBe(true)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).toContain('HTTP 400')
  })
})
