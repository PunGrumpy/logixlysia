import { afterEach, expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions
} from '../../src/adapters/shared'
import { catchRejection } from '../../src/utils/hook'
import { virtualClock } from '../_helpers/virtual-clock'

const fetched = globalThis.fetch
let restoreClock: (() => void) | undefined

afterEach(() => {
  globalThis.fetch = fetched
  restoreClock?.()
  restoreClock = undefined
})

/** Answers every request with what `answer` says about its number of entries. */
const stubBackend = (answer: (entries: number) => Promise<Response>): void => {
  globalThis.fetch = ((_url: string, { body }: { body: string }) =>
    answer(body.split('\n').length)) as unknown as typeof fetch
}

const createTransport = (options: BatchTransportOptions): AdapterTransport =>
  createHttpTransport({
    body: entries => entries.map(entry => entry.message).join('\n'),
    headers: {},
    name: 'Test',
    options: { onError: () => {}, ...options },
    url: 'https://ingest.example/v1'
  })

const logMany = (transport: AdapterTransport, count: number): void => {
  for (let index = 0; index < count; index += 1) {
    catchRejection(transport.log('INFO', `line ${index}`))
  }
}

/** Runs all that waits for no timer and no I/O. */
const microtasks = async (left = 100): Promise<void> => {
  if (left > 0) {
    await Promise.resolve()
    await microtasks(left - 1)
  }
}

test('an outage costs one batch for each request that fails, not all that waits', async () => {
  const clock = virtualClock()
  restoreClock = clock.restore
  const endsAt = clock.now() + 60_000
  let delivered = 0
  let lost = 0
  // A request to the dead backend fails after five seconds, its timeout.
  stubBackend(entries => {
    const { promise, reject, resolve } = Promise.withResolvers<Response>()
    if (clock.now() < endsAt) {
      setTimeout(() => reject(new Error('timed out')), 5000)
    } else {
      delivered += entries
      resolve(new Response())
    }
    return promise
  })
  const transport = createTransport({
    onDropped: ({ count }) => {
      lost += count
    }
  })

  // Ten records a second for as long as the outage takes.
  for await (const second of Array.from({ length: 60 }).keys()) {
    logMany(transport, 10)
    await clock.advance(second === 59 ? 20_000 : 1000, () => {})
  }

  expect(lost + delivered).toBe(600)
  expect(lost).toBeLessThanOrEqual(80)
})

test('a flush sends all that waits at once, also to a backend that fails', async () => {
  const sizes: number[] = []
  stubBackend(entries => {
    sizes.push(entries)
    return Promise.resolve(new Response(null, { status: 400 }))
  })
  const transport = createTransport({})

  logMany(transport, 120)
  await transport.flush()
  expect(sizes).toEqual([20, 100])
})

test('a healthy backend gets a full batch in the turn it filled, also beside another request', async () => {
  const sizes: number[] = []
  const answers: (() => void)[] = []
  stubBackend(entries => {
    sizes.push(entries)
    const { promise, resolve } = Promise.withResolvers<Response>()
    answers.push(() => resolve(new Response()))
    return promise
  })
  const transport = createTransport({
    maxBatchSize: 500,
    maxConcurrentRequests: 2
  })

  logMany(transport, 500)
  await microtasks()
  expect(sizes).toEqual([500])
  logMany(transport, 500)
  await microtasks()
  expect(sizes).toEqual([500, 500])

  for (const answer of answers) {
    answer()
  }
  await transport.close()
})
