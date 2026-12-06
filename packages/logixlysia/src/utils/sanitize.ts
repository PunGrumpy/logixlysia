import { stringifyForLog } from './json'

const isControlCodePoint = (code: number): boolean =>
  code <= 8 || (code >= 11 && code <= 31) || (code >= 127 && code <= 159)

const ARABIC_LETTER_MARK = 0x06_1c
const ZERO_WIDTH_SPACE = 0x20_0b
const LEFT_TO_RIGHT_MARK = 0x20_0e
const RIGHT_TO_LEFT_MARK = 0x20_0f
const LINE_SEPARATOR = 0x20_28
const PARAGRAPH_SEPARATOR = 0x20_29
const WORD_JOINER = 0x20_60
const BIDI_EMBEDDING_FIRST = 0x20_2a
const BIDI_EMBEDDING_LAST = 0x20_2e
const BIDI_ISOLATE_FIRST = 0x20_66
const BIDI_ISOLATE_LAST = 0x20_69
const BYTE_ORDER_MARK = 0xfe_ff
const LAST_SINGLE_UNIT_CODE_POINT = 0xff_ff

const isInvisibleCodePoint = (code: number): boolean =>
  code === ARABIC_LETTER_MARK ||
  code === ZERO_WIDTH_SPACE ||
  code === LEFT_TO_RIGHT_MARK ||
  code === RIGHT_TO_LEFT_MARK ||
  code === LINE_SEPARATOR ||
  code === PARAGRAPH_SEPARATOR ||
  code === WORD_JOINER ||
  (code >= BIDI_EMBEDDING_FIRST && code <= BIDI_EMBEDDING_LAST) ||
  (code >= BIDI_ISOLATE_FIRST && code <= BIDI_ISOLATE_LAST) ||
  code === BYTE_ORDER_MARK

const escapeCodePoint = (code: number): string =>
  `\\u${code.toString(16).padStart(4, '0')}`

export const toText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  if (value === null || value === undefined) {
    return ''
  }
  if (typeof value === 'object') {
    return stringifyForLog(value)
  }
  return String(value)
}

export const sanitizeLogText = (value: unknown, maxLength = 2048): string => {
  const escaped = toText(value)
    .replaceAll('\r', String.raw`\r`)
    .replaceAll('\n', String.raw`\n`)
    .replaceAll('\t', String.raw`\t`)

  let out = ''
  for (const char of escaped) {
    const code = char.codePointAt(0) ?? 0
    if (isInvisibleCodePoint(code)) {
      out += escapeCodePoint(code)
    } else if (!isControlCodePoint(code)) {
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
