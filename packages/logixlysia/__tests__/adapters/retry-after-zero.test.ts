import { expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/http'
import { virtualClock } from '../_helpers/virtual-clock'

const LINES = 640
const BUSY_MS = 100

// A vendor that rounds a wait of under a second down sends exactly this.
test.each(['0', '00'])(
  'a vendor that is busy for a moment and answers Retry-After: %s gets every line',
  async retryAfter => {
    const clock = virtualClock()
    const original = globalThis.fetch
    const opensAt = clock.now() + BUSY_MS
    const headers = { 'retry-after': retryAfter }
    const stored: string[] = []
    const lost: string[] = []
    globalThis.fetch = ((_: unknown, init?: RequestInit) => {
      if (clock.now() < opensAt) {
        return Promise.resolve(new Response('', { headers, status: 429 }))
      }
      stored.push(...JSON.parse(String(init?.body)))
      return Promise.resolve(new Response('{}'))
    }) as typeof fetch
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries.map(entry => entry.message)),
        headers: {},
        name: 'Test',
        options: {
          onDropped: ({ count, reason }) => lost.push(`${count} ${reason}`),
          onError: () => {}
        },
        url: 'https://ingest.example/v1'
      })
      const lines = Array.from({ length: LINES }, (_, index) => `line ${index}`)
      const sends = Promise.allSettled(
        lines.map(line => transport.log('INFO', line))
      )
      await clock.advance(60_000, () => {})
      await sends

      expect(lost).toEqual([])
      expect(stored).toEqual(lines)
    } finally {
      globalThis.fetch = original
      clock.restore()
    }
  }
)
