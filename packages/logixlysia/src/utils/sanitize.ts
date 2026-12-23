import { stringifyForLog } from './json'

/** Every code point `sanitizeLogText` drops or escapes. */
const NEEDS_ESCAPE_REGEX =
  /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/u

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

/** The first `length` units of `text`, or one less if that splits a pair. */
export const cutTo = (text: string, length: number): string => {
  const splitsPair =
    (text.codePointAt(length - 1) ?? 0) > LAST_SINGLE_UNIT_CODE_POINT
  return text.slice(0, splitsPair ? length - 1 : length)
}

const cutToLimit = (text: string, maxLength: number): string =>
  text.length > maxLength ? `${cutTo(text, maxLength)}…` : text

const LINE_FEED = 0x0a
const CARRIAGE_RETURN = 0x0d
const TAB = 0x09

export const sanitizeLogText = (value: unknown, maxLength = 2048): string => {
  const text = toText(value)
  // A clean prefix one unit past the limit already decides the whole output.
  const head = text.length > maxLength ? text.slice(0, maxLength + 1) : text
  if (!NEEDS_ESCAPE_REGEX.test(head)) {
    return cutToLimit(head, maxLength)
  }

  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code === CARRIAGE_RETURN) {
      out += String.raw`\r`
    } else if (code === LINE_FEED) {
      out += String.raw`\n`
    } else if (code === TAB) {
      out += String.raw`\t`
    } else if (isInvisibleCodePoint(code)) {
      out += escapeCodePoint(code)
    } else if (!isControlCodePoint(code)) {
      out += char
    }
    // One unit past the limit lets cutToLimit see a surrogate pair at the cut.
    if (out.length > maxLength) {
      break
    }
  }
  return cutToLimit(out, maxLength)
}
