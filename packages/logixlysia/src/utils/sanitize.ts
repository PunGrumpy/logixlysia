import { stringifyForLog } from './json'

/** What `sanitizeLogText` drops or escapes, but for the byte order mark. */
const UNSAFE =
  /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069]+/gu
/** No pattern finds it on Bun 1.3 when half a surrogate pair is before it. */
const BYTE_ORDER_MARK = '\uFEFF'
const SHORT_ESCAPES: Record<string, string> = {
  '\t': String.raw`\t`,
  '\n': String.raw`\n`,
  '\r': String.raw`\r`
}
const LAST_CONTROL_CODE = 0x9f
const LAST_SINGLE_UNIT_CODE_POINT = 0xff_ff
/** A text is cleaned in parts, as only the start of a long one may be printed. */
const PART_LENGTH = 512

const escapeUnsafe = (characters: string): string => {
  let out = ''
  for (const character of characters) {
    const code = character.codePointAt(0) ?? 0
    out +=
      code > LAST_CONTROL_CODE
        ? `\\u${code.toString(16).padStart(4, '0')}`
        : (SHORT_ESCAPES[character] ?? '')
  }
  return out
}

export const toText = (value: unknown, freeLength?: number): string => {
  if (value === null || value === undefined) {
    return ''
  }
  return typeof value === 'object'
    ? stringifyForLog(value, freeLength)
    : String(value)
}

/** The first `length` units of `text`, or one less if that splits a pair. */
export const cutTo = (text: string, length: number): string => {
  const splitsPair =
    (text.codePointAt(length - 1) ?? 0) > LAST_SINGLE_UNIT_CODE_POINT
  return text.slice(0, splitsPair ? length - 1 : length)
}

export const sanitizeLogText = (value: unknown, maxLength = 2048): string => {
  // No object is left out of the part that is kept.
  const text = toText(value, maxLength)
  // One unit past the limit lets `cutTo` see a surrogate pair at the cut.
  let out = text.slice(0, maxLength + 1)
  if (out.search(UNSAFE) !== -1 || out.includes(BYTE_ORDER_MARK)) {
    out = ''
    for (
      let start = 0;
      start < text.length && out.length <= maxLength;
      start += PART_LENGTH
    ) {
      out += text
        .slice(start, start + PART_LENGTH)
        .replaceAll(UNSAFE, escapeUnsafe)
        .replaceAll(BYTE_ORDER_MARK, String.raw`\ufeff`)
    }
  }
  return out.length > maxLength ? `${cutTo(out, maxLength)}…` : out
}
