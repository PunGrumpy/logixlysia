import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const MASKED = '[REDACTED]'

/** The last `.`, `[ ]` or `:` segment is a sensitive name on its own. */
const MASKED_KEYS = [
  'user.password',
  'user[password]',
  'user[credentials][secret]',
  'db.password',
  'http.request.header.authorization',
  'auth.token',
  'x.api_key',
  'aws:secret',
  'error.signature',
  'http.request.header.cookie',
  'http.response.header.set-cookie',
  'user.session_id',
  'user.apikey',
  'payment[cvv]',
  'user.ssn',
  'http.request.header.x-api-key.0',
  'http.request.header.x-auth-token.0',
  'token[0]',
  'signature[0]',
  'token[]',
  // The sign in front of an SQL parameter.
  '$password',
  'where.$token',
  'params[@token]',
  'user:$token'
]

/** A sensitive word in a prefix segment, or a leaf that is not sensitive. */
const KEPT_KEYS = [
  'tokenizer.version',
  'keyboard.layout',
  'monkey.name',
  'user.name',
  'password.length',
  'k8s.secret.name',
  'jwt.alg',
  'jwt.issuer',
  'authorization.decision',
  'cache.api.key',
  'session.id',
  // No structural separator: checked as one name, as before.
  'Invalid password',
  'Missing authorization header',
  'client secret',
  // The sign is part of the name.
  'cookie@0.7.1',
  'session@latest',
  'token$'
]

describe('autoRedact checks the last part of a key joined by dots, brackets or colons', () => {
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

  test('keeps a query name whose sensitive word is not in its last part', () => {
    const url = 'https://example.com/page?a=1&secret.example.com/x=2'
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
