import { afterEach, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options, SinkErrorContext } from '../../src/interfaces'
import { sleep } from '../_helpers/sleep'
import { settlesWithin } from '../adapters/helpers'

const DEADLINE_MS = 50
/** Generous: a flush bounded by a 50 ms deadline settles long before this. */
const SETTLES_MS = 2000

const baseConfig = {
  disableFileLogging: true,
  disableInternalLogger: true,
  showStartupMessage: false
} as const

const releases: (() => void)[] = []

afterEach(() => {
  // Release pending writes even when an assertion fails.
  for (const release of releases.splice(0)) {
    release()
  }
})

/** A transport whose log() buffers its entry only after `gate` opens. */
const slowTransport = () => {
  const buffered: string[] = []
  const sent: string[] = []
  const gate: PromiseWithResolvers<void> = Promise.withResolvers()
  releases.push(() => gate.resolve())
  let flushCalls = 0
  return {
    buffered,
    flushCalls: () => flushCalls,
    release: () => gate.resolve(),
    sent,
    transport: {
      flush: () => {
        flushCalls += 1
        sent.push(...buffered.splice(0))
      },
      log: async (_level: string, message: string) => {
        await gate.promise
        buffered.push(message)
      }
    }
  }
}

const logOneLine = async (options: Options): Promise<void> => {
  // The request line is the one entry the transport receives.
  const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
  const response = await app.handle(new Request('http://localhost/'))
  await response.text()
}

test('a flush sends what a transport buffered after its pending log() settled', async () => {
  const slow = slowTransport()
  const options: Options = {
    config: { ...baseConfig, transports: [slow.transport] }
  }
  await logOneLine(options)

  const flushing = flushLogixlysia(options)
  slow.release()
  await flushing

  expect(slow.buffered).toEqual([])
  expect(slow.sent).toHaveLength(1)
  expect(slow.flushCalls()).toBeLessThanOrEqual(2)
})

test('a flush does not wait for a pending log() on an unrelated transport', async () => {
  const slow = slowTransport()
  await logOneLine({ config: { ...baseConfig, transports: [slow.transport] } })

  const onError = mock((_context: SinkErrorContext) => {})
  const flush = mock(() => {})
  const options: Options = {
    config: { ...baseConfig, onError, transports: [{ flush, log: () => {} }] }
  }
  await flushLogixlysia(options, { timeoutMs: DEADLINE_MS })

  expect(flush).toHaveBeenCalledTimes(1)
  expect(onError).not.toHaveBeenCalled()
})

test('a flush with nothing pending calls flush() once', async () => {
  const slow = slowTransport()
  const options: Options = {
    config: { ...baseConfig, transports: [slow.transport] }
  }

  await flushLogixlysia(options)

  expect(slow.flushCalls()).toBe(1)
})

test('two transports that returned the same promise are each flushed once after it settled', async () => {
  const settled = Promise.resolve()
  const flushes = [mock(() => {}), mock(() => {})]
  const options: Options = {
    config: {
      ...baseConfig,
      transports: flushes.map(flush => ({ flush, log: () => settled }))
    }
  }
  await logOneLine(options)
  await sleep(0)

  await flushLogixlysia(options)

  expect(flushes.map(flush => flush.mock.calls.length)).toEqual([1, 1])
})

test('a flush waits for a shared transport only until its deadline', async () => {
  const slow = slowTransport()
  await logOneLine({ config: { ...baseConfig, transports: [slow.transport] } })

  const onError = mock((_context: SinkErrorContext) => {})
  const options: Options = {
    config: { ...baseConfig, onError, transports: [slow.transport] }
  }
  const flushing = flushLogixlysia(options, { timeoutMs: DEADLINE_MS })

  expect(await settlesWithin(flushing, SETTLES_MS)).toBe(true)
  expect(onError.mock.calls.map(([context]) => context.sink)).toEqual([
    'shutdown'
  ])
  expect(slow.flushCalls()).toBe(1)
})

test('a flush calls flush() a second time only on the transport that was still logging', async () => {
  const slow = slowTransport()
  let syncFlushCalls = 0
  const sync = {
    flush: () => {
      syncFlushCalls += 1
    },
    log: () => {}
  }
  const options: Options = {
    config: { ...baseConfig, transports: [slow.transport, sync] }
  }
  await logOneLine(options)

  const flushing = flushLogixlysia(options)
  slow.release()
  await flushing

  expect(slow.sent).toHaveLength(1)
  expect(slow.flushCalls()).toBeLessThanOrEqual(2)
  expect(syncFlushCalls).toBe(1)
})

test('a failing flush() with nothing pending reports once while a sibling log() is pending', async () => {
  const slow = slowTransport()
  const onError = mock((_context: SinkErrorContext) => {})
  const failing = {
    flush: () => Promise.reject(new Error('flush failed')),
    log: () => {}
  }
  const options: Options = {
    config: { ...baseConfig, onError, transports: [slow.transport, failing] }
  }
  await logOneLine(options)

  const flushing = flushLogixlysia(options)
  slow.release()
  await flushing

  const flushFailures = onError.mock.calls.filter(
    ([context]) => (context.error as Error).message === 'flush failed'
  )
  expect(flushFailures).toHaveLength(1)
})
