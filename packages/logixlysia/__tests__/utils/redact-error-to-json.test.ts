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

  test('keeps its class', () => {
    const { failure } = redact({ failure: new LoginError('fake-hunter2') })
    expect(failure).toBeInstanceOf(LoginError)
  })
})
