import { describe, expect, mock, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import type { BatchTransportOptions } from '../../src/adapters/shared'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'
import { holdFetch, settlesWithin, stubFetch } from './helpers'

const FLUSH_INTERVAL_MS = 60_000
/** Generous: a call that stops waiting settles within a few microtasks. */
const SETTLES_MS = 1000
/** Lets the promise callbacks a response or an abort started run. */
const SETTLE_MS = 10
const MESSAGES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']

interface Dropped {
  count: number
  reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed'
}

const ok = (): Response => new Response('{}', { status: 200 })

const transportWith = (options: BatchTransportOptions) =>
  createHttpTransport({
    body: entries => JSON.stringify(entries.map(entry => entry.message)),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: FLUSH_INTERVAL_MS,
      onError: () => {},
      retries: 0,
      ...options
    },
    url: 'https://ingest.example/v1'
  })

/** Answers every request that reaches the held fetch until `work` settles. */
const answerUntil = async (
  fetch: ReturnType<typeof holdFetch>,
  work: Promise<unknown>,
  answered = 0
): Promise<void> => {
  if (await settlesWithin(work, SETTLE_MS)) {
    return
  }
  for (const request of fetch.requests.slice(answered)) {
    request.respond(ok())
  }
  return answerUntil(fetch, work, fetch.requests.length)
}

const delivered = (fetch: ReturnType<typeof holdFetch>): string[] =>
  fetch.requests.flatMap(request => JSON.parse(request.body) as string[])

describe('maxConcurrentRequests', () => {
  // Every request stays open until the test answers it, like a distant
  // backend: two entries fit in a request and two more may wait behind it.
  const burst = {
    maxBatchSize: 2,
    maxEntriesPerRequest: 2,
    maxPendingBatches: 1
  }

  test('one request at a time drops what does not fit behind it', async () => {
    const fetch = holdFetch()
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ ...burst, onDropped })
      for (const message of MESSAGES) {
        transport.log('INFO', message)
      }
      await sleep(SETTLE_MS)
      expect(fetch.requests).toHaveLength(1)

      await answerUntil(fetch, transport.flush())

      expect(delivered(fetch)).toEqual(['a', 'b', 'c', 'd'])
      expect(onDropped.mock.calls).toHaveLength(6)
      expect(onDropped.mock.calls[0]).toEqual([
        { count: 1, reason: 'queue-full' }
      ])
    } finally {
      fetch.restore()
    }
  })

  test('four requests at a time deliver the same burst whole', async () => {
    const fetch = holdFetch()
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({
        ...burst,
        maxConcurrentRequests: 4,
        onDropped
      })
      for (const message of MESSAGES) {
        transport.log('INFO', message)
      }
      await waitFor(() => fetch.requests.length === 4)
      await sleep(SETTLE_MS)
      expect(fetch.requests).toHaveLength(4)

      await answerUntil(fetch, transport.flush())

      expect(delivered(fetch)).toEqual(MESSAGES)
      expect(onDropped).not.toHaveBeenCalled()
    } finally {
      fetch.restore()
    }
  })

  test('flush() waits for an earlier request that ends after later ones', async () => {
    const fetch = holdFetch()
    try {
      const transport = transportWith({
        maxBatchSize: 2,
        maxConcurrentRequests: 4
      })
      for (const message of ['a', 'b', 'c', 'd', 'e', 'f']) {
        transport.log('INFO', message)
      }
      const flushing = transport.flush()
      transport.log('INFO', 'g')
      transport.log('INFO', 'h')
      await waitFor(() => fetch.requests.length === 4)
      for (const request of fetch.requests.slice(1)) {
        request.respond(ok())
      }

      expect(await settlesWithin(flushing, SETTLE_MS)).toBe(false)

      fetch.requests[0]?.respond(ok())
      expect(await settlesWithin(flushing, SETTLES_MS)).toBe(true)
    } finally {
      fetch.restore()
    }
  })

  test('close() waits for every request in flight', async () => {
    const fetch = holdFetch()
    try {
      const transport = transportWith({
        maxBatchSize: 2,
        maxConcurrentRequests: 4
      })
      for (const message of ['a', 'b', 'c', 'd', 'e', 'f']) {
        transport.log('INFO', message)
      }
      const closing = transport.close()
      await waitFor(() => fetch.requests.length === 3)
      fetch.requests[0]?.respond(ok())
      fetch.requests[2]?.respond(ok())

      expect(await settlesWithin(closing, SETTLE_MS)).toBe(false)

      fetch.requests[1]?.respond(ok())
      expect(await settlesWithin(closing, SETTLES_MS)).toBe(true)
      expect(delivered(fetch)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    } finally {
      fetch.restore()
    }
  })

  test('a close at its deadline gives up every request in flight in one report', async () => {
    const fetch = holdFetch()
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({
        maxBatchSize: 2,
        maxConcurrentRequests: 4,
        onDropped
      })
      for (const message of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
        transport.log('INFO', message)
      }
      const deadline = new AbortController()
      const closing = transport.close({ signal: deadline.signal })
      await waitFor(() => fetch.requests.length === 4)
      deadline.abort()

      await expect(closing).rejects.toThrow(
        '[logixlysia] Test transport: close gave up on 7 entries at its deadline'
      )
      expect(fetch.requests.every(request => request.signal.aborted)).toBe(true)
      await sleep(SETTLE_MS)
      expect(onDropped.mock.calls).toEqual([[{ count: 7, reason: 'closed' }]])
    } finally {
      fetch.restore()
    }
  })

  test('a failed request reports its own entries and fails the flush that started it', async () => {
    const fetch = holdFetch()
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({
        maxConcurrentRequests: 4,
        maxEntriesPerRequest: 1,
        onDropped
      })
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')
      transport.log('INFO', 'c')
      const flushing = transport.flush()
      await waitFor(() => fetch.requests.length === 3)
      fetch.requests[1]?.respond(new Response('', { status: 400 }))

      expect(await settlesWithin(flushing, SETTLE_MS)).toBe(false)

      fetch.requests[0]?.respond(ok())
      fetch.requests[2]?.respond(ok())
      await expect(flushing).rejects.toThrow('HTTP 400')
      expect(onDropped.mock.calls).toEqual([
        [{ count: 1, reason: 'send-failed' }]
      ])
    } finally {
      fetch.restore()
    }
  })

  test('flush() sends only what was logged before it', async () => {
    const fetch = holdFetch()
    try {
      const transport = transportWith({
        maxBatchSize: 20,
        maxConcurrentRequests: 2,
        maxEntriesPerRequest: 1
      })
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')
      const flushing = transport.flush()
      await sleep(SETTLE_MS)
      transport.log('INFO', 'late')
      fetch.requests[0]?.respond(ok())
      await sleep(SETTLE_MS)
      for (const request of fetch.requests.slice(1)) {
        request.respond(ok())
      }

      expect(await settlesWithin(flushing, SETTLES_MS)).toBe(true)
      await flushing
      expect(delivered(fetch)).toEqual(['a', 'b'])
      // 'late' would otherwise go out on the interval timer a minute later,
      // into whatever fetch a later test stubbed.
      await transport.close({ signal: AbortSignal.abort() }).catch(() => {})
    } finally {
      fetch.restore()
    }
  })

  test('accepts 1 to 16 and rejects anything else', () => {
    const stub = stubFetch()
    try {
      for (const value of [1, 16]) {
        expect(() =>
          transportWith({ maxConcurrentRequests: value })
        ).not.toThrow()
      }
      for (const value of [0, 17, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => transportWith({ maxConcurrentRequests: value })).toThrow(
          `[logixlysia] Test transport: maxConcurrentRequests must be an integer from 1 to 16, got ${value}`
        )
      }
    } finally {
      stub.restore()
    }
  })
})
