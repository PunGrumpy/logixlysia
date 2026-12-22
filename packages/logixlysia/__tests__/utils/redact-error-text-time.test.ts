import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const PAIR = '?token=a'
const SHORT = 1000
const GROWTH = 4
/** Linear work grows 4 times and quadratic work 16 times. */
const MAX_RATIO = 9
/** Keeps a linear scan of a few microseconds from failing on timer noise. */
const FLOOR_MS = 5
const RUNS = 3

const fastest = (pairs: number): number => {
  const message = `x ${PAIR.repeat(pairs)}`
  let best = Infinity
  for (let run = 0; run < RUNS; run += 1) {
    const startedAt = performance.now()
    redact({ error: { message } })
    best = Math.min(best, performance.now() - startedAt)
  }
  return best
}

describe('error text with many sensitive query names', () => {
  test('takes time linear in its length', () => {
    fastest(SHORT)
    const short = Math.max(fastest(SHORT), FLOOR_MS)
    const long = fastest(SHORT * GROWTH)
    expect(long / short).toBeLessThan(MAX_RATIO)
  })
})
