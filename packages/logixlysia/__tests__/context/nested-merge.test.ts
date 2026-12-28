import { expect, test } from 'bun:test'
import { createLogger } from '../../src'
import { seededRandom } from '../_helpers/seeded'
import type { Seeded } from '../_helpers/seeded'

const logTo = (): ReturnType<typeof createLogger> =>
  createLogger({
    config: { transports: [{ log: () => {} }], useTransportsOnly: true }
  })

const MERGES = 4000

/** The fastest of a few loops, each on a request of its own. */
const fastest = (fieldsFor: (item: string) => Record<string, unknown>) => {
  let best = Number.POSITIVE_INFINITY
  for (let run = 0; run < 5; run += 1) {
    const logger = logTo()
    const request = new Request('http://localhost/')
    const start = performance.now()
    for (let item = 0; item < MERGES; item += 1) {
      logger.mergeContext(request, fieldsFor(`item-${item}`))
    }
    best = Math.min(best, performance.now() - start)
  }
  return best
}

// Compared with as many merges at the top level, so a busy machine slows both.
// With a copy of the nested object for each merge this is over a hundred.
test('a loop that merges into one nested object costs about what a flat one does', () => {
  const flat = fastest(item => ({ [item]: 'done' }))
  const nested = fastest(item => ({ items: { [item]: 'done' } }))
  expect(nested / flat).toBeLessThan(25)
}, 60_000)

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null

/** What the request context page says of a merge, on copies. */
const merged = (previous: Fields, next: Fields): Fields => {
  const result = { ...previous }
  for (const [name, value] of Object.entries(next)) {
    const old = result[name]
    result[name] = isFields(old) && isFields(value) ? merged(old, value) : value
  }
  return result
}

const fieldsOf = (random: Seeded, depth: number): Fields =>
  Object.fromEntries(
    Array.from({ length: 1 + random.upTo(3) }, () => [
      random.pick(['a', 'b', 'c']),
      depth < 4 && random.upTo(3) > 0
        ? fieldsOf(random, depth + 1)
        : random.upTo(100)
    ])
  )

test.each(Array.from({ length: 200 }, (_, seed) => seed))(
  'a merge changes neither what was merged nor what was read before (seed %p)',
  seed => {
    const random = seededRandom(seed)
    const logger = logTo()
    const request = new Request('http://localhost/')
    const kept: { text: string; value: unknown }[] = []
    const keep = (value: unknown): void => {
      kept.push({ text: JSON.stringify(value), value })
    }
    let expected: Fields = {}
    let last: Fields = {}
    for (let step = 0; step < 12; step += 1) {
      const fields = random.upTo(5) === 0 ? last : fieldsOf(random, 0)
      last = fields
      keep(fields)
      logger.mergeContext(request, fields)
      expected = merged(expected, structuredClone(fields))
      if (random.upTo(3) === 0) {
        const read = logger.getContext(request)
        expect(read).toEqual(expected)
        keep(read)
        if (random.upTo(3) === 0) {
          // An app can merge back what it read.
          logger.mergeContext(request, { a: read })
          expected = merged(expected, { a: structuredClone(read) })
        }
      }
    }
    expect(logger.getContext(request)).toEqual(expected)
    for (const { text, value } of kept) {
      expect(JSON.stringify(value)).toBe(text)
    }
  }
)
