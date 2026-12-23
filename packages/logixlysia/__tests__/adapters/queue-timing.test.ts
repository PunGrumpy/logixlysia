import { afterEach, expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import { seededRandom } from '../_helpers/seeded'
import { virtualClock } from '../_helpers/virtual-clock'

/*
 * When an entry goes out, as overview.mdx promises it, in a model beside the
 * real queue: with a request slot free and no `Retry-After` hold on, no entry
 * waits longer than `flushIntervalMs` and a full batch does not wait at all. A
 * batch delivered by a request that started after the hold began ends it.
 */

interface Sent {
  delivered: number
  ids: number[]
  /** The place of its latest request among all requests and holds. */
  startedAs: number
}

const fetched = globalThis.fetch
let restoreClock: (() => void) | undefined

afterEach(() => {
  globalThis.fetch = fetched
  restoreClock?.()
})

const settled = async (promise: Promise<void>): Promise<void> => {
  try {
    await promise
  } catch {
    // The failure of a request, which the caller gets.
  }
}

/** Runs one seed, and returns every entry that waited too long. */
const runSeed = async (seed: number): Promise<string[]> => {
  const random = seededRandom(seed)
  const clock = virtualClock()
  restoreClock = clock.restore
  const flushIntervalMs = random.pick([10, 100, 2000, 6000])
  const maxBatchSize = 1 + random.upTo(4)
  const maxConcurrentRequests = 1 + random.upTo(3)
  const mostPerRequest = random.pick([1, 2, 100])
  const health = random.upTo(100)

  const loggedAt: number[] = []
  let waiting: number[] = []
  const sent = new Map<number, Sent>()
  const inFlight = new Set<Sent>()
  let order = 0
  let holdAs = 0
  let heldUntil = 0
  let slotFreeAt = 0
  const late: string[] = []

  const end = (batch: Sent): void => {
    inFlight.delete(batch)
    slotFreeAt = clock.now()
  }

  const batchOf = (ids: number[]): Sent => {
    const known = sent.get(ids[0] as number)
    const batch = known ?? { delivered: 0, ids, startedAs: 0 }
    for (const id of ids) {
      sent.set(id, batch)
    }
    waiting = waiting.filter(id => !ids.includes(id))
    inFlight.add(batch)
    order += 1
    batch.startedAs = order
    return batch
  }

  const deliver = (batch: Sent, count: number): void => {
    batch.delivered += count
    if (batch.delivered === batch.ids.length) {
      end(batch)
      heldUntil = batch.startedAs > holdAs ? 0 : heldUntil
    }
  }

  /** What the backend answers, noted in the model as it lands. */
  const answer = (ids: number[], batch: Sent): Response => {
    if (ids.length > mostPerRequest) {
      return new Response(null, { status: 413 })
    }
    if (random.upTo(100) < health) {
      deliver(batch, ids.length)
      return new Response(null, { status: 200 })
    }
    end(batch)
    const seconds = random.pick([0, 1, 5, 40])
    if (seconds > 0) {
      order += 1
      holdAs = order
      heldUntil = Math.max(heldUntil, clock.now() + seconds * 1000)
    }
    return new Response(null, {
      headers: { 'retry-after': String(seconds) },
      status: 429
    })
  }

  globalThis.fetch = ((_url: string, init: { body: string }) => {
    const ids = JSON.parse(init.body) as number[]
    const batch = batchOf(ids)
    const { promise, resolve }: PromiseWithResolvers<Response> =
      Promise.withResolvers()
    setTimeout(
      () => resolve(answer(ids, batch)),
      random.pick([0, 1, 40, 300, 4000])
    )
    return promise
  }) as unknown as typeof fetch

  const transport = createHttpTransport({
    body: entries =>
      JSON.stringify(entries.map(entry => Number(entry.message))),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs,
      maxBatchSize,
      maxConcurrentRequests,
      maxPendingBatches: 1000,
      onError: () => {},
      retries: 0
    },
    url: 'https://ingest.example/v1'
  })

  const checkWaits = (): void => {
    const [oldest] = waiting
    if (oldest === undefined || inFlight.size >= maxConcurrentRequests) {
      return
    }
    const last = waiting[maxBatchSize - 1]
    const due = Math.max(
      last === undefined
        ? (loggedAt[oldest] as number) + flushIntervalMs
        : (loggedAt[last] as number),
      heldUntil,
      slotFreeAt
    )
    // Timers count whole milliseconds.
    if (clock.now() > due + 1.01) {
      late.push(`entry ${oldest} waits ${clock.now() - due} ms too long`)
    }
  }

  const act = (): Promise<void> => {
    const action = random.upTo(10)
    if (action < 5) {
      waiting.push(loggedAt.length)
      loggedAt.push(clock.now())
      settled(Promise.resolve(transport.log('INFO', `${loggedAt.length - 1}`)))
    } else if (action < 7) {
      const deadline = new AbortController()
      settled(transport.flush({ signal: deadline.signal }))
      setTimeout(() => deadline.abort(), random.pick([0, 5, 1000, 60_000]))
    } else {
      return clock.advance(
        random.pick([1, 30, 100, 500, 2000, 6000, 31_000]),
        checkWaits
      )
    }
    return clock.settle()
  }

  const run = async (steps: number): Promise<void> => {
    await act()
    if (steps > 1) {
      await run(steps - 1)
    }
  }
  await run(40)
  await clock.advance(10_000_000, checkWaits)
  clock.restore()
  late.push(...waiting.map(id => `entry ${id} never left`))
  return late
}

/** Each of these failed once. */
const PINNED = [
  // The second half of a split batch was delivered, and the hold went on.
  4133,
  // A delivery ended a hold, and what waited began its interval again.
  1482,
  // A batch got full during a hold, and waited for the interval after it.
  1853,
  // A flush gave up at its deadline, and what waited began its interval again.
  5335
]
const FIRST_SEEDS = Array.from({ length: 150 }, (_, index) => index + 1)

test.each([...PINNED, ...FIRST_SEEDS])(
  'seed %i: no entry waits longer than the docs say',
  async seed => {
    expect(await runSeed(seed)).toEqual([])
  }
)
