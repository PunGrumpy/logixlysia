import { expect, test } from 'bun:test'
import { createDatadogTransport } from '../../src/datadog'
import { stubFetch } from './helpers'

const MAX_LOG_BYTES = 1_000_000

test.each([
  ['a large `http` field', { http: { response: 'x'.repeat(2_000_000) } }],
  ['a field whose name is large', { ['k'.repeat(1_200_000)]: 1 }],
  ['a large name on an empty object', { ['k'.repeat(1_200_000)]: {} }],
  ['a large name on an object', { ['k'.repeat(1_200_000)]: { a: 1 } }]
])(
  'a log over 1 MB because of %s is trimmed to fit and keeps its message',
  async (_cause, meta) => {
    const stub = stubFetch([{ status: 202 }])
    try {
      const transport = createDatadogTransport({
        apiKey: 'fake-key',
        flushIntervalMs: 60_000,
        onError: () => {}
      })
      transport.log('INFO', 'payment failed', meta)
      await transport.flush()

      const [event] = JSON.parse(stub.calls[0]?.body ?? '[]') as {
        message: string
      }[]
      expect(
        new TextEncoder().encode(JSON.stringify(event)).length
      ).toBeLessThanOrEqual(MAX_LOG_BYTES)
      expect(event?.message).toBe('payment failed')
    } finally {
      stub.restore()
    }
  }
)

test.each([
  ['plain text', 'm'],
  ['text of two bytes a character', 'é'],
  ['text that JSON escapes', '\u0001']
])(
  'a long message of %s beside large kept fields is cut until the log fits',
  async (_text, letter) => {
    const large = 'x'.repeat(49_900)
    const stub = stubFetch([{ status: 202 }])
    try {
      const transport = createDatadogTransport({
        apiKey: 'fake-key',
        flushIntervalMs: 60_000,
        hostname: large,
        onError: () => {},
        service: large
      })
      transport.log('INFO', letter.repeat(5_000_000), {
        ddtags: large,
        http: { url: large },
        span_id: large,
        trace_id: large
      })
      await transport.flush()

      const [event] = JSON.parse(stub.calls[0]?.body ?? '[]') as {
        message: string
      }[]
      const size = new TextEncoder().encode(JSON.stringify(event)).length
      expect(size).toBeLessThanOrEqual(MAX_LOG_BYTES)
      expect(size).toBeGreaterThan(MAX_LOG_BYTES * 0.99)
      expect(event?.message.endsWith('…[truncated]')).toBe(true)
    } finally {
      stub.restore()
    }
  }
)
