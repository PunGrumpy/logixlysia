import { expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'
import { stubFetch } from './helpers'

const DAY_MS = 86_400_000

test('a wall clock set back does not stretch a Retry-After of one second', async () => {
  const stub = stubFetch([
    { headers: { 'retry-after': '1' }, status: 429 },
    { status: 200 }
  ])
  const realNow = Date.now
  try {
    const transport = createHttpTransport({
      body: entries => JSON.stringify(entries.map(entry => entry.message)),
      headers: {},
      name: 'Test',
      options: { flushIntervalMs: 10, onError: () => {}, retries: 0 },
      url: 'https://ingest.example/v1'
    })
    transport.log('INFO', 'refused')
    await waitFor(() => stub.calls.length === 1)
    await sleep(20)

    Date.now = () => realNow() - DAY_MS
    transport.log('INFO', 'after the wait')
    await sleep(2000)

    expect(stub.calls).toHaveLength(2)
  } finally {
    Date.now = realNow
    stub.restore()
  }
})
