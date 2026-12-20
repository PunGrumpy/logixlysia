import { expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import { LOG_LEVELS } from '../../src/helpers/level'
import type { LogLevel } from '../../src/types/core'

const SEED = 20_261_220
const ROUNDS = 300
const MAX_LOGGED = 20
const BATCH = 2
const WAITING = 6

interface Entry {
  level: LogLevel
  message: string
}

const randomFrom = (seed: number) => {
  let state = seed
  return (below: number): number => {
    state = (state * 48_271) % 2_147_483_647
    return state % below
  }
}

/** The queue rule, written the slow way: the oldest of the quietest goes first. */
const logTo = (waiting: Entry[], entry: Entry): void => {
  if (waiting.length < WAITING) {
    waiting.push(entry)
    return
  }
  const ranks = waiting.map(item => LOG_LEVELS.indexOf(item.level))
  const quietest = Math.min(...ranks)
  if (LOG_LEVELS.indexOf(entry.level) > quietest) {
    waiting.splice(ranks.indexOf(quietest), 1)
    waiting.push(entry)
  }
}

test('a full queue keeps the loudest entries however it was filled and emptied before', async () => {
  const pick = randomFrom(SEED)
  const original = globalThis.fetch
  const bodies: string[] = []
  let gate = Promise.withResolvers<null>()
  globalThis.fetch = ((_: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body))
    return gate.promise.then(() => new Response('{}'))
  }) as typeof fetch
  const transport = createHttpTransport({
    body: entries => entries.map(entry => entry.message).join(','),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: 60_000,
      maxBatchSize: BATCH,
      maxPendingBatches: WAITING / BATCH,
      onError: () => {}
    },
    url: 'https://ingest.example/v1'
  })

  const playRound = async (round: number): Promise<void> => {
    bodies.length = 0
    gate = Promise.withResolvers<null>()
    for (let index = 0; index < BATCH; index += 1) {
      transport.log('INFO', 'held', {})
    }
    const waiting: Entry[] = []
    // A round may use only the louder levels, so the quietest one waiting
    // rises between rounds as well as falls.
    const lowest = pick(LOG_LEVELS.length)
    const logged = BATCH + pick(MAX_LOGGED)
    for (let index = 0; index < logged; index += 1) {
      const rank = lowest + pick(LOG_LEVELS.length - lowest)
      const entry = {
        level: LOG_LEVELS[rank] ?? 'ERROR',
        message: `${round}.${index}`
      }
      transport.log(entry.level, entry.message, {})
      logTo(waiting, entry)
    }
    const flushed = transport.flush()
    gate.resolve(null)
    await flushed
    expect(bodies).toEqual([
      'held,held',
      waiting.map(entry => entry.message).join(',')
    ])
    if (round + 1 < ROUNDS) {
      await playRound(round + 1)
    }
  }

  try {
    await playRound(0)
  } finally {
    globalThis.fetch = original
  }
})
