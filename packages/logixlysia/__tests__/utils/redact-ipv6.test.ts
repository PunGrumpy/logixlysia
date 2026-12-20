import { describe, expect, test } from 'bun:test'
import { redactString } from '../../src/utils/redact'

const SEED = 20_261_220
const CASES = 20_000
const MAX_PIECES = 24
// Only hex letters, colons and separators, so no other redaction rule applies.
const PIECES = ['a', 'bf', 'fade', 'fades', ':', ':', ':', ':', '::', ' ', '[']

const ADDRESS =
  /(?<![\w:])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?|::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6}))(?![\w:])/gu

const randomFrom = (seed: number) => {
  let state = seed
  return (below: number): number => {
    state = (state * 48_271) % 2_147_483_647
    return state % below
  }
}

describe('IPv6 redaction', () => {
  test('masks exactly what the address pattern matches', () => {
    const pick = randomFrom(SEED)
    let masked = 0
    for (let index = 0; index < CASES; index += 1) {
      const text = Array.from(
        { length: 1 + pick(MAX_PIECES) },
        () => PIECES[pick(PIECES.length)]
      ).join('')
      const expected = text.replaceAll(ADDRESS, '[REDACTED]')
      masked += expected === text ? 0 : 1
      expect(redactString(text)).toBe(expected)
    }
    expect(masked).toBeGreaterThan(CASES / 20)
  })

  test.each([
    '2001:db8:85a3:8d3:1319:8a2e:370:7348',
    'at [2001:0db8:85a3:0000:0000:8a2e:0370:7334]:443',
    'a:1:2 then fe80:1:2:3:4:5:6:7',
    '::1',
    'fe80::'
  ])('masks the address in %p', text => {
    expect(redactString(text)).toContain('[REDACTED]')
  })
})
