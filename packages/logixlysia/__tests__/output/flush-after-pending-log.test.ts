import { afterEach, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options, SinkErrorContext } from '../../src/interfaces'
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
  // A log() left pending would hold every later flush in this process.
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

test('a flush with nothing pending calls flush() once', async () => {
  const slow = slowTransport()
  const options: Options = {
    config: { ...baseConfig, transports: [slow.transport] }
  }

  await flushLogixlysia(options)

  expect(slow.flushCalls()).toBe(1)
})

test('a log() that never settles does not hold the flush past its deadline', async () => {
  const slow = slowTransport()
  const options: Options = {
    config: {
      ...baseConfig,
      onError: () => {},
      transports: [slow.transport]
    }
  }
  await logOneLine(options)

  const flushing = flushLogixlysia(options, { timeoutMs: DEADLINE_MS })

  expect(await settlesWithin(flushing, SETTLES_MS)).toBe(true)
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
