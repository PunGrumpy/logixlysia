import { describe, expect, test } from 'bun:test'
import { redactString } from '../../src/utils/redact'
import { seededRandom } from '../_helpers/seeded'

const MASKED = '[REDACTED]'
const KEY = `ghp_${'a1B2'.repeat(9)}`

/** None can match in a marker, so running them one by one shows what they mask. */
const PATTERNS = [
  /\d{4}/gu,
  /\d{4} \w+/gu,
  /\d{4} \w+:/gu,
  /cust_\w+/gu,
  /cust_\w+ \w+/gu,
  /cust_\w+\?\w+=/gu,
  /\w+@/gu,
  /[?&]\w+=/gu
]
const PIECES = [
  ' ',
  ' ',
  '\n',
  '1234',
  '98765',
  'cust_42',
  'cust_7 ',
  'Bearer abcdefg1',
  'Basic dXNlcjpwdw==',
  'postgres://app:hunter2@db/x',
  'ann@example.com',
  '?token=abc123',
  '&password=x',
  'words '
]

/** What the docs promise for a text without a key: each pattern reads what the ones before it left. */
const oneByOne = (text: string, patterns: readonly RegExp[]): string => {
  let left = text
  for (const pattern of patterns) {
    left = left.replaceAll(pattern, MASKED)
  }
  return redactString(left)
}

/** On these a secret that a built-in rule masks was printed. */
const PINNED: readonly (readonly [string, readonly RegExp[], string])[] = [
  [
    'pin 1234 Bearer abcdefg1',
    [/\d{4}/gu, /\d{4} \w+/gu],
    'pin [REDACTED] Bearer [REDACTED]'
  ],
  [
    'job 1234 postgres://app:hunter2@db/x',
    [/\d{4}/gu, /\d{4} \w+:/gu],
    'job [REDACTED] postgres://app:[REDACTED]@db/x'
  ],
  [
    'GET /cust_42?token=abc123',
    [/cust_\w+/gu, /cust_\w+\?\w+=/gu],
    'GET /[REDACTED]?token=[REDACTED]'
  ]
]

describe('several redactPatterns on a text without a key', () => {
  test.each(PINNED)('%s', (text, patterns, masked) => {
    expect(redactString(text, patterns)).toBe(masked)
  })

  test('mask what they mask one by one', () => {
    const different = Array.from({ length: 3000 }, (_, seed) => seed).filter(
      seed => {
        const { pick, upTo } = seededRandom(seed)
        const text = Array.from({ length: 2 + upTo(7) }, () =>
          pick(PIECES)
        ).join('')
        const patterns = Array.from({ length: 1 + upTo(3) }, () =>
          pick(PATTERNS)
        )
        return redactString(text, patterns) !== oneByOne(text, patterns)
      }
    )
    expect(different).toEqual([])
  })
})

test('a pattern can match more often than a call takes arguments', () => {
  const digits = 700_000
  const masked = redactString(`${KEY} ${'7'.repeat(digits)}`, [/\d/gu])
  expect(masked.length).toBe(MASKED.length * (digits + 1) + 1)
  // Under a second of work, which a busy machine stretches past Bun's 5 seconds.
}, 60_000)
