import { describe, expect, test } from 'bun:test'
import { sanitizeLogText } from '../../src/utils/sanitize'

const LAST_SINGLE_UNIT_CODE_POINT = 0xff_ff

const isReferenceControl = (code: number): boolean =>
  code <= 8 || (code >= 11 && code <= 31) || (code >= 127 && code <= 159)

const REFERENCE_INVISIBLE = new Set([
  0x06_1c, 0x20_0b, 0x20_0e, 0x20_0f, 0x20_28, 0x20_29, 0x20_2a, 0x20_2b,
  0x20_2c, 0x20_2d, 0x20_2e, 0x20_60, 0x20_66, 0x20_67, 0x20_68, 0x20_69,
  0xfe_ff
])

const referenceSanitize = (value: string, maxLength = 2048): string => {
  const escaped = value
    .replaceAll('\r', String.raw`\r`)
    .replaceAll('\n', String.raw`\n`)
    .replaceAll('\t', String.raw`\t`)

  let out = ''
  for (const char of escaped) {
    const code = char.codePointAt(0) ?? 0
    if (REFERENCE_INVISIBLE.has(code)) {
      out += `\\u${code.toString(16).padStart(4, '0')}`
    } else if (!isReferenceControl(code)) {
      out += char
    }
  }

  if (out.length > maxLength) {
    const splitsPair =
      (out.codePointAt(maxLength - 1) ?? 0) > LAST_SINGLE_UNIT_CODE_POINT
    out = `${out.slice(0, splitsPair ? maxLength - 1 : maxLength)}…`
  }
  return out
}

const range = (first: number, last: number): string[] =>
  Array.from({ length: last - first + 1 }, (_, index) =>
    String.fromCodePoint(first + index)
  )

const RANDOM_POOL = [
  ...'abcXYZ019 /:',
  '\r',
  '\n',
  '\t',
  ...range(0x00, 0x1f),
  ...range(0x7f, 0x9f),
  ...[...REFERENCE_INVISIBLE].map(code => String.fromCodePoint(code)),
  String.fromCodePoint(0x1_f6_00),
  String.fromCodePoint(0xd8_00),
  String.fromCodePoint(0xdc_00),
  '…'
]

const RANDOM_LIMITS = [0, 1, 2, 5, 6, 7, 64, 2048, Number.POSITIVE_INFINITY]

describe('sanitizeLogText', () => {
  test('leaves clean text unchanged', () => {
    expect(sanitizeLogText('hello world')).toBe('hello world')
  })

  test('escapes newlines as literal \\n', () => {
    expect(sanitizeLogText('line1\nline2')).toBe('line1\\nline2')
  })

  test('escapes carriage returns as literal \\r', () => {
    expect(sanitizeLogText('line1\rline2')).toBe('line1\\rline2')
  })

  test('escapes tabs as literal \\t', () => {
    expect(sanitizeLogText('a\tb')).toBe('a\\tb')
  })

  test('strips ANSI escape sequences', () => {
    const esc = String.fromCodePoint(27)
    expect(sanitizeLogText(`${esc}[31mred`)).toBe('[31mred')
  })

  test('strips NUL bytes', () => {
    const nul = String.fromCodePoint(0)
    expect(sanitizeLogText(`a${nul}b`)).toBe('ab')
  })

  test('truncates long strings to maxLength plus ellipsis', () => {
    const longText = 'x'.repeat(10_000)
    const result = sanitizeLogText(longText)
    expect(result.length).toBe(2049)
    expect(result.startsWith('x'.repeat(2048))).toBe(true)
    expect(result.endsWith('…')).toBe(true)
  })

  test('respects a custom maxLength', () => {
    const result = sanitizeLogText('abcdefghij', 5)
    expect(result).toBe('abcde…')
  })

  test('serializes an object', () => {
    expect(sanitizeLogText({ error: 'x' })).toBe('{"error":"x"}')
  })

  test('turns undefined into an empty string', () => {
    const nothing: unknown = undefined
    expect(sanitizeLogText(nothing)).toBe('')
  })

  test('stringifies a number', () => {
    expect(sanitizeLogText(42)).toBe('42')
  })

  test('escapes the line and paragraph separators', () => {
    const input = `a${String.fromCodePoint(0x20_28)}b${String.fromCodePoint(0x20_29)}c`
    expect(sanitizeLogText(input)).toBe(String.raw`a\u2028b\u2029c`)
  })

  test('escapes bidirectional controls', () => {
    const codes = [
      0x20_2a, 0x20_2b, 0x20_2c, 0x20_2d, 0x20_2e, 0x20_66, 0x20_67, 0x20_68,
      0x20_69, 0x20_0e, 0x20_0f, 0x06_1c
    ]
    for (const code of codes) {
      const hex = code.toString(16).padStart(4, '0')
      expect(sanitizeLogText(`x${String.fromCodePoint(code)}y`)).toBe(
        `x\\u${hex}y`
      )
    }
  })

  test('escapes the zero-width space, the word joiner and the byte order mark', () => {
    const input = `a${String.fromCodePoint(0x20_0b)}b${String.fromCodePoint(0xfe_ff)}c${String.fromCodePoint(0x20_60)}d`
    expect(sanitizeLogText(input)).toBe(String.raw`a\u200bb\ufeffc\u2060d`)
  })

  test('escapes a byte order mark after half a surrogate pair', () => {
    const half = String.fromCodePoint(0xd8_3e)
    const mark = String.fromCodePoint(0xfe_ff)
    expect(sanitizeLogText(`${half}${mark}`)).toBe(
      `${half}${String.raw`\ufeff`}`
    )
  })

  test('keeps joiners inside an emoji sequence and in text', () => {
    const family = `${String.fromCodePoint(0x1_f4_68)}${String.fromCodePoint(0x20_0d)}${String.fromCodePoint(0x1_f4_69)}`
    const word = `a${String.fromCodePoint(0x20_0c)}b`
    expect(sanitizeLogText(family)).toBe(family)
    expect(sanitizeLogText(word)).toBe(word)
  })

  test('does not cut a surrogate pair at the limit', () => {
    const emoji = String.fromCodePoint(0x1_f6_00)
    expect(sanitizeLogText(`${'a'.repeat(2047)}${emoji}`)).toBe(
      `${'a'.repeat(2047)}…`
    )
    expect(sanitizeLogText(`ab${emoji}c`, 3)).toBe('ab…')
    expect(sanitizeLogText(emoji, 1)).toBe('…')
    expect(sanitizeLogText(`a${emoji}x`, 3)).toBe(`a${emoji}…`)
  })

  test('cuts at the limit whatever follows it', () => {
    const nul = String.fromCodePoint(0)
    expect(sanitizeLogText(`${'x'.repeat(10_000)}${nul}\n`)).toBe(
      `${'x'.repeat(2048)}…`
    )
  })

  test('escapes before cutting, so an escape counts toward the limit', () => {
    const zeroWidthSpace = String.fromCodePoint(0x20_0b)
    expect(sanitizeLogText('a\nb', 2)).toBe('a\\…')
    expect(sanitizeLogText(`${zeroWidthSpace}x`, 3)).toBe('\\u2…')
  })

  test('keeps a lone surrogate', () => {
    const input = `a${String.fromCodePoint(0xd8_00)}b`
    expect(sanitizeLogText(input)).toBe(input)
  })

  test('matches the character-by-character definition on random text', () => {
    let seed = 0x5e_ed
    const pick = (bound: number): number => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % bound
    }
    const mismatches: string[] = []
    for (let round = 0; round < 5000; round += 1) {
      const length = pick(301)
      let input = ''
      for (let index = 0; index < length; index += 1) {
        input += RANDOM_POOL[pick(RANDOM_POOL.length)]
      }
      const limit = RANDOM_LIMITS[pick(RANDOM_LIMITS.length)]
      if (sanitizeLogText(input, limit) !== referenceSanitize(input, limit)) {
        mismatches.push(JSON.stringify({ input, limit }))
      }
    }
    expect(mismatches).toEqual([])
  })
})
