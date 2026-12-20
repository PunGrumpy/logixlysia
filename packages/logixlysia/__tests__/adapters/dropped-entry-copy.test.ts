import { expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import { stubFetch } from './helpers'

test('an entry a full queue drops is not copied, and a kept one is copied at once', async () => {
  const fetch = stubFetch()
  let copies = 0
  const counted = (value: string) => ({
    toJSON: () => {
      copies += 1
      return value
    }
  })
  const transport = createHttpTransport({
    body: entries => JSON.stringify(entries.map(entry => entry.meta)),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 1,
      onError: () => {}
    },
    url: 'https://ingest.example/v1'
  })

  try {
    transport.log('INFO', 'in flight', { value: counted('first') })
    const kept = { state: 'logged', value: counted('second') }
    transport.log('INFO', 'waiting', kept)
    kept.state = 'changed later'
    expect(copies).toBe(2)

    transport.log('INFO', 'dropped', { value: counted('third') })
    expect(copies).toBe(2)

    await transport.flush()
    expect(fetch.calls.map(call => call.body)).toEqual([
      '[{"value":"first"}]',
      '[{"state":"logged","value":"second"}]'
    ])
  } finally {
    fetch.restore()
  }
})
