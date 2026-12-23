import { stringifyForLog } from './json'

/** Every character `sanitizeLogText` drops or escapes. */
const UNSAFE =
  /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/u
const SHORT_ESCAPES: Record<string, string> = {
  '\t': String.raw`\t`,
  '\n': String.raw`\n`,
  '\r': String.raw`\r`
}
const LAST_CONTROL_CODE = 0x9f
const LAST_SINGLE_UNIT_CODE_POINT = 0xff_ff

const escapeUnsafe = (character: string): string => {
  const code = character.codePointAt(0) ?? 0
  if (code > LAST_CONTROL_CODE) {
    return UNSAFE.test(character)
      ? `\\u${code.toString(16).padStart(4, '0')}`
      : character
  }
  const isControl = code < 32 || code > 126
  return isControl ? (SHORT_ESCAPES[character] ?? '') : character
}

export const toText = (value: unknown): string => {
  if (value === null || value === undefined) {
    return ''
  }
  return typeof value === 'object' ? stringifyForLog(value) : String(value)
}

/** The first `length` units of `text`, or one less if that splits a pair. */
export const cutTo = (text: string, length: number): string => {
  const splitsPair =
    (text.codePointAt(length - 1) ?? 0) > LAST_SINGLE_UNIT_CODE_POINT
  return text.slice(0, splitsPair ? length - 1 : length)
}

export const sanitizeLogText = (value: unknown, maxLength = 2048): string => {
  const text = toText(value)
  // One unit past the limit lets `cutTo` see a surrogate pair at the cut.
  let out = text.slice(0, maxLength + 1)
  if (UNSAFE.test(out)) {
    out = ''
    for (const character of text) {
      out += escapeUnsafe(character)
      if (out.length > maxLength) {
        break
      }
    }
  }
  return out.length > maxLength ? `${cutTo(out, maxLength)}…` : out
}
