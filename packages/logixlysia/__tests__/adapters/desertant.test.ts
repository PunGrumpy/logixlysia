import { describe, expect, setSystemTime, test } from 'bun:test'
import type {
  NeuralCallOptions,
  NeuralRedactionOptions,
  NeuralRedactor
} from '../../src/desertant'
import { withRedaction } from '../../src/desertant'
import { createHttpTransport } from '../../src/http'
import type { LogDetails, LogLevel, Transport } from '../../src/interfaces'
import { normalizeLoggedError } from '../../src/utils/error'
import { stringifyForLog } from '../../src/utils/json'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'
import { stubFetch } from './helpers'

interface Recorded {
  level: LogLevel
  message: string
  meta?: Record<string, unknown>
}

const createSink = (): { flushed: number; records: Recorded[] } & Transport => {
  const records: Recorded[] = []
  return {
    flushed: 0,
    log: (level, message, meta) => {
      records.push({ level, message, meta })
    },
    records
  }
}

const createRejectingSink = (): Transport => ({
  log: () => Promise.reject(new Error('collector unavailable'))
})

/** A model that rejects its first call with `error` and passes text through after. */
const createFailOnceTransport = (
  error: unknown
): {
  sink: ReturnType<typeof createSink>
  transport: ReturnType<typeof withRedaction>
} => {
  const sink = createSink()
  let failed = false
  const transport = withRedaction(sink, {
    redaction: (text: string) => {
      if (failed) {
        return Promise.resolve({ redactedText: text })
      }
      failed = true
      return Promise.reject(error)
    }
  })
  return { sink, transport }
}

const PAST_REPORT_INTERVAL_MS = 6000
const STDERR_LINE_PATTERN = /^\[logixlysia\] /u
const SECRET_MARKER = 'SECRET-EMAIL'

const createSecretError = (): Error =>
  Object.assign(
    new Error(`request failed for ${SECRET_MARKER}`, {
      cause: new Error(`body held ${SECRET_MARKER}`)
    }),
    { body: `{"email":"${SECRET_MARKER}"}` }
  )

const stderrLines = (calls: unknown[][]): string[] =>
  calls.map(call => {
    expect(call).toEqual([expect.stringMatching(STDERR_LINE_PATTERN)])
    return String(call[0])
  })

const printedText = (calls: unknown[][]): string[] =>
  calls.flat().flatMap(argument => [String(argument), Bun.inspect(argument)])

const metaOf = (records: Recorded[], index = 0): Record<string, unknown> => {
  const meta = records[index]?.meta
  if (meta === undefined) {
    throw new Error(`no meta recorded at index ${index}`)
  }
  return meta
}

const NAME_PATTERN = /Anna Müller/gu

const createStubRedactor = (
  overrides: Partial<NeuralRedactor> = {}
): {
  calls: { options?: NeuralCallOptions; text: string }[]
} & NeuralRedactor => {
  const calls: { options?: NeuralCallOptions; text: string }[] = []
  return {
    calls,
    redaction: (text: string, options?: NeuralCallOptions) => {
      calls.push({ options, text })
      return Promise.resolve({
        redactedText: text.replaceAll(NAME_PATTERN, '[GIVEN_NAME_1]')
      })
    },
    ...overrides
  }
}

const createReplaceAllRedactor = (): NeuralRedactor => ({
  redaction: () => Promise.resolve({ redactedText: '<redacted>' })
})

const createDeepErrorMeta = (): Record<string, unknown> => {
  const error = new Error('top', {
    cause: new Error('c1', {
      cause: new Error('c2', {
        cause: new Error('c3 holds jane@example.com')
      })
    })
  })
  return {
    context: { a: { b: { c: { note: 'call 555-0100' } } } },
    error: normalizeLoggedError(error, true)
  }
}

const PENDING = Symbol('pending')
const SETTLE_WINDOW_MS = 10

const settlesWithin = async (
  promise: Promise<unknown>,
  ms: number
): Promise<boolean> => {
  const outcome = await Promise.race([
    promise.then(() => 'settled' as const),
    sleep(ms).then(() => PENDING)
  ])
  return outcome !== PENDING
}

const createDeferredTransport = (): {
  calls: string[]
  rejectAt: (index: number, error: Error) => void
  releaseAll: () => void
} & Transport => {
  const calls: string[] = []
  const deferred: PromiseWithResolvers<void>[] = []
  return {
    calls,
    log: (_level, message) => {
      calls.push(message)
      const entry: PromiseWithResolvers<void> = Promise.withResolvers()
      deferred.push(entry)
      return entry.promise
    },
    rejectAt: (index, error) => {
      deferred[index]?.reject(error)
    },
    releaseAll: () => {
      for (const entry of deferred) {
        entry.resolve()
      }
    }
  }
}

const createFlushOnlyTransport = () => {
  const order: string[] = []
  const sent: PromiseWithResolvers<void> = Promise.withResolvers()
  const sink: Transport = {
    flush: () => {
      order.push('flush')
      sent.resolve()
    },
    log: async () => {
      await sent.promise
      order.push('delivered')
    }
  }
  return { order, sink }
}

describe('logixlysia/desertant', () => {
  test('redacts the message before the transport sees it', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'GET /users - Anna Müller')
    await transport.flush()

    expect(sink.records).toHaveLength(1)
    expect(sink.records[0]?.message).toBe('GET /users - [GIVEN_NAME_1]')
  })

  test('close() delivers the queued records, then closes the wrapped transport once', async () => {
    const order: string[] = []
    const records: Recorded[] = []
    const sink: Transport = {
      close: () => {
        order.push('close')
      },
      log: (level, message, meta) => {
        order.push('log')
        records.push({ level, message, meta })
      }
    }
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'GET /users - Anna Müller')
    await transport.close()

    expect(records).toHaveLength(1)
    expect(records[0]?.message).toBe('GET /users - [GIVEN_NAME_1]')
    expect(order).toEqual(['log', 'close'])
  })

  test('records logged after close() are dropped', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    const transport = withRedaction(sink, createStubRedactor(), {
      onError: error => {
        errors.push(error)
      }
    })

    transport.log('INFO', 'early')
    await transport.close()
    transport.log('INFO', 'late')
    await transport.flush()

    expect(sink.records).toHaveLength(1)
    expect(sink.records[0]?.message).toBe('early')
    expect(errors).toHaveLength(0)
  })

  test('close() works for a wrapped transport without close', async () => {
    const transport = withRedaction(createSink(), createStubRedactor())

    await expect(transport.close()).resolves.toBeUndefined()
  })

  test('redacts strings nested in meta, arrays included', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'ok', {
      context: { notes: ['seen by Anna Müller'], status: 200 },
      user: 'Anna Müller'
    })
    await transport.flush()

    const meta = sink.records[0]?.meta as {
      context: { notes: string[]; status: number }
      user: string
    }
    expect(meta.user).toBe('[GIVEN_NAME_1]')
    expect(meta.context.notes[0]).toBe('seen by [GIVEN_NAME_1]')
    expect(meta.context.status).toBe(200)
  })

  test('leaves meta untouched when includeMeta is off', async () => {
    const sink = createSink()
    const meta = { user: 'Anna Müller' }
    const transport = withRedaction(sink, createStubRedactor(), {
      includeMeta: false
    })

    transport.log('INFO', 'ok', meta)
    await transport.flush()

    expect(sink.records[0]?.meta).toBe(meta)
  })

  test('does not mutate the caller’s meta object', async () => {
    const sink = createSink()
    const meta = { user: 'Anna Müller' }
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'ok', meta)
    await transport.flush()

    expect(meta.user).toBe('Anna Müller')
  })

  test('redacts an Error, its cause and own fields without touching the original', async () => {
    const sink = createSink()
    const originalCause = new Error('Anna Müller caused it')
    const original = Object.assign(
      new Error('Anna Müller not found', { cause: originalCause }),
      { requestedBy: 'Anna Müller' }
    )
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('ERROR', 'failed', { error: original })
    await transport.flush()

    const { error } = metaOf(sink.records) as {
      error: Error & { cause: Error; requestedBy: string }
    }
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('[GIVEN_NAME_1] not found')
    expect(error.cause.message).toBe('[GIVEN_NAME_1] caused it')
    expect(error.requestedBy).toBe('[GIVEN_NAME_1]')
    expect(original.message).toBe('Anna Müller not found')
    expect(originalCause.message).toBe('Anna Müller caused it')
    expect(original.requestedBy).toBe('Anna Müller')
  })

  test('redacts the non-enumerable errors owned by an AggregateError', async () => {
    const sink = createSink()
    const original = new AggregateError(
      [new Error('Anna Müller failed'), 'Anna Müller input'],
      'Anna Müller aggregate'
    )
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('ERROR', 'failed', { error: original })
    await transport.flush()

    const { error } = metaOf(sink.records) as { error: AggregateError }
    expect(error).toBeInstanceOf(AggregateError)
    expect(error.message).toBe('[GIVEN_NAME_1] aggregate')
    expect((error.errors[0] as Error).message).toBe('[GIVEN_NAME_1] failed')
    expect(error.errors[1]).toBe('[GIVEN_NAME_1] input')
    expect((original.errors[0] as Error).message).toBe('Anna Müller failed')
  })

  test('redacts a DOMException, whose name and message are prototype getters', async () => {
    const sink = createSink()
    const reported: unknown[] = []
    const original = new DOMException('Anna Müller timed out', 'TimeoutError')
    const transport = withRedaction(sink, createStubRedactor(), {
      onError: error => reported.push(error)
    })

    transport.log('ERROR', 'upstream call failed', { error: original })
    await transport.flush()

    expect(reported).toEqual([])
    const { error } = metaOf(sink.records) as { error: DOMException }
    expect(error).toBeInstanceOf(DOMException)
    expect(error.name).toBe('TimeoutError')
    expect(error.message).toBe('[GIVEN_NAME_1] timed out')
    expect(error.code).toBe(original.code)
    expect(original.message).toBe('Anna Müller timed out')
  })

  test('passes a Date through by reference', async () => {
    const sink = createSink()
    const at = new Date('2026-01-01T00:00:00.000Z')
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'ok', { at })
    await transport.flush()

    expect((metaOf(sink.records) as { at: Date }).at).toBe(at)
  })

  test('stops walking meta at maxDepth', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, createStubRedactor(), { maxDepth: 1 })

    transport.log('INFO', 'ok', { a: { b: 'Anna Müller' } })
    await transport.flush()

    const meta = sink.records[0]?.meta as { a: { b: string } }
    expect(meta.a.b).toBe('Anna Müller')
  })

  test('the default depth covers an error with three causes', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, createReplaceAllRedactor())

    transport.log('ERROR', 'failed', createDeepErrorMeta())
    await transport.flush()

    const delivered = JSON.stringify(metaOf(sink.records))
    expect(delivered).not.toContain('jane@example.com')
    expect(delivered).not.toContain('555-0100')
  })

  test('an explicit maxDepth still limits the walk', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, createReplaceAllRedactor(), {
      maxDepth: 4
    })

    transport.log('ERROR', 'failed', createDeepErrorMeta())
    await transport.flush()

    expect(JSON.stringify(metaOf(sink.records))).toContain('jane@example.com')
  })

  test('survives a circular meta graph', async () => {
    const sink = createSink()
    const meta: Record<string, unknown> = { user: 'Anna Müller' }
    meta.self = meta
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'ok', meta)
    await transport.flush()

    const redacted = sink.records[0]?.meta as { self: unknown; user: string }
    expect(redacted.user).toBe('[GIVEN_NAME_1]')
    expect(redacted.self).toBe('[Circular]')
  })

  test('redacts repeated references in separate sibling branches', async () => {
    const sink = createSink()
    const shared = { user: 'Anna Müller' }
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'ok', { left: shared, right: shared })
    await transport.flush()

    const redacted = metaOf(sink.records) as {
      left: { user: string }
      right: { user: string }
    }
    expect(redacted.left.user).toBe('[GIVEN_NAME_1]')
    expect(redacted.right.user).toBe('[GIVEN_NAME_1]')
  })

  test('delivers records in the order they were logged', async () => {
    const sink = createSink()
    let delay = 30
    const slowFirst: NeuralRedactor = {
      redaction: (text: string) => {
        const ms = delay
        delay = 0
        const { promise, resolve } = Promise.withResolvers<{
          redactedText: string
        }>()
        setTimeout(() => resolve({ redactedText: text }), ms)
        return promise
      }
    }
    const transport = withRedaction(sink, slowFirst)

    transport.log('INFO', 'first')
    transport.log('INFO', 'second')
    await transport.flush()

    expect(sink.records.map(record => record.message)).toEqual([
      'first',
      'second'
    ])
  })

  test('drops the record and reports when redaction fails', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    const transport = withRedaction(
      sink,
      { redaction: () => Promise.reject(new Error('model unavailable')) },
      { onError: error => errors.push(error) }
    )

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(sink.records).toHaveLength(0)
    expect((errors[0] as Error).message).toBe('model unavailable')
  })

  test('forwards the raw record when onFailure is forward', async () => {
    const sink = createSink()
    const transport = withRedaction(
      sink,
      { redaction: () => Promise.reject(new Error('model unavailable')) },
      { onFailure: 'forward' }
    )

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(sink.records[0]?.message).toBe('Anna Müller')
  })

  test('the wrapped transport receives the time a record was logged, not when redaction finished', async () => {
    const received: { calledAt: number; time?: Date }[] = []
    const transport = withRedaction(
      {
        log: (_level, _message, _meta, details?: LogDetails) => {
          received.push({ calledAt: Date.now(), time: details?.time })
        }
      },
      {
        redaction: async text => {
          await sleep(40)
          return { redactedText: text }
        }
      }
    )
    const original = '2020-01-02T03:04:05.000Z'
    const time = new Date(original)

    transport.log('INFO', 'no time given')
    transport.log('INFO', 'time given', undefined, { time })
    time.setTime(0)
    const before = Date.now()
    transport.log('INFO', 'invalid time', undefined, {
      time: new Date(Number.NaN)
    })
    const after = Date.now()
    await transport.flush()

    const [unstamped, stamped, invalid] = received
    expect(unstamped?.time).toBeInstanceOf(Date)
    expect(
      (unstamped?.calledAt ?? 0) - (unstamped?.time?.getTime() ?? 0)
    ).toBeGreaterThanOrEqual(30)
    expect(stamped?.time).toEqual(new Date(original))
    expect(invalid?.time?.getTime()).toBeGreaterThanOrEqual(before)
    expect(invalid?.time?.getTime()).toBeLessThanOrEqual(after)
  })

  test('a forwarded record keeps the time it was logged', async () => {
    const times: (Date | undefined)[] = []
    const transport = withRedaction(
      {
        log: (_level, _message, _meta, details?: LogDetails) => {
          times.push(details?.time)
        }
      },
      { redaction: () => Promise.reject(new Error('model unavailable')) },
      { onError: () => {}, onFailure: 'forward' }
    )
    const original = '2020-01-02T03:04:05.000Z'
    const time = new Date(original)

    transport.log('INFO', 'Anna Müller', undefined, { time })
    time.setTime(0)
    await transport.flush()

    expect(times).toEqual([new Date(original)])
  })

  test('reports delivery failures without retrying unredacted data', async () => {
    const attempts: Recorded[] = []
    const errors: unknown[] = []
    const recoveringTransport: Transport = {
      log: (level, message, meta) => {
        attempts.push({ level, message, meta })
        if (attempts.length === 1) {
          return Promise.reject(new Error('transport unavailable'))
        }
      }
    }
    const transport = withRedaction(recoveringTransport, createStubRedactor(), {
      onError: error => errors.push(error),
      onFailure: 'forward'
    })

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(attempts.map(attempt => attempt.message)).toEqual(['[GIVEN_NAME_1]'])
    expect((errors[0] as Error).message).toBe('transport unavailable')
  })

  test('drops rather than queues without bound past maxQueue', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    const transport = withRedaction(sink, createStubRedactor(), {
      maxQueue: 1,
      onError: error => errors.push(error)
    })

    transport.log('INFO', 'first')
    transport.log('INFO', 'second')
    await transport.flush()

    expect(sink.records).toHaveLength(1)
    expect((errors[0] as Error).message).toContain('record dropped')
  })

  test('reports a record logged after close() through onDropped', async () => {
    const dropped: unknown[] = []
    const transport = withRedaction(createSink(), createStubRedactor(), {
      onDropped: info => dropped.push(info)
    })

    await transport.close()
    transport.log('INFO', 'late')

    expect(dropped).toEqual([{ count: 1, reason: 'closed' }])
  })

  test('reports a record past maxQueue through onDropped', async () => {
    const dropped: unknown[] = []
    const transport = withRedaction(createSink(), createStubRedactor(), {
      maxQueue: 1,
      onDropped: info => dropped.push(info)
    })

    transport.log('INFO', 'first')
    transport.log('INFO', 'second')
    await transport.flush()

    expect(dropped).toEqual([{ count: 1, reason: 'queue-full' }])
  })

  test('reports a record the model rejected through onDropped', async () => {
    const dropped: unknown[] = []
    const transport = withRedaction(
      createSink(),
      { redaction: () => Promise.reject(new Error('model unavailable')) },
      { onDropped: info => dropped.push(info) }
    )

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(dropped).toEqual([{ count: 1, reason: 'redaction-failed' }])
  })

  test('does not report a forwarded record through onDropped', async () => {
    const dropped: unknown[] = []
    const sink = createSink()
    const transport = withRedaction(
      sink,
      { redaction: () => Promise.reject(new Error('model unavailable')) },
      { onDropped: info => dropped.push(info), onFailure: 'forward' }
    )

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(sink.records).toHaveLength(1)
    expect(dropped).toHaveLength(0)
  })

  test('loads the model once, lazily, from a loader function', async () => {
    const sink = createSink()
    const redactor = createStubRedactor()
    let loads = 0
    const transport = withRedaction(sink, () => {
      loads += 1
      return Promise.resolve(redactor)
    })

    expect(loads).toBe(0)
    transport.log('INFO', 'Anna Müller')
    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(loads).toBe(1)
    expect(sink.records).toHaveLength(2)
  })

  test('calls a loader that throws synchronously only once', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    let loads = 0
    const transport = withRedaction(
      sink,
      () => {
        loads += 1
        throw new Error('no model')
      },
      { onError: error => errors.push(error) }
    )

    transport.log('INFO', 'Anna Müller')
    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(loads).toBe(1)
    expect(sink.records).toHaveLength(0)
    expect(errors).toHaveLength(2)
    expect((errors[0] as Error).message).toBe('no model')
  })

  test('reports a failed load without forwarding the record', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    const transport = withRedaction(
      sink,
      () => Promise.reject(new Error('download failed')),
      { onError: error => errors.push(error) }
    )

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(sink.records).toHaveLength(0)
    expect((errors[0] as Error).message).toBe('download failed')
  })

  test('writes a failed load to stderr as one line without the error', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(createSink(), () =>
        Promise.reject(new TypeError('download failed'))
      )

      transport.log('ERROR', 'boom')
      await transport.flush()

      expect(console.spies.error.mock.calls).toEqual([
        [
          '[logixlysia] redaction transport: the model failed to load and is not retried, so every record is dropped for the life of this transport (TypeError); pass onError to receive the full error'
        ]
      ])
    } finally {
      console.restore()
    }
  })

  test('names the code of a failed load, and says forwarded records go out unredacted', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(
        createSink(),
        () =>
          Promise.reject(
            Object.assign(new Error('cannot find /models/jane@example.com'), {
              code: 'ERR_MODULE_NOT_FOUND'
            })
          ),
        { onFailure: 'forward' }
      )

      transport.log('ERROR', 'boom')
      await transport.flush()

      expect(console.spies.error.mock.calls).toEqual([
        [
          '[logixlysia] redaction transport: the model failed to load and is not retried, so every record is forwarded unredacted for the life of this transport (Error, code ERR_MODULE_NOT_FOUND); pass onError to receive the full error'
        ]
      ])
    } finally {
      console.restore()
    }
  })

  test('leaves a code that is not a short identifier off stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(createSink(), () =>
        Promise.reject(
          Object.assign(new Error('download failed'), {
            code: 'jane@example.com'
          })
        )
      )

      transport.log('ERROR', 'boom')
      await transport.flush()

      const [line] = stderrLines(console.spies.error.mock.calls)
      expect(line).toEndWith('(Error); pass onError to receive the full error')
      expect(line).not.toContain('example.com')
    } finally {
      console.restore()
    }
  })

  test('a failed record does not report a failed load', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(createSink(), {
        redaction: () => Promise.reject(new RangeError('model unavailable'))
      })

      transport.log('ERROR', 'boom')
      await transport.flush()

      expect(console.spies.error.mock.calls).toEqual([
        [
          '[logixlysia] redaction transport: the model failed to redact a record (RangeError); pass onError to receive the full error'
        ]
      ])
    } finally {
      console.restore()
    }
  })

  test('prints a multi-line error name as the generic name', async () => {
    const console = spyConsole(['error'])
    try {
      const error = new Error('model unavailable')
      error.name = 'Error\ncontact jane@example.com'
      const { sink, transport } = createFailOnceTransport(error)

      transport.log('INFO', 'first')
      transport.log('INFO', 'second')
      await transport.flush()

      const [line] = stderrLines(console.spies.error.mock.calls)
      expect(line).not.toContain('\n')
      expect(line).not.toContain('jane@example.com')
      expect(line).toContain('(Error)')
      expect(sink.records.map(record => record.message)).toEqual(['second'])
    } finally {
      console.restore()
    }
  })

  test('an error named by a symbol does not stop later records', async () => {
    const console = spyConsole(['error'])
    try {
      const error = new Error('model unavailable')
      Object.defineProperty(error, 'name', { value: Symbol('secret') })
      const { sink, transport } = createFailOnceTransport(error)

      transport.log('INFO', 'first')
      transport.log('INFO', 'second')
      await transport.flush()

      expect(stderrLines(console.spies.error.mock.calls)).toEqual([
        expect.stringContaining('(Error)')
      ])
      expect(sink.records.map(record => record.message)).toEqual(['second'])
    } finally {
      console.restore()
    }
  })

  test('an error whose name throws does not stop later records', async () => {
    const console = spyConsole(['error'])
    try {
      const error = new Error('model unavailable')
      Object.defineProperty(error, 'name', {
        get: () => {
          throw new Error('name unavailable')
        }
      })
      const { sink, transport } = createFailOnceTransport(error)

      transport.log('INFO', 'first')
      transport.log('INFO', 'second')
      await transport.flush()

      expect(stderrLines(console.spies.error.mock.calls)).toEqual([
        expect.stringContaining('(Error)')
      ])
      expect(sink.records.map(record => record.message)).toEqual(['second'])
    } finally {
      console.restore()
    }
  })

  test('a stderr that throws does not stop later records', async () => {
    const console = spyConsole(['error'])
    console.spies.error.mockImplementation(() => {
      throw new Error('stderr closed')
    })
    try {
      const { sink, transport } = createFailOnceTransport(
        new Error('model unavailable')
      )

      transport.log('INFO', 'first')
      transport.log('INFO', 'second')
      await transport.flush()

      expect(console.spies.error).toHaveBeenCalledTimes(1)
      expect(sink.records.map(record => record.message)).toEqual(['second'])
    } finally {
      console.restore()
    }
  })

  test('writes each kind of failure to stderr at most once every five seconds', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(createSink(), () =>
        Promise.reject(new Error('download failed'))
      )

      for (let index = 0; index < 50; index += 1) {
        transport.log('ERROR', `boom ${index}`)
      }
      await transport.flush()
      expect(console.spies.error).toHaveBeenCalledTimes(1)

      setSystemTime(new Date(Date.now() + PAST_REPORT_INTERVAL_MS))
      transport.log('ERROR', 'boom again')
      await transport.flush()
      expect(console.spies.error).toHaveBeenCalledTimes(2)
    } finally {
      setSystemTime()
      console.restore()
    }
  })

  test('a full queue does not hide a failed delivery on stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(
        createRejectingSink(),
        createStubRedactor(),
        {
          maxQueue: 1
        }
      )
      const logBurst = async (): Promise<void> => {
        for (let index = 0; index < 5; index += 1) {
          transport.log('INFO', `burst ${index}`)
        }
        await transport.flush()
      }

      await logBurst()
      setSystemTime(new Date(Date.now() + PAST_REPORT_INTERVAL_MS))
      await logBurst()

      expect(stderrLines(console.spies.error.mock.calls)).toEqual([
        expect.stringContaining('awaiting redaction'),
        expect.stringContaining('failed to deliver'),
        expect.stringContaining('awaiting redaction'),
        expect.stringContaining('failed to deliver')
      ])
    } finally {
      setSystemTime()
      console.restore()
    }
  })

  test('a failed redaction does not hide a failed delivery on stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(
        createRejectingSink(),
        { redaction: () => Promise.reject(new Error('model unavailable')) },
        { onFailure: 'forward' }
      )

      for (let index = 0; index < 3; index += 1) {
        transport.log('INFO', `record ${index}`)
      }
      await transport.flush()

      expect(stderrLines(console.spies.error.mock.calls)).toEqual([
        expect.stringContaining('redact a record'),
        expect.stringContaining('failed to deliver')
      ])
    } finally {
      console.restore()
    }
  })

  test('keeps the content of a redactor error off stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(createSink(), {
        redaction: () => Promise.reject(createSecretError())
      })

      transport.log('INFO', `contact ${SECRET_MARKER}`)
      await transport.flush()

      expect(console.spies.error).toHaveBeenCalledTimes(1)
      for (const text of printedText(console.spies.error.mock.calls)) {
        expect(text).not.toContain(SECRET_MARKER)
      }
    } finally {
      console.restore()
    }
  })

  test('keeps the content of a forwarded delivery error off stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const transport = withRedaction(
        {
          log: () => Promise.reject(createSecretError())
        },
        { redaction: () => Promise.reject(new Error('model unavailable')) },
        { onFailure: 'forward' }
      )

      transport.log('INFO', `contact ${SECRET_MARKER}`)
      await transport.flush()

      expect(console.spies.error).toHaveBeenCalledTimes(2)
      for (const text of printedText(console.spies.error.mock.calls)) {
        expect(text).not.toContain(SECRET_MARKER)
      }
    } finally {
      console.restore()
    }
  })

  test('onError still receives every failure and nothing goes to stderr', async () => {
    const console = spyConsole(['error'])
    try {
      const errors: unknown[] = []
      const failure = new Error('download failed')
      const transport = withRedaction(
        createSink(),
        () => Promise.reject(failure),
        { onError: error => errors.push(error) }
      )

      for (let index = 0; index < 3; index += 1) {
        transport.log('ERROR', `boom ${index}`)
      }
      await transport.flush()

      expect(errors).toHaveLength(3)
      for (const error of errors) {
        expect(error).toBe(failure)
      }
      expect(console.spies.error).not.toHaveBeenCalled()
    } finally {
      console.restore()
    }
  })

  test('passes labels, confidence and the call group to the model', async () => {
    const sink = createSink()
    const redactor = createStubRedactor({
      withCallGroup: body => body('group-1')
    })
    const transport = withRedaction(sink, redactor, {
      labels: ['EMAIL', 'PHONE'],
      minimumConfidence: 0.9
    })

    transport.log('INFO', 'ok', { user: 'Anna Müller' })
    await transport.flush()

    expect(redactor.calls).toHaveLength(2)
    for (const call of redactor.calls) {
      expect(call.options?.group).toBe('group-1')
      expect(call.options?.minimumConfidence).toBe(0.9)
      expect([...(call.options?.labels ?? [])]).toEqual(['EMAIL', 'PHONE'])
    }
  })

  test('flush drains the queue and then flushes the wrapped transport', async () => {
    const flushOrder: string[] = []
    const inner = {
      flush: () => {
        flushOrder.push('inner-flush')
        return Promise.resolve()
      },
      log: () => {
        flushOrder.push('log')
      }
    }
    const transport = withRedaction(inner, createStubRedactor())

    transport.log('INFO', 'Anna Müller')
    await transport.flush()

    expect(flushOrder).toEqual(['log', 'inner-flush'])
  })

  test("does not wait for the wrapped transport's delivery promise between records", async () => {
    const inner = createDeferredTransport()
    const transport = withRedaction(inner, createStubRedactor())

    transport.log('INFO', 'one')
    transport.log('INFO', 'two')
    transport.log('INFO', 'three')
    await waitFor(() => inner.calls.length === 3)

    expect(inner.calls).toEqual(['one', 'two', 'three'])

    const flushed = transport.flush()
    expect(await settlesWithin(flushed, SETTLE_WINDOW_MS)).toBe(false)
    inner.releaseAll()
    await flushed
  })

  test('flush() flushes a wrapped transport whose deliveries finish only on flush', async () => {
    const { order, sink } = createFlushOnlyTransport()
    const transport = withRedaction(sink, createStubRedactor())

    transport.log('INFO', 'one')
    expect(await settlesWithin(transport.flush(), 1000)).toBe(true)
    expect(order).toEqual(['flush', 'delivered', 'flush'])
  })

  test('flush() sends a record the wrapped transport was still taking in', async () => {
    const receiving: PromiseWithResolvers<void> = Promise.withResolvers()
    const accept: PromiseWithResolvers<void> = Promise.withResolvers()
    const firstFlush: PromiseWithResolvers<void> = Promise.withResolvers()
    const buffer: string[] = []
    const sent: string[] = []
    const transport = withRedaction(
      {
        flush: () => {
          sent.push(...buffer.splice(0))
          firstFlush.resolve()
        },
        log: async (_level, message) => {
          receiving.resolve()
          await accept.promise
          buffer.push(message)
        }
      },
      createStubRedactor()
    )

    transport.log('INFO', 'one')
    await receiving.promise
    const flushed = transport.flush()
    await firstFlush.promise
    accept.resolve()
    await flushed

    expect(sent).toEqual(['one'])
  })

  test('flush() waits for deliveries that are still pending', async () => {
    const inner = createDeferredTransport()
    const transport = withRedaction(inner, createStubRedactor())

    transport.log('INFO', 'one')
    await waitFor(() => inner.calls.length === 1)

    const flushed = transport.flush()
    expect(await settlesWithin(flushed, SETTLE_WINDOW_MS)).toBe(false)

    inner.releaseAll()
    expect(await settlesWithin(flushed, 1000)).toBe(true)
  })

  test('close() waits for pending deliveries before closing the wrapped transport', async () => {
    const order: string[] = []
    const inner = createDeferredTransport()
    const transport = withRedaction(
      {
        ...inner,
        close: () => {
          order.push('close')
        }
      },
      createStubRedactor()
    )

    transport.log('INFO', 'one')
    await waitFor(() => inner.calls.length === 1)

    const closed = transport.close()
    expect(await settlesWithin(closed, SETTLE_WINDOW_MS)).toBe(false)
    expect(order).toEqual([])

    inner.releaseAll()
    await closed
    expect(order).toEqual(['close'])
  })

  test('reports a rejected delivery through onError and still resolves flush()', async () => {
    const inner = createDeferredTransport()
    const errors: unknown[] = []
    const transport = withRedaction(inner, createStubRedactor(), {
      onError: error => {
        errors.push(error)
      }
    })
    const failure = new Error('send failed')

    transport.log('INFO', 'one')
    await waitFor(() => inner.calls.length === 1)
    inner.rejectAt(0, failure)

    await transport.flush()

    expect(errors).toEqual([failure])
  })

  test('a close past its deadline reports the records awaiting the model once and never delivers them', async () => {
    const model: PromiseWithResolvers<void> = Promise.withResolvers()
    const redactor = createStubRedactor({
      redaction: async (text: string) => {
        await model.promise
        return { redactedText: text }
      }
    })
    const delivered: string[] = []
    const closeCalls: unknown[][] = []
    const dropped: unknown[] = []
    const transport = withRedaction(
      {
        close: (...args: unknown[]) => {
          closeCalls.push(args)
        },
        log: (_level, message) => {
          delivered.push(message)
        }
      },
      redactor,
      { onDropped: info => dropped.push(info) }
    )

    transport.log('INFO', 'one')
    transport.log('INFO', 'two')
    const deadline = new AbortController()
    const options = { signal: deadline.signal }
    const closed = transport.close(options)
    deadline.abort()

    expect(await settlesWithin(closed, 1000)).toBe(true)
    expect(dropped).toEqual([{ count: 2, reason: 'closed' }])
    expect(closeCalls).toHaveLength(1)
    expect(closeCalls[0]?.[0]).toBe(options)

    model.resolve()
    await sleep(SETTLE_WINDOW_MS)
    expect(delivered).toEqual([])
    expect(dropped).toEqual([{ count: 2, reason: 'closed' }])
  })

  test('a second close past its deadline reports nothing more and the model is not called for abandoned records', async () => {
    const model: PromiseWithResolvers<void> = Promise.withResolvers()
    let modelCalls = 0
    const redactor = createStubRedactor({
      redaction: async (text: string) => {
        modelCalls += 1
        await model.promise
        return { redactedText: text }
      }
    })
    const sink = createSink()
    const dropped: unknown[] = []
    const transport = withRedaction(sink, redactor, {
      onDropped: info => dropped.push(info)
    })

    transport.log('INFO', 'one')
    transport.log('INFO', 'two')
    await waitFor(() => modelCalls === 1)
    const deadline = new AbortController()
    const options = { signal: deadline.signal }
    const closed = transport.close(options)
    deadline.abort()
    await closed
    await transport.close(options)
    model.resolve()
    await sleep(SETTLE_WINDOW_MS)

    expect({ delivered: sink.records, dropped, modelCalls }).toEqual({
      delivered: [],
      dropped: [{ count: 2, reason: 'closed' }],
      modelCalls: 1
    })
  })

  test('a record waiting for the model loader is not redacted after a close gave up on it', async () => {
    const loading: PromiseWithResolvers<void> = Promise.withResolvers()
    const model: PromiseWithResolvers<NeuralRedactor> = Promise.withResolvers()
    const sink = createSink()
    const redactor = createStubRedactor()
    const transport = withRedaction(sink, () => {
      loading.resolve()
      return model.promise
    })

    transport.log('INFO', 'one')
    await loading.promise
    const deadline = new AbortController()
    const closed = transport.close({ signal: deadline.signal })
    deadline.abort()
    await closed
    model.resolve(redactor)
    await sleep(SETTLE_WINDOW_MS)

    expect(redactor.calls).toHaveLength(0)
    expect(sink.records).toHaveLength(0)
  })

  test('a flush past its deadline resolves, and the records awaiting the model are delivered later', async () => {
    const model: PromiseWithResolvers<void> = Promise.withResolvers()
    const redactor = createStubRedactor({
      redaction: async (text: string) => {
        await model.promise
        return { redactedText: text }
      }
    })
    const delivered: string[] = []
    const flushCalls: unknown[][] = []
    const dropped: unknown[] = []
    const transport = withRedaction(
      {
        flush: (...args: unknown[]) => {
          flushCalls.push(args)
        },
        log: (_level, message) => {
          delivered.push(message)
        }
      },
      redactor,
      { onDropped: info => dropped.push(info) }
    )

    transport.log('INFO', 'one')
    transport.log('INFO', 'two')
    const deadline = new AbortController()
    const options = { signal: deadline.signal }
    const flushed = transport.flush(options)
    deadline.abort()

    expect(await settlesWithin(flushed, 1000)).toBe(true)
    expect(flushCalls).toHaveLength(1)
    expect(flushCalls[0]?.[0]).toBe(options)

    model.resolve()
    await waitFor(() => delivered.length === 2)
    expect(delivered).toEqual(['one', 'two'])
    expect(dropped).toEqual([])
  })

  test('flush() and close() without an argument call the wrapped ones without one', async () => {
    const calls: [string, number][] = []
    const transport = withRedaction(
      {
        close: (...args: unknown[]) => {
          calls.push(['close', args.length])
        },
        flush: (...args: unknown[]) => {
          calls.push(['flush', args.length])
        },
        log: () => {}
      },
      createStubRedactor()
    )

    transport.log('INFO', 'one')
    await transport.flush()
    await transport.close()

    expect(calls).toEqual([
      ['flush', 0],
      ['close', 0]
    ])
  })

  test('skips the model for empty strings', async () => {
    const sink = createSink()
    const redactor = createStubRedactor()
    const transport = withRedaction(sink, redactor)

    transport.log('INFO', '', { empty: '', n: 1 })
    await transport.flush()

    expect(redactor.calls).toHaveLength(0)
    expect(sink.records).toHaveLength(1)
  })

  test('one record has at most 8 model calls in flight', async () => {
    const sink = createSink()
    let inFlight = 0
    let maxInFlight = 0
    const redactor: NeuralRedactor = {
      redaction: async (text: string) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await sleep(1)
        inFlight -= 1
        return { redactedText: text.toUpperCase() }
      }
    }
    const transport = withRedaction(sink, redactor)

    transport.log('INFO', 'ok', {
      items: Array.from({ length: 200 }, (_, index) => `item ${index}`)
    })
    await transport.flush()

    expect(maxInFlight).toBeLessThanOrEqual(8)
    expect(maxInFlight).toBeGreaterThanOrEqual(2)
    const { items } = metaOf(sink.records) as { items: string[] }
    expect(items).toHaveLength(200)
    expect(items[0]).toBe('ITEM 0')
    expect(items[99]).toBe('ITEM 99')
    expect(items[199]).toBe('ITEM 199')
  })

  test('a failed model call still fails the record', async () => {
    const sink = createSink()
    const errors: unknown[] = []
    const dropped: unknown[] = []
    const redactor: NeuralRedactor = {
      redaction: async (text: string) => {
        await sleep(1)
        if (text === 'item 57') {
          throw new Error('model unavailable')
        }
        return { redactedText: text.toUpperCase() }
      }
    }
    const transport = withRedaction(sink, redactor, {
      onDropped: info => dropped.push(info),
      onError: error => errors.push(error)
    })

    transport.log('INFO', 'ok', {
      items: Array.from({ length: 200 }, (_, index) => `item ${index}`)
    })
    await transport.flush()

    expect(sink.records).toHaveLength(0)
    expect(errors).toHaveLength(1)
    expect((errors[0] as Error).message).toBe('model unavailable')
    expect(dropped).toEqual([{ count: 1, reason: 'redaction-failed' }])
  })
})

const EMAIL = ['alice', 'example.com'].join('@')
const EMAIL_PATTERN = new RegExp(EMAIL.replaceAll('.', '\\.'), 'gu')
const EMAIL_MASK = '[EMAIL]'

const createEmailRedactor = (): NeuralRedactor => ({
  redaction: (text: string) =>
    Promise.resolve({
      redactedText: text.replaceAll(EMAIL_PATTERN, EMAIL_MASK)
    })
})

class Owner {
  name = 'Anna Müller'

  greet(): string {
    return `hello ${this.name}`
  }
}

const deliveredMeta = async (
  meta: Record<string, unknown>,
  redactor: NeuralRedactor = createStubRedactor(),
  options: NeuralRedactionOptions = {}
): Promise<Record<string, unknown>> => {
  const sink = createSink()
  const transport = withRedaction(sink, redactor, options)
  transport.log('INFO', 'ok', meta)
  await transport.flush()
  return metaOf(sink.records)
}

describe('walks what a transport serializes', () => {
  test('redacts the result of toJSON', async () => {
    const meta = await deliveredMeta({
      value: { toJSON: () => ({ name: 'Anna Müller' }) }
    })

    expect(meta.value).toEqual({ name: '[GIVEN_NAME_1]' })
  })

  test('redacts what the toJSON of a function returns', async () => {
    const value = Object.assign(() => 1, {
      toJSON: () => ({ name: 'Anna Müller' })
    })
    const meta = await deliveredMeta({ list: [value], value })

    expect(stringifyForLog(meta)).toBe(
      '{"list":[{"name":"[GIVEN_NAME_1]"}],"value":{"name":"[GIVEN_NAME_1]"}}'
    )
  })

  test('redacts a Map and delivers it as an object with string keys', async () => {
    const meta = await deliveredMeta({
      value: new Map<number | string, string>([
        ['owner', 'Anna Müller'],
        [1, 'ok']
      ])
    })

    expect(meta.value).toEqual({ '1': 'ok', owner: '[GIVEN_NAME_1]' })
  })

  test('redacts a Set and delivers it as an array', async () => {
    const meta = await deliveredMeta({ value: new Set(['Anna Müller', 'ok']) })

    expect(meta.value).toEqual(['[GIVEN_NAME_1]', 'ok'])
  })

  test('redacts the fields of a class instance', async () => {
    const meta = await deliveredMeta({ value: new Owner() })

    expect(meta.value).toEqual({ name: '[GIVEN_NAME_1]' })
  })

  test('redacts a URL as the string it serializes to', async () => {
    const meta = await deliveredMeta(
      { value: new URL(`https://x.example/p?who=${EMAIL}`) },
      createEmailRedactor()
    )

    expect(meta.value).toBe(`https://x.example/p?who=${EMAIL_MASK}`)
  })

  test('redacts an Error whose name is a symbol, and its cause', async () => {
    const cause = new Error('Anna Müller caused it')
    const meta = await deliveredMeta({
      value: Object.assign(new Error('Anna Müller failed', { cause }), {
        name: Symbol('declined')
      })
    })

    expect(JSON.parse(stringifyForLog(meta.value))).toEqual({
      cause: { message: '[GIVEN_NAME_1] caused it', name: 'Error' },
      message: '[GIVEN_NAME_1] failed'
    })
  })

  test('delivers a toJSON that throws as [Unserializable]', async () => {
    const meta = await deliveredMeta({
      user: 'Anna Müller',
      value: {
        toJSON: () => {
          throw new Error('cannot serialize')
        }
      }
    })

    expect(meta).toEqual({ user: '[GIVEN_NAME_1]', value: '[Unserializable]' })
  })

  test('walks the fields of an instance whose toJSON returns itself', async () => {
    const value = Object.assign(new Owner(), {
      toJSON(): unknown {
        return this
      }
    })
    const meta = await deliveredMeta({ value })

    expect(stringifyForLog(meta.value)).toBe('{"name":"[GIVEN_NAME_1]"}')
  })

  test('passes binary data through by reference', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const buffer = Buffer.from('Anna Müller')
    const meta = await deliveredMeta({ buffer, bytes })

    expect(meta.bytes).toBe(bytes)
    expect(meta.buffer).toBe(buffer)
  })

  test('survives a Map that contains itself', async () => {
    const map = new Map<string, unknown>([['owner', 'Anna Müller']])
    map.set('self', map)
    const meta = await deliveredMeta({ map })

    expect(meta.map).toEqual({ owner: '[GIVEN_NAME_1]', self: '[Circular]' })
  })

  test('redacts nested shapes and still stops at maxDepth', async () => {
    const holder = { map: new Map([['owner', 'Anna Müller']]) }
    const instance = Object.assign(new Owner(), holder)
    const meta = await deliveredMeta({ outer: { instance } })

    expect(meta.outer).toEqual({
      instance: { map: { owner: '[GIVEN_NAME_1]' }, name: '[GIVEN_NAME_1]' }
    })

    const deep = new Map([['owner', 'Anna Müller']])
    const shallow = await deliveredMeta({ a: deep }, createStubRedactor(), {
      maxDepth: 1
    })
    expect(shallow.a).toBe(deep)
  })

  test('the body a built-in adapter sends holds no unredacted email', async () => {
    const stub = stubFetch()
    try {
      const inner = createHttpTransport({
        body: entries => JSON.stringify(entries.map(entry => entry.meta)),
        headers: {},
        name: 'Test',
        options: { onError: () => {}, retries: 0 },
        url: 'https://ingest.example/v1'
      })
      const transport = withRedaction(inner, createEmailRedactor())

      transport.log('INFO', 'm', {
        map: new Map([['k', EMAIL]]),
        plain: EMAIL,
        user: Object.assign(new Owner(), { email: EMAIL }),
        withJson: { toJSON: () => ({ e: EMAIL }) }
      })
      await transport.flush()

      const body = stub.calls.map(call => call.body).join('')
      expect(body).not.toContain(EMAIL)
      expect(body.split(EMAIL_MASK)).toHaveLength(5)
    } finally {
      stub.restore()
    }
  })
})

const IDENTITY_REDACTOR: NeuralRedactor = {
  redaction: (text: string) => Promise.resolve({ redactedText: text })
}

const throwing = (message: string) => (): never => {
  throw new Error(message)
}

const unreadableValues: [string, () => object][] = [
  [
    'a class instance with a throwing getter',
    () =>
      Object.defineProperty(new Owner(), 'balance', {
        enumerable: true,
        get: throwing('locked')
      })
  ],
  [
    'a Proxy whose ownKeys throws',
    () => new Proxy(new Owner(), { ownKeys: throwing('no keys') })
  ],
  [
    'a Map with a key that cannot become a string',
    () => new Map([[{ toString: throwing('no string') }, 'Anna Müller']])
  ]
]

const unreadableCases = unreadableValues.flatMap(([label, create]) =>
  (['drop', 'forward'] as const).map(
    onFailure => [label, onFailure, create] as const
  )
)

describe('reads what a transport would fail to serialize', () => {
  test.each(unreadableCases)(
    'delivers %s as [Unserializable] and redacts the rest (onFailure: %s)',
    async (_label, onFailure, create) => {
      const meta = await deliveredMeta(
        { user: 'Anna Müller', value: create() },
        createStubRedactor(),
        { onFailure }
      )

      expect(meta).toEqual({
        user: '[GIVEN_NAME_1]',
        value: '[Unserializable]'
      })
    }
  )

  test('still drops the record when the model fails inside a Map', async () => {
    const sink = createSink()
    const transport = withRedaction(sink, {
      redaction: () => Promise.reject(new Error('model unavailable'))
    })

    transport.log('INFO', 'ok', { value: new Map([['owner', 'Anna Müller']]) })
    await transport.flush()

    expect(sink.records).toHaveLength(0)
  })
})

const errorShapes: [string, () => Error][] = [
  ['a plain Error', () => new Error('Anna Müller failed')],
  [
    'an Error with a cause',
    () => new Error('outer', { cause: new Error('Anna Müller inner') })
  ],
  [
    'an Error subclass with its own name and fields',
    () =>
      Object.assign(new TypeError('Anna Müller'), {
        name: 'NotFoundError',
        status: 404
      })
  ],
  [
    'an Error with an extra own field',
    () => Object.assign(new Error('failed'), { user: 'Anna Müller' })
  ]
]

describe('keeps the serialized shape of an Error', () => {
  test.each(errorShapes)(
    '%s inside a Map serializes as the original does',
    async (_label, create) => {
      const original = new Map([['error', create()]])
      const meta = await deliveredMeta({ value: original }, IDENTITY_REDACTOR)

      expect(stringifyForLog(meta.value)).toBe(stringifyForLog(original))
    }
  )

  test('a redacted Error inside a Set serializes without the source location', async () => {
    const meta = await deliveredMeta({
      value: new Set([new Error('Anna Müller failed')])
    })

    expect(stringifyForLog(meta.value)).toBe(
      '[{"message":"[GIVEN_NAME_1] failed","name":"Error"}]'
    )
  })
})

describe('unboxes primitive wrappers as JSON does', () => {
  test('redacts a String object as one string', async () => {
    const redactor = createStubRedactor()
    const meta = await deliveredMeta(
      { value: new Object('Anna Müller') },
      redactor
    )

    expect(meta.value).toBe('[GIVEN_NAME_1]')
    expect(redactor.calls.map(call => call.text)).toEqual(['ok', 'Anna Müller'])
  })

  test('delivers Number, Boolean and BigInt objects as their primitives', async () => {
    const meta = await deliveredMeta({
      big: new Object(12n),
      flag: new Object(false),
      count: new Object(3)
    })

    expect(meta).toEqual({ big: 12n, count: 3, flag: false })
    expect(stringifyForLog(meta)).toBe('{"big":"12","flag":false,"count":3}')
  })

  test('reads an object that only has the tag of a wrapper by its fields', async () => {
    const meta = await deliveredMeta({
      value: { name: 'Anna Müller', [Symbol.toStringTag]: 'String' }
    })

    expect(meta.value).toEqual({ name: '[GIVEN_NAME_1]' })
  })
})

describe('calls toJSON as JSON.stringify does', () => {
  test('does not call toJSON again on the result of toJSON', async () => {
    const recursive: { toJSON: () => unknown } = {
      toJSON: () => ({ toJSON: recursive.toJSON })
    }
    const meta = await deliveredMeta({ user: 'Anna Müller', value: recursive })

    expect(meta.user).toBe('[GIVEN_NAME_1]')
    expect(stringifyForLog(meta.value)).toBe(stringifyForLog(recursive))
  })

  test('a toJSON result that carries its own toJSON is delivered without it', async () => {
    const value = {
      toJSON: () => ({ name: 'Anna Müller', toJSON: () => 'Anna Müller' })
    }
    const meta = await deliveredMeta({ value })

    expect(stringifyForLog(meta.value)).toBe('{"name":"[GIVEN_NAME_1]"}')
  })

  test('a function that toJSON returns is left out, whatever its own toJSON says', async () => {
    const holder = {
      toJSON: () => Object.assign(() => 1, { toJSON: () => 'Anna Müller' })
    }
    const value = { list: [holder], one: holder }
    const meta = await deliveredMeta({ value })

    expect(stringifyForLog(meta.value)).toBe('{"list":[null]}')
    expect(stringifyForLog(value)).toBe('{"list":[null]}')
  })

  test('a Map entry named toJSON does not become the toJSON of what is delivered', async () => {
    const value = new Map<string, unknown>([
      ['owner', 'Anna Müller'],
      ['toJSON', () => 'Anna Müller']
    ])
    const meta = await deliveredMeta({ value })

    expect(stringifyForLog(meta.value)).toBe('{"owner":"[GIVEN_NAME_1]"}')
  })

  test('passes the property key to toJSON', async () => {
    const keyed = { toJSON: (key: string) => `${key} of Anna Müller` }
    const meta = await deliveredMeta({ list: [keyed], named: keyed })

    expect(meta).toEqual({
      list: ['0 of [GIVEN_NAME_1]'],
      named: 'named of [GIVEN_NAME_1]'
    })
  })
})
