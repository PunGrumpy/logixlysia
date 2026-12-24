import { afterEach, describe, expect, test } from 'bun:test'
import {
  createBatchQueue,
  createHttpTransport
} from '../../src/adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry,
  RejectedEntries
} from '../../src/adapters/shared'
import { createOtlpTransport } from '../../src/otlp'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const fetched = globalThis.fetch

afterEach(() => {
  globalThis.fetch = fetched
})

interface Send {
  fail: (error: unknown) => void
  messages: string[]
  succeed: (rejected?: RejectedEntries) => void
}

/** A queue of one entry a batch whose sends end when the test says so. */
const queueOf = (options: BatchTransportOptions = {}) => {
  const sends: Send[] = []
  const lost: string[] = []
  const queue = createBatchQueue({
    flushIntervalMs: 60_000,
    maxBatchSize: 1,
    name: 'test',
    onDropped: ({ count, reason }) => lost.push(`${count} ${reason}`),
    onError: () => {},
    send: entries => {
      const {
        promise,
        reject,
        resolve
      }: PromiseWithResolvers<RejectedEntries | undefined> =
        Promise.withResolvers()
      sends.push({
        fail: reject,
        messages: entries.map(entry => entry.message),
        succeed: resolve
      })
      return promise
    },
    ...options
  })
  const log = (message: string, meta: Record<string, unknown> = {}): void => {
    const sent = queue.push({
      level: 'INFO',
      message,
      meta,
      timestamp: new Date()
    } satisfies LogEntry)
    sent?.catch(() => {})
  }
  const sendsOf = async (count: number): Promise<void> => {
    await waitFor(() => sends.length === count)
  }
  return { log, lost, queue, sends, sendsOf }
}

describe('a flush() or a close() beside other work', () => {
  test('a flush() waits for no batch that started after it', async () => {
    const { log, queue, sends, sendsOf } = queueOf({ maxConcurrentRequests: 2 })
    log('before')
    const flushed = queue.flush()
    log('after')
    await sendsOf(2)
    sends[0]?.succeed()
    await flushed
    sends[1]?.succeed()
    await queue.close()
  })

  test('each flush() that waits when a close() gives up ends too', async () => {
    const { log, lost, queue, sendsOf } = queueOf()
    log('on the wire')
    log('behind it')
    const flushes = [queue.flush(), queue.flush()]
    await sendsOf(1)
    const closed = queue.close({ signal: AbortSignal.timeout(5) })
    await expect(closed).rejects.toThrow('gave up on 2 entries')
    await Promise.all(flushes)
    expect(lost).toEqual(['2 closed'])
  })

  test('a close() in the hook of a delivered batch counts none of it as lost', async () => {
    const { log, lost, queue, sends, sendsOf } = queueOf({
      onDropped: ({ count, reason }) => {
        lost.push(`${count} ${reason}`)
        queue.close({ signal: AbortSignal.abort() }).catch(() => {})
      }
    })
    log('one')
    await sendsOf(1)
    sends[0]?.succeed({ count: 1 })
    await waitFor(() => lost.length > 0)
    await sleep(5)
    expect(lost).toEqual(['1 rejected'])
  })
})

describe('an entry whose fields act on the queue as they are written', () => {
  test('one that closes the transport is reported and never sent', async () => {
    const { log, lost, queue, sends } = queueOf({ maxBatchSize: 2 })
    log('last', {
      job: {
        toJSON: () => {
          queue.close()
          return 'done'
        }
      }
    })
    await queue.flush()
    expect(lost).toEqual(['1 closed'])
    expect(sends).toEqual([])
  })

  test('one that fills the queue does not go past its bound', async () => {
    const { log, lost, queue, sends, sendsOf } = queueOf({
      maxPendingBatches: 2
    })
    log('on the wire')
    log('outer', {
      job: {
        toJSON: () => {
          log('inner 1')
          log('inner 2')
          return 'done'
        }
      }
    })
    const flushed = queue.flush()
    await sendsOf(1)
    sends[0]?.succeed()
    await sendsOf(2)
    sends[1]?.succeed()
    await flushed
    expect(sends.map(send => send.messages)).toEqual([
      ['on the wire'],
      ['inner 1', 'inner 2']
    ])
    expect(lost).toEqual(['1 queue-full'])
  })
})

describe('after a backend was down', () => {
  test('a request carries all that waits again once one was delivered', async () => {
    const { log, queue, sends, sendsOf } = queueOf()
    log('fails')
    await sendsOf(1)
    const waiting = Array.from({ length: 30 }, (_, index) => `${index}`)
    for (const message of waiting) {
      log(message)
    }
    sends[0]?.fail(new Error('down'))
    await sendsOf(2)
    expect(sends[1]?.messages).toHaveLength(20)
    for (const message of waiting.slice(0, 20)) {
      log(message)
    }
    sends[1]?.succeed()
    await sendsOf(3)
    expect(sends[2]?.messages).toHaveLength(30)
    sends[2]?.succeed()
    await queue.close()
  })

  test('what was logged during a hold goes out as soon as a delivery ends it', async () => {
    const { log, queue, sends, sendsOf } = queueOf({ maxBatchSize: 2 })
    log('fails')
    const flushed = queue.flush().catch(() => {})
    await sendsOf(1)
    log('during the hold')
    sends[0]?.fail(Object.assign(new Error('429'), { retryAfterMs: 60_000 }))
    await flushed
    const second = queue.flush()
    await sendsOf(2)
    log('beside it')
    sends[1]?.succeed()
    await second
    await sendsOf(3)
    expect(sends[2]?.messages).toEqual(['beside it'])
    sends[2]?.succeed()
    await queue.close()
  })

  test('a log() that finds the queue full and a request slot free is sent', async () => {
    const { log, lost, queue, sends, sendsOf } = queueOf({
      maxPendingBatches: 1
    })
    log('fails')
    await sendsOf(1)
    sends[0]?.fail(Object.assign(new Error('429'), { retryAfterMs: 20 }))
    await waitFor(() => lost.length === 1)
    log('fills the queue')
    // Past the hold, before the timer that ends it can run.
    const holdEnds = performance.now() + 30
    while (performance.now() < holdEnds) {
      Math.random()
    }
    log('one more')
    await sendsOf(2)
    sends[1]?.succeed()
    await sendsOf(3)
    expect(sends[2]?.messages).toEqual(['one more'])
    sends[2]?.succeed()
    await queue.close()
    expect(lost).toEqual(['1 send-failed'])
  })
})

const exitListeners = (): number[] =>
  ['beforeExit', 'exit'].map(event => process.listenerCount(event))

test('any number of transports adds one listener of each kind to the process', () => {
  queueOf({ maxBatchSize: 50 }).log('first')
  const before = exitListeners()
  for (let index = 0; index < 20; index += 1) {
    queueOf({ maxBatchSize: 50 }).log('more')
  }
  expect(exitListeners()).toEqual(before)
})

/** Sends one entry through a transport whose `fetch` answers with `answer`. */
const failureOf = async (
  answer: () => Promise<Response> | Response
): Promise<string> => {
  globalThis.fetch = (async () => await answer()) as unknown as typeof fetch
  const transport = createHttpTransport({
    body: entries => JSON.stringify(entries),
    headers: {},
    name: 'test',
    options: { retries: 0 },
    url: 'https://ingest.example/v1'
  })
  transport.log('INFO', 'hello')
  return await transport
    .flush()
    .then(() => 'none')
    .catch((error: Error) => error.message)
}

describe('what a failed request says', () => {
  test('a timeout says so', async () => {
    const failure = await failureOf(() =>
      Promise.reject(new DOMException('timed out', 'TimeoutError'))
    )
    expect(failure).toBe(
      '[logixlysia] test transport: request failed (TimeoutError)'
    )
  })

  test('the body of a redirect is let go', async () => {
    let cancelled = false
    const failure = await failureOf(
      () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              cancelled = true
            }
          }),
          { headers: { location: 'https://elsewhere.example' }, status: 302 }
        )
    )
    expect(failure).toContain('HTTP 302, a redirect, which is not followed')
    expect(cancelled).toBe(true)
  })

  test('an error body that breaks off costs the preview, not the status', async () => {
    const { LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS: before } = process.env
    process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = '1'
    try {
      const failure = await failureOf(
        () =>
          new Response(
            new ReadableStream({
              pull: () => Promise.reject(new Error('connection reset'))
            }),
            { status: 500 }
          )
      )
      expect(failure).toBe('[logixlysia] test transport: HTTP 500')
    } finally {
      if (before === undefined) {
        delete process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS
      } else {
        process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = before
      }
    }
  })
})

/** The headers of the request that one entry through `transport` makes. */
const headersOf = async (transport: AdapterTransport): Promise<Headers> => {
  let sent = new Headers()
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    sent = new Headers(init?.headers)
    return Promise.resolve(new Response('{}'))
  }) as unknown as typeof fetch
  transport.log('INFO', 'hello')
  await transport.flush()
  return sent
}

describe('the headers of a request', () => {
  test('a URL with a password alone sends it', async () => {
    const headers = await headersOf(
      createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'test',
        options: {},
        url: 'https://:fake-key@ingest.example/v1'
      })
    )
    expect(headers.get('authorization')).toBe(`Basic ${btoa(':fake-key')}`)
  })

  test('a gzipped body names one encoding, whatever the options say', async () => {
    const headers = await headersOf(
      createOtlpTransport({
        compression: 'gzip',
        endpoint: 'https://otlp.example',
        headers: { 'content-encoding': 'identity' }
      })
    )
    expect(headers.get('content-encoding')).toBe('gzip')
  })
})
