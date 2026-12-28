import { describe, expect, test } from 'bun:test'
import { createLogger } from '../../src'

const ERRORS = 1000
const RUNS = 7
const FRAMES = 40
/** Checking each trace again takes 3 to 6 times as long as knowing it. */
const MAX_RATIO = 2.5

/** An error thrown at the `place`-th line of one function: every trace has one length. */
const errorFrom = (place: number): Error => {
  const error = new Error('Order 1 is locked')
  const callers = Array.from(
    { length: FRAMES },
    (_, index) => `\n    at handle${index} (/app/src/orders/service.ts:12:30)`
  )
  error.stack = `Error: ${error.message}\n    at readOrder (/app/src/orders/read.ts:${10 + place}:19)${callers.join('')}`
  return error
}

/** Milliseconds of CPU time to log errors that come from `places` lines in turn. */
const costOf = (places: number): number => {
  let lines = 0
  const logger = createLogger({
    config: {
      autoRedact: true,
      transports: [
        {
          log: () => {
            lines += 1
          }
        }
      ],
      useTransportsOnly: true
    }
  })
  const request = new Request('http://localhost/orders/1')
  const errors = Array.from({ length: ERRORS }, (_, index) =>
    errorFrom(index % places)
  )
  const start = process.cpuUsage()
  for (const error of errors) {
    logger.handleHttpError(request, error, { beforeTime: 0n })
  }
  const { system, user } = process.cpuUsage(start)
  expect(lines).toBe(ERRORS)
  return (system + user) / 1000
}

describe('autoRedact and errors of one function', () => {
  test('logging errors from two or eight lines costs about what errors from one line cost', () => {
    const fastest = new Map([1, 2, 8].map(places => [places, Infinity]))
    for (let run = 0; run < RUNS; run += 1) {
      for (const [places, best] of fastest) {
        fastest.set(places, Math.min(best, costOf(places)))
      }
    }
    const { 1: one = 0, 2: two = 0, 8: eight = 0 } = Object.fromEntries(fastest)
    expect(two / one).toBeLessThan(MAX_RATIO)
    expect(eight / one).toBeLessThan(MAX_RATIO)
  })
})
