import { describe, expect, test } from 'bun:test'
import { redactRequest, redactString } from '../../src/utils/redact'

describe('an email in another alphabet', () => {
  test.each([
    ['info@müller.de', '[REDACTED]'],
    ['no account josé@example.com', 'no account [REDACTED]'],
    ['no account jose\u0301@example.com', 'no account [REDACTED]'],
    ['почта@пример.рф', '[REDACTED]'],
    ['info@例え.jpです', '[REDACTED]です'],
    // No space ends the prose around these.
    ['ติดต่อjohn@example.comครับ', 'ติดต่อ[REDACTED]ครับ'],
    ['john@example.comครับ.ขอบคุณ', '[REDACTED]ครับ.ขอบคุณ'],
    ['邮箱john@example.com。', '邮箱[REDACTED]。']
  ])('%s', (text, masked) => {
    expect(redactString(text)).toBe(masked)
  })
})

describe('a token without a signature', () => {
  const header = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0'

  test.each([
    `${header}..48V1_ALb6US04U3b.5eym8TW_c8SuK0lt.XFBoMYUZodetZdvTiFvSkQ`,
    `${header}.OKOawDo13gRp2ojaHV7L.48V1_ALb6US04U3b.5eym8TW.XFBoMYUZodet`,
    'eyJhbGciOiJub25lIn0.eyJzdWIiOiJhbGljZSJ9.'
  ])('masks %s', token => {
    expect(redactString(`session ${token} expired`)).toBe(
      'session [REDACTED] expired'
    )
  })
})

test('an escape that is not valid does not hide the rest of a path', () => {
  const { url } = redactRequest(new Request('http://h/u/jo%40x.com%zz/list'))
  expect(url).toBe('http://h/u/%5BREDACTED%5D%25zz/list')
})

test('an escape that is not valid does not hide the names beside it', () => {
  expect(redactString('/cb?%FF=1&token=abc')).toBe('/cb?%FF=1&token=[REDACTED]')
})

const pem = (kind: string): string => `-----${kind} PRIVATE KEY-----`

test('a private key is masked in front of one that was cut off', () => {
  expect(
    redactString(
      `a ${pem('BEGIN')}\nMIIabc\n${pem('END')} b ${pem('BEGIN')}\nMIIdef`
    )
  ).toBe('a [REDACTED] b [REDACTED]')
})

test('a short word after "basic" is no credential', () => {
  expect(redactString('a basic 2fa setup')).toBe('a basic 2fa setup')
})
