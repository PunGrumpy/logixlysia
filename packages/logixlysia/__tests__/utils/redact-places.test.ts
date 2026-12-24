import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const PAIR = 'password=hunter2'

const failure = (fields: object = {}): Error =>
  Object.assign(new Error('failed'), fields)

// `password=hunter2` is a secret in the text of an error and prose elsewhere.
describe('a bare pair is masked in the text of an error only', () => {
  test('the message of a line that has no error keeps it', () => {
    expect(redact({ message: PAIR })).toEqual({ message: PAIR })
    const line = { context: { ok: true }, error: null, message: PAIR }
    expect(redact(line)).toBe(line)
  })

  test.each([
    ['thrown', { error: failure() }],
    ['logged as `error`', { context: { error: failure() } }],
    ['logged as `err`', { context: { err: failure() } }],
    ['logged under another name', { context: { reason: failure() } }]
  ])('the message of a line with an error %s loses it', (_place, line) => {
    expect(redact({ ...line, message: PAIR }).message).toBe(
      'password=[REDACTED]'
    )
  })

  test('a field of an error keeps it, and its message and cause lose it', () => {
    const error = redact(
      failure({ cause: PAIR, detail: PAIR, message: PAIR })
    ) as Error & { detail: string }
    expect(error.detail).toBe(PAIR)
    expect(error.message).toBe('password=[REDACTED]')
    expect(error.cause).toBe('password=[REDACTED]')
  })
})

test('a secret in a stack frame is masked each time it is logged', () => {
  const stack = [
    'Error: failed',
    '    at load (https://app:hunter2@cdn.example/app.js:1:1)',
    '    at run (/srv/app.ts:2:2)'
  ].join('\n')
  const masked = stack.replace('hunter2', '[REDACTED]')
  const read = () => redact({ error: failure({ stack }) }).error.stack
  expect([read(), read()]).toEqual([masked, masked])
})
