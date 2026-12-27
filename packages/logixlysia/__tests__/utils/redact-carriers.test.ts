import { describe, expect, test } from 'bun:test'
import { stringifyForLog } from '../../src/utils/json'
import { redact } from '../../src/utils/redact'
import { seededRandom } from '../_helpers/seeded'

const SECRET = 'hunter2'

const secret = () => ({ password: SECRET })

/** `error` with a getter of its class for `key`. */
const withGetter = (
  error: Error,
  key: string,
  get: () => unknown = secret
): Error =>
  Object.setPrototypeOf(
    error,
    Object.create(Error.prototype, { [key]: { get } })
  )

class PrivateCauseError extends Error {
  override name = 'PrivateCauseError'
  readonly #cause = secret()

  override get cause(): unknown {
    return this.#cause
  }
}

const selfReturning = (): object => {
  const user = { password: SECRET, toJSON: (): object => user }
  return user
}

/** Each held a secret that JSON wrote and masking did not reach. */
const CARRIERS: Record<string, () => unknown> = {
  'a function with a toJSON': () => Object.assign(() => 0, { toJSON: secret }),
  'a getter for cause': () => withGetter(new Error('failed'), 'cause'),
  'a getter for errors': () =>
    withGetter(
      Object.assign(new Error('failed'), { name: 'AggregateError' }),
      'errors',
      () => [secret()]
    ),
  'a getter over a private field': () => new PrivateCauseError('failed'),
  'a parameter object of an SQL query': () => ({ $password: SECRET }),
  'a toJSON that returns its object': selfReturning,
  'a typed array with a field': () =>
    Object.assign(new Uint8Array(1), secret()),
  'a typed array with a toJSON': () =>
    Object.assign(new Uint8Array(1), {
      toJSON: () => `https://app:${SECRET}@db`
    }),
  'a typed array whose class has a toJSON': () =>
    Object.setPrototypeOf(
      new Uint8Array(1),
      Object.create(Uint8Array.prototype, {
        toJSON: { value: () => `https://app:${SECRET}@db` }
      })
    )
}

const WRAPPERS: ((value: unknown) => unknown)[] = [
  value => ({ value }),
  value => [1, value],
  value => new Map([['value', value]]),
  value => new Set([value]),
  value => new Error('outer', { cause: value }),
  value => ({ toJSON: () => ({ value }) }),
  value => new AggregateError([value], 'several')
]

const written = (value: unknown): string =>
  stringifyForLog(redact({ context: { value }, message: 'saved' }))

describe('what JSON writes of a masked value', () => {
  test.each(Object.entries(CARRIERS))('hides the secret in %s', (_, make) => {
    expect(written(make())).not.toContain(SECRET)
  })

  test('hides it under any containers', () => {
    const makers = Object.values(CARRIERS)
    const leaks = Array.from({ length: 1000 }, (_, seed) => seed).filter(
      seed => {
        const { pick, upTo } = seededRandom(seed)
        let value = pick(makers)()
        for (let level = upTo(4); level > 0; level -= 1) {
          value = pick(WRAPPERS)(value)
        }
        return written(value).includes(SECRET)
      }
    )
    expect(leaks).toEqual([])
  })

  test('keeps the message of an error whose getter needs a private field', () => {
    expect(written(new PrivateCauseError('fetch failed'))).toContain(
      '"message":"fetch failed"'
    )
  })

  test('leaves bytes as they are', () => {
    const bytes = { array: new Uint8Array([1, 2]), buffer: Buffer.from('hi') }
    expect(redact(bytes)).toBe(bytes)
  })

  // Listing the items took half a second for each of these.
  test('leaves an upload as it is without listing its bytes', () => {
    const upload = { body: new Uint8Array(1_000_000) }
    const startedAt = performance.now()
    for (let round = 0; round < 5; round += 1) {
      expect(redact(upload)).toBe(upload)
    }
    expect(performance.now() - startedAt).toBeLessThan(500)
  })
})
