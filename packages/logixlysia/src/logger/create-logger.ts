import { createRequire } from 'node:module'
import type chalkModule from 'chalk'
import { getStatusCode } from '../helpers/status'
import type { LogLevel, Options, StoreData } from '../interfaces'
import { configuredService } from '../output'
import { isTerminal, streamOf, wantsColor } from '../utils/color'
import type { ConsoleStream } from '../utils/color'
import { isStructuredError, parseError } from '../utils/error'
import { isObject, isRecord } from '../utils/is-record'
import {
  aggregatedErrors,
  errorBudget,
  firstItems,
  stringifyRest
} from '../utils/json'
import type { ItemBudget } from '../utils/json'
import { LineBudget } from '../utils/line-budget'
import type { LoggedRequest } from '../utils/redact'
import { sanitizeLogText } from '../utils/sanitize'
import { frameLines } from '../utils/stack'
import { STATUS_TEXT } from '../utils/status-text'
import {
  CIRCULAR_TEXT,
  REPEATED_TEXT,
  UNSERIALIZABLE_TEXT
} from '../utils/unserializable'

const DEFAULT_SLOW_MS = 500
const DEFAULT_VERY_SLOW_MS = 1000
const METHOD_PAD = 7
const MAX_KEY_LENGTH = 256
const DEFAULT_CONTEXT_DEPTH = 2
const MAX_TTY_VALUE_LENGTH = 200

type Chalk = typeof chalkModule

// chalk detects color support as it loads, a third of this package's import
// time, so it loads when a text logger is created on a terminal and any other
// logger never pays for it. Node before 22.12 cannot require an ES module, and
// a CommonJS bundle leaves import.meta.url undefined so createRequire throws;
// either way the lines stay plain. chalk colors nothing at level 0, for example
// with TERM=dumb, and a background it does not print would name no level.
const resolveColors = (
  { config }: Options,
  stream: ConsoleStream
): Chalk | null => {
  if (
    config?.useColors === false ||
    config?.consoleFormat === 'json' ||
    !wantsColor(stream)
  ) {
    return null
  }
  try {
    const requireChalk = createRequire(import.meta.url)
    const { chalkStderr, default: chalk } = requireChalk('chalk') as {
      chalkStderr: Chalk
      default: Chalk
    }
    const colors = stream === 'stderr' ? chalkStderr : chalk
    return colors.level === 0 ? null : colors
  } catch {
    return null
  }
}

const TIMESTAMP_TOKEN = /yyyy|mm|dd|HH|MM|ss|SSS/gu
const TIMESTAMP_FIELDS = {
  HH: 'Hours',
  MM: 'Minutes',
  SSS: 'Milliseconds',
  dd: 'Date',
  mm: 'Month',
  ss: 'Seconds',
  yyyy: 'FullYear'
} as const
const TTY_TIMESTAMP_PATTERN = 'HH:MM:ss.SSS'
// pino-pretty's `standard` expands to this. The console line has no `l` or `o`
// token, so it uses `SSS` and drops the offset.
const PRETTY_STANDARD = 'yyyy-mm-dd HH:MM:ss.l o'
const PRETTY_EMPTY_LITERAL = "''"
const CONSOLE_STANDARD = 'yyyy-mm-dd HH:MM:ss.SSS'
const ZONE_PREFIX_LENGTH = 'sys:'.length

const parseTranslateTime = (
  translateTime: string
): { isStandard: boolean; isUtc: boolean; pattern: string } => {
  const prefix = translateTime.slice(0, ZONE_PREFIX_LENGTH).toLowerCase()
  const isUtc = prefix === 'utc:'
  const pattern =
    isUtc || prefix === 'sys:'
      ? translateTime.slice(ZONE_PREFIX_LENGTH)
      : translateTime
  return { isStandard: pattern.toLowerCase() === 'standard', isUtc, pattern }
}

// pino-pretty reads every letter outside quotes as a token, so text between
// tokens is quoted. A single quote can only be written inside double quotes.
const quotePrettyLiteral = (literal: string): string =>
  literal
    .split("'")
    .map(part => (/[A-Za-z"]/u.test(part) ? `'${part}'` : part))
    .join(`"'"`)

export const toPinoPrettyTranslateTime = (translateTime: string): string => {
  const { isStandard, isUtc, pattern } = parseTranslateTime(translateTime)
  const zone = isUtc ? 'UTC:' : 'SYS:'
  if (isStandard) {
    return `${zone}${PRETTY_STANDARD}`
  }

  let mask = ''
  let end = 0
  for (const { 0: token, index } of pattern.matchAll(TIMESTAMP_TOKEN)) {
    // Two tokens with nothing between them would read as one longer token.
    mask += index === end && mask !== '' ? PRETTY_EMPTY_LITERAL : ''
    mask += quotePrettyLiteral(pattern.slice(end, index))
    mask += token === 'SSS' ? 'l' : token
    end = index + token.length
  }
  mask += quotePrettyLiteral(pattern.slice(end))
  // An empty mask would make pino-pretty fall back to its default date.
  return `${zone}${mask || PRETTY_EMPTY_LITERAL}`
}

const formatTimestamp = (time: Date, translateTime?: string): string => {
  if (!translateTime) {
    return time.toISOString()
  }
  const { isStandard, isUtc, pattern } = parseTranslateTime(translateTime)
  return (isStandard ? CONSOLE_STANDARD : pattern).replaceAll(
    TIMESTAMP_TOKEN,
    token => {
      const field = TIMESTAMP_FIELDS[token as keyof typeof TIMESTAMP_FIELDS]
      const value = isUtc ? time[`getUTC${field}`]() : time[`get${field}`]()
      return String(field === 'Month' ? value + 1 : value).padStart(
        token.length,
        '0'
      )
    }
  )
}

export const formatDuration = (ms: number): string => {
  if (ms >= 1000) {
    const seconds = ms / 1000
    return `${seconds >= 10 ? Math.round(seconds) : Number(seconds.toFixed(1))}s`
  }
  return ms > 0 && ms < 1 ? `${ms.toFixed(2)}ms` : `${Math.round(ms)}ms`
}

// Padded to the longest word so the method column lines up across levels.
const LEVEL_WORDS: Record<LogLevel, string> = {
  DEBUG: 'DEBUG',
  ERROR: 'ERROR',
  INFO: 'INFO ',
  WARNING: 'WARN '
}

const LEVEL_BACKGROUNDS = new Map<LogLevel, 'bgBlue' | 'bgRed' | 'bgYellow'>([
  ['DEBUG', 'bgBlue'],
  ['ERROR', 'bgRed'],
  ['WARNING', 'bgYellow']
])

const onLevelColor = (colors: Chalk, level: LogLevel, text: string): string =>
  colors[LEVEL_BACKGROUNDS.get(level) ?? 'bgGreen'].black(text)

const METHOD_COLORS = {
  CONNECT: 'cyanBright',
  DELETE: 'red',
  GET: 'green',
  HEAD: 'greenBright',
  OPTIONS: 'cyan',
  PATCH: 'yellowBright',
  POST: 'blue',
  PUT: 'yellow',
  TRACE: 'magenta'
} as const

/** By the hundreds of a status; 600 and up count as 5. */
const STATUS_COLORS: Record<number, 'cyan' | 'green' | 'red' | 'yellow'> = {
  2: 'green',
  3: 'cyan',
  4: 'yellow',
  5: 'red'
}

export interface PrecomputedLogParts {
  durationMs: number
  pathname: string
  /** The route pattern Elysia matched; absent when no route matched. */
  route?: string
  search: string
  /** When the record was logged; a line builder reads the clock without it. */
  time?: Date
}

/** What the placeholders of one line are filled from. */
interface Line {
  config: Options['config']
  data: Record<string, unknown>
  format: FormatContext
  level: LogLevel
  message: string
  precomputed: PrecomputedLogParts
  request: LoggedRequest
  statusCode: number | undefined
  time: Date
}

/** What a logger fixes once for all its lines on one stream. */
export interface FormatContext {
  colors: Chalk | null
  isJson: boolean
  /** The format cut at its placeholders. A number is a place in `placeholders`. */
  parts: (number | string)[]
  /** Each placeholder of the format, once. */
  placeholders: string[]
  serviceToken: string
  slowThreshold: number
  translateTime: string | undefined
  verySlowThreshold: number
}

const hasFields = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && Object.keys(value).length > 0

const printPathname = ({ config, format, precomputed }: Line): string => {
  const text = config?.logQueryParams
    ? `${precomputed.pathname}${precomputed.search}`
    : precomputed.pathname
  return format.colors?.whiteBright(text) ?? text
}

const SLOW_BADGE = '⚡ slow'
const PLACEHOLDER = /(?<placeholder>\{[a-zA-Z]+\})/u

const PLACEHOLDERS: Record<string, (line: Line) => string> = {
  '{context}': ({ config, data }) => {
    // The tree under the line shows it.
    if (config?.showContextTree !== false && hasFields(data.context)) {
      return ''
    }
    const value = data.context
    return typeof value === 'object'
      ? sanitizeLogText(value, Number.POSITIVE_INFINITY)
      : ''
  },
  '{duration}': ({ format, precomputed: { durationMs } }) => {
    const { colors, slowThreshold, verySlowThreshold } = format
    const text = formatDuration(durationMs)
    if (durationMs < slowThreshold) {
      return colors?.green(text) ?? text
    }
    if (durationMs < verySlowThreshold) {
      return colors?.yellow(text) ?? text
    }
    return colors?.red.bold(text) ?? text
  },
  '{epoch}': ({ time }) => String(time.getTime()),
  '{icon}': ({ format: { colors }, level }) =>
    colors ? onLevelColor(colors, level, ' 🦊 ') : LEVEL_WORDS[level],
  '{ip}': ({ config, request }) => {
    if (config?.ip !== true) {
      return ''
    }
    const value =
      request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip')
    // The client can write anything after its address, which has no space.
    return sanitizeLogText(value?.split(/[\s,]/u)[0], 64)
  },
  '{level}': ({ format: { colors }, level }) =>
    colors ? onLevelColor(colors, level, level) : level,
  '{message}': ({ message }) => message,
  '{method}': ({ format: { colors }, request }) => {
    const method = request.method.toUpperCase()
    const color = METHOD_COLORS[method as keyof typeof METHOD_COLORS] ?? 'white'
    const padding = ' '.repeat(Math.max(0, METHOD_PAD - method.length))
    return `${colors?.[color].bold(method) ?? method}${padding}`
  },
  '{now}': ({ format: { colors, translateTime }, time }) => {
    const text = formatTimestamp(time, translateTime)
    return colors?.gray(text) ?? text
  },
  '{path}': printPathname,
  '{pathname}': printPathname,
  '{query}': ({ precomputed }) => precomputed.search,
  '{requestId}': ({ data }) => {
    const value = data.context
    return isObject(value) && 'requestId' in value
      ? sanitizeLogText(String(value.requestId), 128)
      : ''
  },
  '{service}': ({ format }) => format.serviceToken,
  '{speed}': ({ format: { colors, verySlowThreshold }, precomputed }) =>
    precomputed.durationMs >= verySlowThreshold
      ? ` ${colors?.yellow(SLOW_BADGE) ?? SLOW_BADGE}`
      : '',
  '{status}': ({ format: { colors }, statusCode }) => {
    // A line written before the response exists has no status to show.
    if (statusCode === undefined) {
      return '-'
    }
    const text = String(statusCode)
    const hundreds = Math.min(5, Math.floor(statusCode / 100))
    return colors && Number.isFinite(statusCode)
      ? colors[STATUS_COLORS[hundreds] ?? 'gray'](text)
      : text
  },
  '{statusText}': ({ statusCode }) =>
    statusCode === undefined ? '' : (STATUS_TEXT[statusCode] ?? '')
}

const cutFormat = (
  format: string
): Pick<FormatContext, 'parts' | 'placeholders'> => {
  const placeholders = Object.keys(PLACEHOLDERS).filter(name =>
    format.includes(name)
  )
  const parts = format
    .split(PLACEHOLDER)
    .map(part =>
      placeholders.includes(part) ? placeholders.indexOf(part) : part
    )
  return { parts, placeholders }
}

const DEFAULT_FORMAT = cutFormat(
  '{now} {service}{icon} {method} {pathname} {status} {duration} {message}{speed}'
)

const createFormatContext = (
  options: Options,
  stream: ConsoleStream
): FormatContext => {
  const { config } = options
  const colors = resolveColors(options, stream)
  const service = configuredService(options)
  const badge = `[${service}]`
  // Only a pair the user set both halves of is checked at startup, so an unset
  // threshold follows the set one instead of contradicting it.
  const slowThreshold =
    config?.slowThreshold ??
    Math.min(DEFAULT_SLOW_MS, config?.verySlowThreshold ?? DEFAULT_SLOW_MS)
  // Someone watching a terminal knows the date. Piped output keeps the full ISO
  // instant because a machine reads it.
  const usesShortTime =
    config?.timestamp === undefined &&
    config?.customLogFormat === undefined &&
    isTerminal(stream)

  return {
    ...(config?.customLogFormat === undefined
      ? DEFAULT_FORMAT
      : cutFormat(config.customLogFormat)),
    colors,
    isJson: config?.consoleFormat === 'json',
    serviceToken:
      service === undefined ? '' : `${colors?.dim(badge) ?? badge} `,
    slowThreshold,
    translateTime: usesShortTime
      ? TTY_TIMESTAMP_PATTERN
      : config?.timestamp?.translateTime,
    verySlowThreshold:
      config?.verySlowThreshold ?? Math.max(DEFAULT_VERY_SLOW_MS, slowThreshold)
  }
}

/** One of the streams can be a terminal while the other goes to a file. */
export type FormatContexts = Record<ConsoleStream, FormatContext>

export const createFormatContexts = (options: Options): FormatContexts => ({
  stderr: createFormatContext(options, 'stderr'),
  stdout: createFormatContext(options, 'stdout')
})

const treeText = (value: unknown): string =>
  value === null || value === undefined || typeof value === 'bigint'
    ? String(value)
    : sanitizeLogText(value instanceof Error ? value.message : value)

/** As `treeText`, but a terminal shows only the start of a long string. */
const contextText = (value: unknown, isOnTerminal: boolean): string => {
  const text = treeText(value)
  return isOnTerminal &&
    typeof value === 'string' &&
    text.length > MAX_TTY_VALUE_LENGTH
    ? `${text.slice(0, MAX_TTY_VALUE_LENGTH)}… (${value.length} chars)`
    : text
}

/**
 * Whether the tree has a row for each field of `value`. A list, a map, a set,
 * a boxed string or a value with a `toJSON` is not what its own fields say.
 */
const isExpandableObject = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) &&
  !(value instanceof Error) &&
  !(Symbol.iterator in value) &&
  typeof value.toJSON !== 'function' &&
  Object.keys(value).length > 0

type TreeRow = [key: string, text: string, separator?: string]

/** Decides what the rows of one tree leave out once they are long. */
class TreeBudget extends LineBudget {
  #counted = 0
  /** What the rows read of their values, which can be more than they show. */
  readonly #read = new LineBudget(0)
  readonly #rows: readonly TreeRow[]

  constructor(rows: readonly TreeRow[]) {
    super()
    this.#rows = rows
  }

  /** Counts the rows since the last call. Only the row of an object depends on it. */
  countRows(): void {
    for (; this.#counted < this.#rows.length; this.#counted += 1) {
      const [key, text] = this.#rows[this.#counted] as TreeRow
      this.spend(text, key)
    }
  }

  /**
   * The text of a value without rows of its own. Its object is written on the
   * first row that has it, though a longer row before it can have cut it off.
   */
  text(value: object): string {
    if (!this.isSpent || value instanceof Error) {
      return treeText(value)
    }
    if (!this.claim(value)) {
      return REPEATED_TEXT
    }
    this.#read.forget(value)
    const text = stringifyRest(value, this.#read)
    // A date or an id is written as text, and in every row that has it.
    if (!text.startsWith('{') && !text.startsWith('[')) {
      this.forget(value)
    }
    return sanitizeLogText(text)
  }
}

/**
 * Adds to `rows` one by one: `push(...fields)` overflows the stack when a
 * context has very many. `ancestors` holds only the objects on the current
 * path, so a shared sibling still expands until `budget` leaves it out. A flat
 * context, the most common, never makes one.
 */
const addContextRows = (
  rows: TreeRow[],
  fields: Record<string, unknown>,
  depthLeft: number,
  isOnTerminal: boolean,
  prefix = '',
  ancestors = new WeakSet<object>(),
  sharedBudget?: TreeBudget
): void => {
  const names = Object.keys(fields)
  let budget = sharedBudget
  ancestors.add(fields)
  for (const name of names) {
    const safeName = sanitizeLogText(name, MAX_KEY_LENGTH)
    const key = prefix ? `${prefix}.${safeName}` : safeName
    try {
      const value = fields[name]
      if (!isObject(value)) {
        rows.push([key, contextText(value, isOnTerminal)])
        continue
      }
      budget ??= new TreeBudget(rows)
      budget.countRows()
      if (depthLeft <= 1 || !isExpandableObject(value)) {
        rows.push([key, budget.text(value)])
      } else if (ancestors.has(value)) {
        rows.push([key, CIRCULAR_TEXT])
      } else if (budget.claim(value)) {
        addContextRows(
          rows,
          value,
          depthLeft - 1,
          isOnTerminal,
          key,
          ancestors,
          budget
        )
      } else {
        rows.push([key, REPEATED_TEXT])
      }
    } catch {
      // A getter, or a Proxy trap while the value is inspected, threw.
      rows.push([key, UNSERIALIZABLE_TEXT])
    }
  }
  ancestors.delete(fields)
}

const FRAME_START = 'at '
const FRAME_LINE_AND_COLUMN = /:\d+:\d+(?=\)?$)/u
const FILE_URL_PREFIX = /^file:\/\//u
const INTERNAL_FRAME =
  /\/node_modules\/|\\node_modules\\|^(?:node:|bun:|native)/u
const MAX_LOCATION_LENGTH = 256

// Skips the function name up to its opening paren, then takes everything to
// `:line:col`, so a directory name with a space survives. The end is found
// first: an error message can start a line with `at ` too, and one pattern for
// the whole line takes quadratic time on a long one.
const frameLocation = (line: string): string | undefined => {
  const frame = line.trim()
  const end = FRAME_LINE_AND_COLUMN.exec(frame)
  if (end === null || !frame.startsWith(FRAME_START)) {
    return
  }
  // Without a function name, a paren belongs to the path.
  const afterParen = frame.endsWith(')') ? frame.indexOf('(') + 1 : 0
  const start =
    afterParen > 0 && afterParen < end.index ? afterParen : FRAME_START.length
  return start < end.index
    ? frame.slice(start, end.index + end[0].length).replace(FILE_URL_PREFIX, '')
    : undefined
}

/** The first `path:line:col` outside node_modules and the runtime, or undefined. */
const thrownAt = (error: unknown): string | undefined => {
  for (const line of frameLines(error)) {
    const location = frameLocation(line)
    if (location !== undefined && !INTERNAL_FRAME.test(location)) {
      const cwd = process.cwd()
      const isInCwd =
        location.startsWith(`${cwd}/`) || location.startsWith(`${cwd}\\`)
      return sanitizeLogText(
        isInCwd ? location.slice(cwd.length + 1) : location,
        MAX_LOCATION_LENGTH
      )
    }
  }
}

const MAX_CAUSE_LEVELS = 3

const isErrorLike = (
  value: unknown
): value is Record<string, unknown> & { message: string } =>
  isObject(value) &&
  typeof value.message === 'string' &&
  (value instanceof Error ||
    ('name' in value && typeof value.name === 'string'))

/** What an AggregateError holds, from the error itself or from its record. */
const heldErrors = (error: unknown, budget: ItemBudget): unknown[] => {
  let errors: unknown
  if (error instanceof Error) {
    errors = firstItems(aggregatedErrors(error), budget)
  } else if (isRecord(error) && error.name === 'AggregateError') {
    // A normalized record may hold one entry more: how many were left out.
    errors = firstItems(error.errors, { left: errorBudget().left + 1 })
  }
  return errors === undefined ? [] : [errors].flat()
}

/** Tells one by what is printed of it: a record holds a copy of each cause. */
const shownAs = (error: unknown): unknown =>
  isErrorLike(error) && !(error instanceof Error)
    ? ['name', 'message', 'stack'].map(key => String(error[key])).join('\n')
    : error

const addCauseRows = (
  rows: TreeRow[],
  error: unknown,
  above: readonly unknown[] = [],
  budget = errorBudget()
): void => {
  const level = above.length
  if (level >= MAX_CAUSE_LEVELS) {
    return
  }
  const shown = [...above, shownAs(error)]
  const ownCause = isObject(error) ? error.cause : undefined
  const causes = heldErrors(error, budget)
  const indent = '  '.repeat(level)
  const label = `${indent}Caused by:`
  for (const cause of ownCause === undefined ? causes : [...causes, ownCause]) {
    if (!isErrorLike(cause)) {
      rows.push([label, treeText(cause), ' '])
      continue
    }
    // One that leads back to an error above it can still have a cause of its own.
    if (!shown.includes(shownAs(cause))) {
      const name = typeof cause.name === 'string' ? cause.name : 'Error'
      rows.push([label, sanitizeLogText(`${name}: ${cause.message}`), ' '])
      const at = thrownAt(cause)
      if (at !== undefined) {
        rows.push([`${indent}  at`, at, ' '])
      }
    }
    addCauseRows(rows, cause, shown, budget)
  }
}

const addErrorRows = (
  rows: TreeRow[],
  error: unknown,
  mainLineMessage: string
): void => {
  const message = sanitizeLogText(parseError(error))
  if (message !== '' && message !== mainLineMessage) {
    rows.push(['error', message])
  }
  const at = thrownAt(error)
  if (at !== undefined) {
    rows.push(['error.at', at])
  }
  if (isStructuredError(error)) {
    for (const field of ['code', 'why', 'fix', 'link']) {
      if (error[field] !== undefined) {
        rows.push([`error.${field}`, sanitizeLogText(error[field])])
      }
    }
    if (error.internal !== undefined) {
      rows.push(['error.internal', treeText(error.internal)])
    }
  }
  addCauseRows(rows, error)
}

export const buildContextTreeLines = (
  level: LogLevel,
  data: Record<string, unknown>,
  options: Options,
  colors: Chalk | null = resolveColors(options, streamOf(level)),
  mainLineMessage = ''
): string[] => {
  const { config } = options
  if (config?.showContextTree === false) {
    return []
  }

  const rows: TreeRow[] = []
  const depth = config?.contextDepth ?? DEFAULT_CONTEXT_DEPTH
  const fields = data.context
  if (hasFields(fields) && depth >= 1) {
    addContextRows(rows, fields, depth, isTerminal(streamOf(level)))
  }
  if ((level === 'ERROR' || level === 'WARNING') && data.error !== undefined) {
    addErrorRows(rows, data.error, mainLineMessage)
  }

  return rows.map(([key, text, separator = '  '], index) => {
    const branch = index === rows.length - 1 ? '└─' : '├─'
    return `  ${branch} ${colors?.cyan(key) ?? key}${separator}${colors?.white(text) ?? text}`
  })
}

export const formatLogOutput = ({
  data,
  formatContext,
  level,
  options,
  precomputed,
  request
}: {
  data: Record<string, unknown>
  formatContext?: FormatContext
  level: LogLevel
  options: Options
  precomputed: PrecomputedLogParts
  request: LoggedRequest
  store: StoreData
}): { contextLines: string[]; main: string } => {
  const context = formatContext ?? createFormatContext(options, streamOf(level))
  const { colors, parts, placeholders } = context

  // Read here because the tree needs the message too, and two placeholders
  // share the status.
  const message =
    placeholders.includes('{message}') && typeof data.message === 'string'
      ? sanitizeLogText(data.message)
      : ''
  const status =
    placeholders.includes('{status}') || placeholders.includes('{statusText}')
      ? data.status
      : undefined
  const line: Line = {
    config: options.config,
    data,
    format: context,
    level,
    message,
    precomputed,
    request,
    statusCode:
      status === undefined || status === null
        ? undefined
        : getStatusCode(status),
    time: precomputed.time ?? new Date()
  }

  // Once each, however often the format names them: what the user logged can
  // run code when it is read.
  const printed = placeholders.map(name => String(PLACEHOLDERS[name]?.(line)))
  return {
    contextLines: buildContextTreeLines(level, data, options, colors, message),
    main: parts
      .map(part => (typeof part === 'number' ? printed[part] : part))
      .join('')
  }
}
