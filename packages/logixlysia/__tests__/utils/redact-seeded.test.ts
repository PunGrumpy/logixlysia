import { describe, expect, test } from 'bun:test'
import { redact, redactString } from '../../src/utils/redact'
import { seededRandom } from '../_helpers/seeded'

const KEYS = [
  `ghp_${'a1B2'.repeat(9)}`,
  `npm_${'Zx9k'.repeat(9)}`,
  `sk-ant-${'q7W_'.repeat(6)}`,
  'AKIAIOSFODNN7EXAMPLE',
  `xoxb-${'12345abcde'.repeat(2)}`
]
const PIECES = [
  ' ',
  '\n',
  '"',
  "'",
  '=',
  '&',
  '?',
  ';',
  ', ',
  ': ',
  'token',
  'password',
  'user[password]',
  '$1',
  'null',
  'Bearer',
  'basic',
  'dXNlcjpwYXNz',
  'hunter2',
  'https://u:p@h.example/cb',
  'alice@example.com',
  '10.0.0.1',
  '4111 1111 1111 1111',
  'port 5432',
  '\\"',
  '{"secret":"x y"}',
  'ภาษาไทย'
]
const FRAMES = '\n    at handler (/app/src/orders.ts:12:7)'
const FRAME_PIECES = [
  ...PIECES,
  '\n    at ',
  '\n    at ',
  '\n    at /forged/a.ts:1:1',
  'user.password":"'
]

/** A random text for `seed`, from pieces the masking rules look at. */
const textOf = (seed: number, pieces = PIECES): string => {
  const { pick, upTo } = seededRandom(seed)
  return Array.from({ length: 2 + upTo(9) }, () => pick(pieces)).join('')
}

/** One that starts as the name of an error, or as a pair. */
const namedTextOf = (seed: number): string => {
  const { pick } = seededRandom(seed)
  const name = pick(['password', 'token', 'TypeError'])
  return `${name}${pick([': ', ':', ' '])}${pick(['=', ' =', ''])}${textOf(seed)}`
}

const errorOf = (message: string, name = 'Error: '): Error =>
  Object.assign(new Error(message), { stack: `${name}${message}${FRAMES}` })

/** Each left a value in the stack that the message masked. */
const PINNED = [6439, 8326]
/** In each the stack was cut at such a line, inside a name, and showed the value. */
const PINNED_FRAMES = [5034, 11_910, 17_777]

describe('the message inside a masked stack', () => {
  test.each([
    ['', PIECES, PINNED],
    [' when a line of it reads like a frame', FRAME_PIECES, PINNED_FRAMES]
  ])('reads as the masked message does%s', (_name, pieces, pinned) => {
    const different = [
      ...pinned,
      ...Array.from({ length: 2000 }, (_, seed) => seed)
    ].filter(seed => {
      const error = redact(errorOf(textOf(seed, pieces)))
      return error.stack !== `Error: ${error.message}${FRAMES}`
    })
    expect(different).toEqual([])
  })

  test('reads as the text does without its frames', () => {
    const different = Array.from({ length: 3000 }, (_, seed) => seed).filter(
      seed => {
        const error = namedTextOf(seed)
        const masked = redact({ error }).error
        return (
          redact({ error: `${error}${FRAMES}` }).error !== `${masked}${FRAMES}`
        )
      }
    )
    expect(different).toEqual([])
  })

  // The digits and signs in a name once made the stack be read as one text.
  test.each([
    'Error: ',
    'OAuth2RequestError: ',
    'S3ServiceException: ',
    'TypeError [ERR_INVALID_ARG_TYPE]: ',
    'Error [HttpError]: ',
    ''
  ])('masks a form pair at the start of the message after "%s"', name => {
    for (const patterns of [undefined, [/\bord_\w+/gu]]) {
      const read = (text: string) => redact(errorOf(text, name), { patterns })
      const form = read("password=it's-mine&user=bob")
      expect(form.message).toBe('password=[REDACTED]&user=bob')
      expect(form.stack).toBe(`${name}${form.message}${FRAMES}`)
      const nested = read('user[password]=$1&page=2')
      expect(nested.message).toBe('user[password]=[REDACTED]&page=2')
      expect(nested.stack).toBe(`${name}${nested.message}${FRAMES}`)
    }
  })

  const PEM_BEGIN = '-----BEGIN PRIVATE KEY-----'
  test.each([
    ['a key that touches the name', KEYS[0]?.slice(1), KEYS[0], '[REDACTED]'],
    [
      'the value of a pair that the name begins',
      '=hunter2',
      'password: =hunter2',
      'password: =[REDACTED]'
    ],
    [
      'the value that a shorter message leaves out',
      'token',
      'Error: token=hunter2',
      'Error: token=[REDACTED]'
    ]
  ])('masks %s', (_name, message, head, masked) => {
    const error = Object.assign(new Error(message), {
      stack: `${head}${FRAMES}`
    })
    expect(redact(error).stack).toBe(`${masked}${FRAMES}`)
  })

  test('masks a private key that ends below a line like a frame', () => {
    const error = Object.assign(new Error(PEM_BEGIN), {
      stack: `Error: ${PEM_BEGIN}${FRAMES}\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----`
    })
    expect(redact(error).stack).toBe('Error: [REDACTED]')
  })
})

describe('a key that runs into the text beside it', () => {
  test.each(KEYS)('masks %s after a line of dashes', key => {
    const text = `-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----${key}`
    expect(redactString(text)).not.toContain(key)
  })

  test.each(KEYS.filter(key => !key.startsWith('AKIA')))(
    'masks the password of a URL whose scheme touches %s',
    key => {
      const text = `${key}postgres://app:hunter2@db.internal/orders`
      expect(redactString(text)).not.toContain('hunter2')
    }
  )
})

describe('patterns of the caller', () => {
  test.each([
    ['the name', /Order\w+/gu, '[REDACTED]: failed for bob'],
    ['the name and the message', /Error: \w+/gu, 'Order[REDACTED] for bob'],
    ['the message', /bob/gu, 'OrderError: failed for [REDACTED]']
  ])('mask %s in a stack', (_place, pattern, masked) => {
    const error = errorOf('failed for bob', 'OrderError: ')
    expect(redact(error, { patterns: [pattern] }).stack).toBe(
      `${masked}${FRAMES}`
    )
  })

  test('mask a match that runs from the message into the frames', () => {
    const error = errorOf('failed for bob')
    expect(redact(error, { patterns: [/bob\s+at \w+/gu] }).stack).toBe(
      'Error: failed for [REDACTED] (/app/src/orders.ts:12:7)'
    )
    expect(redact(error, { patterns: [/orders\.ts/gu] }).stack).toBe(
      'Error: failed for bob\n    at handler (/app/src/[REDACTED]:12:7)'
    )
  })

  test('do not mask a marker again', () => {
    const patterns = [/\d{4}/gu, /[A-Z]{8}/gu]
    expect(redactString('order 1234 by ALICIAAB', patterns)).toBe(
      'order [REDACTED] by [REDACTED]'
    )
  })
})
