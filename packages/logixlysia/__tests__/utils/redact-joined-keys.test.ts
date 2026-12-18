import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const MASKED = '[REDACTED]'

const MASKED_KEYS = [
  'user.password',
  'user[password]',
  'user[credentials][secret]',
  'db.password',
  'http.request.header.authorization',
  'auth.token',
  'x.api_key',
  'aws:secret',
  'client secret',
  'password.length'
]

const KEPT_KEYS = [
  'tokenizer.version',
  'keyboard.layout',
  'monkey.name',
  'user.name'
]

describe('autoRedact reads a key joined by dots, brackets, colons or spaces', () => {
  for (const key of MASKED_KEYS) {
    test(`masks ${key}`, () => {
      expect(redact({ [key]: 'v' })).toEqual({ [key]: MASKED })
    })
  }

  for (const key of KEPT_KEYS) {
    test(`keeps ${key}`, () => {
      expect(redact({ [key]: 'v' })).toEqual({ [key]: 'v' })
    })
  }

  test('masks a bracket name in a query string', () => {
    const masked = redact(
      'https://example.com/login?user%5Bpassword%5D=hunter2'
    )
    expect(masked).not.toContain('hunter2')
    expect(masked).toContain('user%5Bpassword%5D=')
  })

  test('masks a dotted name in a query string', () => {
    const masked = redact('https://example.com/login?user.password=hunter2')
    expect(masked).toBe(`https://example.com/login?user.password=${MASKED}`)
  })

  test('keeps a URL whose path, not its query, holds a sensitive word', () => {
    const url = 'https://example.com/user.password.reset/page?a=1'
    expect(redact(url)).toBe(url)
  })
})

describe('redactKeys still compares a dotted entry as a whole name', () => {
  test('does not treat a dotted entry as a path', () => {
    expect(
      redact({ context: { userId: 1 } }, { keys: ['context.userId'] })
    ).toEqual({ context: { userId: 1 } })
  })

  test('masks a key spelled exactly as the dotted entry', () => {
    expect(
      redact<Record<string, unknown>>(
        { 'context.userId': 1 },
        { keys: ['context.userId'] }
      )
    ).toEqual({ 'context.userId': MASKED })
  })
})
