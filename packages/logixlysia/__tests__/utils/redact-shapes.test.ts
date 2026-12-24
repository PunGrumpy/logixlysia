import { describe, expect, test } from 'bun:test'
import { redactRequest, redactString } from '../../src/utils/redact'

describe('an email in another alphabet', () => {
  test.each([
    ['info@müller.de', '[REDACTED]'],
    ['no account josé@example.com', 'no account [REDACTED]'],
    ['no account jose\u0301@example.com', 'no account [REDACTED]'],
    ['no account Jose\u0301Luis@example.com', 'no account [REDACTED]'],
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

const SIGNED_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbm4ifQ.dBjftJeZ4CVPmB92K27uhbUJU1p1r'

describe('a secret with no space between it and an address', () => {
  const SECRETS = [
    '4111 1111 1111 1111',
    '4111111111111111',
    'DE89 3704 0044 0532 0130 00',
    '10.20.30.40',
    '2001:db8::8a2e:370:7334',
    SIGNED_TOKEN,
    `ghp_${'a1B2'.repeat(9)}`
  ]
  const LOCAL_PARTS = ['é', '请联系', 'ติดต่อ', 'почта', 'é.жук']
  const BEFORE = ['', 'บัตร ', '卡号', '(', '\n']

  test('is masked whole', () => {
    const shown = SECRETS.flatMap(secret =>
      LOCAL_PARTS.flatMap(local =>
        BEFORE.map(before =>
          redactString(`${before}${secret}${local}@example.com`)
        )
      )
    ).filter(text => /\w/u.test(text.replaceAll('[REDACTED]', '')))
    expect(shown).toEqual([])
  })

  // The end of each is a card number or an address too.
  test.each(['608-4046050732410', '67 59853224146532', '0.0.1.0::'])(
    'is masked whole after one: %s',
    secret => {
      expect(redactString(`ann@example.com${secret}`)).toBe(
        '[REDACTED][REDACTED]'
      )
    }
  )

  test('is masked as the domain too', () => {
    expect(redactString(`log ann@${SIGNED_TOKEN} out`)).toBe(
      'log [REDACTED] out'
    )
  })
})

describe('a token without a signature', () => {
  const header = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0'

  test.each([
    `${header}..48V1_ALb6US04U3b.5eym8TW_c8SuK0lt.XFBoMYUZodetZdvTiFvSkQ`,
    `${header}.OKOawDo13gRp2ojaHV7L.48V1_ALb6US04U3b.5eym8TW.XFBoMYUZodet`,
    'eyJhbGciOiJub25lIn0.eyJzdWIiOiJhbGljZSJ9.',
    // The first two parts of the token after it made up its five.
    `eyJv1.a.b.${SIGNED_TOKEN}`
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

test('an escape that is not valid does not hide the name it is in', () => {
  expect(redactString('/a?100%%20Password=abc')).toBe(
    '/a?100%%20Password=[REDACTED]'
  )
  const { headers, url } = redactRequest(
    new Request('http://h/a;%zz%20Token=abc', {
      headers: { referer: '/a?%zz%20Token=abc' }
    })
  )
  expect(url).toBe('http://h/a;%zz%20Token=[REDACTED]')
  expect(headers.get('referer')).toBe('/a?%zz%20Token=redacted')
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
