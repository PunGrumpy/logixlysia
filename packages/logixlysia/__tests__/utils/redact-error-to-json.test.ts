import { describe, expect, test } from 'bun:test'
import { stringifyForLog } from '../../src/utils/json'
import { redact } from '../../src/utils/redact'

class LoginError extends Error {
  readonly input: string

  constructor(input: string) {
    super('login failed')
    this.name = 'LoginError'
    this.input = input
  }

  toJSON(): Record<string, unknown> {
    return { name: 'LoginError', password: this.input }
  }
}

/** The prototype of a class whose `toJSON()` returns the error itself. */
const selfReturning = Object.create(Error.prototype, {
  toJSON: {
    value(this: Error) {
      return this
    }
  }
}) as Error

describe('an error with a toJSON method', () => {
  test('is redacted as what it serializes to', () => {
    const record = { context: { failure: new LoginError('fake-hunter2') } }
    const line = stringifyForLog(redact(record))
    expect(line).not.toContain('fake-hunter2')
  })

  test.each(['message', 'stack'])(
    'hides a secret named in the text of its `%s`',
    key => {
      const failure = Object.assign(new Error('x'), {
        toJSON: () => ({ [key]: 'connect failed: password=fake-hunter2' })
      })
      const line = stringifyForLog(redact({ failure }))
      expect(line).toContain('connect failed')
      expect(line).not.toContain('fake-hunter2')
    }
  )

  test('hides a secret in its text when the method returns the error', () => {
    const own = new Error('connect failed: password=fake-hunter2')
    const extended = new Error('password=fake-hunter2')
    const failures = [
      Object.assign(own, { toJSON: () => own }),
      Object.assign(extended, { retries: 1, toJSON: () => extended }),
      Object.setPrototypeOf(
        new Error('connect failed: password=fake-hunter2'),
        selfReturning
      ) as Error
    ]
    for (const failure of failures) {
      for (const data of [{ failure }, { error: failure }, failure]) {
        const line = stringifyForLog(redact(data))
        expect(line).not.toContain('fake-hunter2')
      }
    }
  })

  test('keeps its class', () => {
    const { failure } = redact({ failure: new LoginError('fake-hunter2') })
    expect(failure).toBeInstanceOf(LoginError)
  })
})
