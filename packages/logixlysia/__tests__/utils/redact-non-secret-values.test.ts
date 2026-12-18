import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const SENSITIVE_KEYS = ['hasPassword', 'passwordSet', 'mfaToken', 'secret']
const KEPT_VALUES = [true, false, null, undefined]
const MASKED_VALUES = ['hunter2', 1234, { nested: 'x' }, ['x']]

const recordOf = (value: unknown): Record<string, unknown> =>
  Object.fromEntries(SENSITIVE_KEYS.map(key => [key, value]))

const mapOf = (value: unknown): Map<unknown, unknown> =>
  new Map(SENSITIVE_KEYS.map(key => [key, value]))

const flipping = (first: unknown): (() => unknown) => {
  let reads = 0
  return () => {
    reads += 1
    return reads === 1 ? first : 'super-secret'
  }
}

describe('autoRedact keeps a value that cannot hold a secret', () => {
  describe('plain record', () => {
    for (const value of KEPT_VALUES) {
      test(`keeps ${String(value)}`, () => {
        const result = redact(recordOf(value))
        for (const key of SENSITIVE_KEYS) {
          expect(key in result).toBe(true)
          expect(result[key]).toBe(value)
        }
      })
    }

    for (const value of MASKED_VALUES) {
      test(`masks ${JSON.stringify(value)}`, () => {
        const result = redact(recordOf(value))
        for (const key of SENSITIVE_KEYS) {
          expect(result[key]).toBe('[REDACTED]')
        }
      })
    }

    test('returns the same record when its sensitive keys hold only booleans', () => {
      const input = {
        hasPassword: true,
        mfaToken: null,
        passwordSet: false,
        tokenRevoked: true,
        user: 'ada'
      }
      expect(redact(input)).toBe(input)
    })
  })

  describe('Error own properties', () => {
    for (const value of KEPT_VALUES) {
      test(`keeps ${String(value)}`, () => {
        const error = Object.assign(new Error('boom'), recordOf(value))
        const result = redact(error) as unknown as Record<string, unknown>
        for (const key of SENSITIVE_KEYS) {
          expect(result[key]).toBe(value)
        }
      })
    }

    for (const value of MASKED_VALUES) {
      test(`masks ${JSON.stringify(value)}`, () => {
        const error = Object.assign(new Error('boom'), recordOf(value))
        const result = redact(error) as unknown as Record<string, unknown>
        for (const key of SENSITIVE_KEYS) {
          expect(result[key]).toBe('[REDACTED]')
        }
      })
    }
  })

  describe('Map', () => {
    for (const value of KEPT_VALUES) {
      test(`keeps ${String(value)}`, () => {
        const result = redact(mapOf(value))
        for (const key of SENSITIVE_KEYS) {
          expect(result.has(key)).toBe(true)
          expect(result.get(key)).toBe(value)
        }
      })
    }

    for (const value of MASKED_VALUES) {
      test(`masks ${JSON.stringify(value)}`, () => {
        const result = redact(mapOf(value))
        for (const key of SENSITIVE_KEYS) {
          expect(result.get(key)).toBe('[REDACTED]')
        }
      })
    }
  })

  describe('a key listed in redactKeys', () => {
    test('masks a boolean in a record', () => {
      const input: Record<string, unknown> = { isAdmin: true }
      expect(redact(input, { keys: ['isAdmin'] })).toEqual({
        isAdmin: '[REDACTED]'
      })
    })

    test('masks null in a record', () => {
      const input: Record<string, unknown> = { isAdmin: null }
      expect(redact(input, { keys: ['isAdmin'] })).toEqual({
        isAdmin: '[REDACTED]'
      })
    })

    test('masks a boolean in a Map', () => {
      const result = redact(new Map<string, unknown>([['isAdmin', false]]), {
        keys: ['isAdmin']
      })
      expect(result.get('isAdmin')).toBe('[REDACTED]')
    })

    test('masks a boolean on an Error', () => {
      const error = Object.assign(new Error('boom'), { isAdmin: true })
      const result = redact(error, { keys: ['isAdmin'] }) as unknown as Record<
        string,
        unknown
      >
      expect(result.isAdmin).toBe('[REDACTED]')
    })

    test('masks a boolean under a listed name that is also built in', () => {
      const input: Record<string, unknown> = { hasPassword: true }
      expect(redact(input, { keys: ['hasPassword'] })).toEqual({
        hasPassword: '[REDACTED]'
      })
    })
  })

  describe('a getter under a sensitive key', () => {
    for (const first of [null, true]) {
      test(`masks a getter that returns ${String(first)} first`, () => {
        const read = flipping(first)
        const input = {
          get token() {
            return read()
          }
        }
        const result = redact(input) as Record<string, unknown>
        expect(JSON.stringify(result)).not.toContain('super-secret')
        expect(result.token).toBe('[REDACTED]')
      })

      test(`masks a getter that returns ${String(first)} first beside another key`, () => {
        const read = flipping(first)
        const input = {
          email: 'a@b.com',
          get token() {
            return read()
          }
        }
        const result = redact(input) as Record<string, unknown>
        expect(JSON.stringify(result)).not.toContain('super-secret')
        expect(result.token).toBe('[REDACTED]')
      })
    }

    test('keeps null in a data property and returns the same record', () => {
      const input = { token: null }
      const result = redact(input)
      expect(result).toBe(input)
      expect(result.token).toBeNull()
    })
  })
})
