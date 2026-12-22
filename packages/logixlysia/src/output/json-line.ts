import type { LogLevel, Options } from '../interfaces'
import type { PrecomputedLogParts } from '../logger/create-logger'
import { stringifyForLog } from '../utils/json'
import type { LoggedRequest } from '../utils/redact'
import { configuredService, toRecordMeta } from './index'

const LINE_OWNED_KEYS: ReadonlySet<string> = new Set([
  'level',
  'message',
  'timestamp'
])

// JSON allows U+0085, U+2028 and U+2029 raw inside a string, but a reader that splits
// on Unicode line boundaries would cut the record in two. The escaped form is
// the same JSON value.
const NEXT_LINE = String.fromCodePoint(0x85)
const LINE_SEPARATOR = String.fromCodePoint(0x20_28)
const PARAGRAPH_SEPARATOR = String.fromCodePoint(0x20_29)

// Nearly every line has none, and three scans cost far less than a replace.
const escapeLineBreaks = (line: string): string =>
  line.includes(NEXT_LINE) ||
  line.includes(LINE_SEPARATOR) ||
  line.includes(PARAGRAPH_SEPARATOR)
    ? line
        .replaceAll(NEXT_LINE, String.raw`\u0085`)
        .replaceAll(LINE_SEPARATOR, String.raw`\u2028`)
        .replaceAll(PARAGRAPH_SEPARATOR, String.raw`\u2029`)
    : line

export const formatJsonLine = (
  level: LogLevel,
  data: Record<string, unknown>,
  request: LoggedRequest,
  precomputed: PrecomputedLogParts,
  options: Options
): string => {
  const {
    context,
    durationMs,
    error,
    request: requestMeta,
    status,
    ...rest
  } = toRecordMeta({ data, options, precomputed, request })
  const service = configuredService(options)
  const { message } = data
  const restEntries = Object.entries(rest).filter(
    ([key]) =>
      !(
        LINE_OWNED_KEYS.has(key) ||
        (service !== undefined && key === 'service')
      )
  )
  // Entries, not an object literal, because `bun run format` sorts literal
  // keys and this order is the line's key order.
  const line = stringifyForLog(
    Object.fromEntries([
      ['timestamp', (precomputed.time ?? new Date()).toISOString()],
      ['level', level],
      ...(service === undefined ? [] : [['service', service]]),
      ['message', typeof message === 'string' ? message : ''],
      ['request', requestMeta],
      ['status', status],
      ['durationMs', durationMs],
      ['context', context],
      ['error', error],
      ...restEntries
    ])
  )
  return escapeLineBreaks(line)
}
