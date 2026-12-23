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
