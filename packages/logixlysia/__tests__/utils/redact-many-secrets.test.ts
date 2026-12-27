import { expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

test('an array keeps every secret in it masked, not only the last', () => {
  const { sent } = redact({
    sent: ['to ada@example.com', 'ok', 'to bob@example.com', 'done']
  })
  expect(sent).toEqual(['to [REDACTED]', 'ok', 'to [REDACTED]', 'done'])
})

test('a quoted value that was cut off ends at its line', () => {
  const { error } = redact({
    error: new Error('sent "password": "fake-hunter2\nretry in 5 seconds')
  })
  expect(error.message).toBe('sent "password": "[REDACTED]\nretry in 5 seconds')
})

test('a stray quote on one line does not expose a value on the next', () => {
  const { error } = redact({
    error: new Error(`5" pipe\npassword=" fake-hunter2"`)
  })
  expect(error.message).toBe(`5" pipe\npassword="[REDACTED]"`)
})

test.each([
  ['$secret=@{password="fake-hunter2"}', '$secret=[REDACTED]"[REDACTED]"}'],
  ["secret={password='fake-hunter2'}", "secret=[REDACTED]'[REDACTED]'}"],
  ['$token = f(secret="fake-hunter2")', '$token = [REDACTED]"[REDACTED]")']
])(
  'a value that is cut at a quote does not hide the name before it: %s',
  (text, masked) => {
    expect(redact({ error: new Error(text) }).error.message).toBe(masked)
  }
)

test('a Date stays a Date', () => {
  const at = new Date(0)
  expect(redact({ at }).at).toBe(at)
})
