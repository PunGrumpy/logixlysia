import { describe, expect, test } from 'bun:test'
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
        timestamp?: number
      }[]
      expect(events.map(event => event.message)).toEqual([
        'first',
        'second',
        'third'
      ])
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
