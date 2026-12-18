import { describe, expect, test } from 'bun:test'
import vm from 'node:vm'
import { createDatadogTransport } from '../../src/datadog'
import { createOtlpTransport } from '../../src/otlp'
import { stubFetch } from './helpers'

const INVALID_TIMES: [string, unknown][] = [
  ['an Invalid Date', new Date(Number.NaN)],
  ['a value that is not a Date', '2026-01-01T00:00:00Z']
]

const MAX_SKEW_MS = 60_000

const logThree = (
  transport: ReturnType<typeof createDatadogTransport>,
  badTime: unknown
): void => {
  transport.log('INFO', 'first', {}, { time: new Date() })
  transport.log('INFO', 'second', {}, { time: badTime as Date })
  transport.log('INFO', 'third', {}, { time: new Date() })
}

describe.each(INVALID_TIMES)('an entry logged with %s', (_name, badTime) => {
  test('Datadog sends all three entries in one request', async () => {
    const stub = stubFetch()
    const errors: unknown[] = []
    try {
      const transport = createDatadogTransport({
        apiKey: 'dd-key',
        onError: error => errors.push(error)
      })
      logThree(transport, badTime)
      await transport.flush()
      expect(errors).toEqual([])
      expect(stub.calls).toHaveLength(1)
      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as {
        message: string
        timestamp: string
      }[]
      expect(events.map(event => event.message)).toEqual([
        'first',
        'second',
        'third'
      ])
      const middleMs = Date.parse(events[1]?.timestamp ?? '')
      expect(Math.abs(middleMs - Date.now())).toBeLessThan(MAX_SKEW_MS)
    } finally {
      stub.restore()
    }
  })

  test('OTLP sends all three entries with a time close to now', async () => {
    const stub = stubFetch()
    const errors: unknown[] = []
    try {
      const before = Date.now()
      const transport = createOtlpTransport({
        endpoint: 'https://otlp.example',
        onError: error => errors.push(error)
      })
      logThree(transport, badTime)
      await transport.flush()
      expect(errors).toEqual([])
      expect(stub.calls).toHaveLength(1)
      const body = JSON.parse(stub.calls[0]?.body ?? '{}') as {
        resourceLogs: {
          scopeLogs: { logRecords: { timeUnixNano: string }[] }[]
        }[]
      }
      const records =
        body.resourceLogs[0]?.scopeLogs.flatMap(scope => scope.logRecords) ?? []
      expect(records).toHaveLength(3)
      const middleMs = Number(
        BigInt(records[1]?.timeUnixNano ?? '0') / 1_000_000n
      )
      expect(Math.abs(middleMs - before)).toBeLessThan(MAX_SKEW_MS)
    } finally {
      stub.restore()
    }
  })
})

const REAL_TIME_MS = 1_700_000_000_000

class FractionalDate extends Date {
  override getTime(): number {
    return 1.5
  }
}

class NumberForInvalidDate extends Date {
  override getTime(): number {
    return 1_700_000_000_000
  }
}

/** Sends one entry through Datadog and returns its time and any error. */
const sendOne = async (
  time: () => Date,
  mutate?: (date: Date) => void
): Promise<{ errors: unknown[]; times: number[] }> => {
  const stub = stubFetch()
  const errors: unknown[] = []
  try {
    const transport = createDatadogTransport({
      apiKey: 'dd-key',
      onError: error => errors.push(error)
    })
    const value = time()
    transport.log('INFO', 'a', {}, { time: value })
    transport.log('INFO', 'b', {}, { time: new Date() })
    mutate?.(value)
    await transport.flush()
    const events = JSON.parse(stub.calls[0]?.body ?? '[]') as {
      timestamp: string
    }[]
    return { errors, times: events.map(e => Date.parse(e.timestamp)) }
  } finally {
    stub.restore()
  }
}

describe('an entry time that looks like a Date', () => {
  test('a Date from another realm keeps its time', async () => {
    const { errors, times } = await sendOne(
      () => vm.runInNewContext(`new Date(${REAL_TIME_MS})`) as Date
    )
    expect(errors).toEqual([])
    expect(times[0]).toBe(REAL_TIME_MS)
  })

  test('an object that only inherits from Date.prototype does not throw', async () => {
    const { errors, times } = await sendOne(
      () => Object.create(Date.prototype) as Date
    )
    expect(errors).toEqual([])
    expect(times).toHaveLength(2)
    expect(Math.abs((times[0] ?? 0) - Date.now())).toBeLessThan(MAX_SKEW_MS)
  })

  test('a subclass that overrides getTime still sends the batch', async () => {
    for (const make of [
      () => new FractionalDate(REAL_TIME_MS),
      () => new NumberForInvalidDate(Number.NaN)
    ]) {
      const { errors, times } = await sendOne(make)
      expect(errors).toEqual([])
      expect(times).toHaveLength(2)
    }
  })

  test('a Date changed to invalid before the flush keeps its original time', async () => {
    const { errors, times } = await sendOne(
      () => new Date(REAL_TIME_MS),
      date => date.setTime(Number.NaN)
    )
    expect(errors).toEqual([])
    expect(times[0]).toBe(REAL_TIME_MS)
  })
})
