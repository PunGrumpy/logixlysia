import { createRequire } from 'node:module'
import type chalkModule from 'chalk'
import { getStatusCode } from '../helpers/status'
import type { LogLevel, Options, StoreData } from '../interfaces'
import { stdoutWantsColor } from '../utils/color'
import { isStructuredError, parseError } from '../utils/error'
import { isRecord } from '../utils/is-record'
import { aggregatedErrors, errorBudget, firstErrors } from '../utils/json'
import type { ErrorBudget } from '../utils/json'
import type { LoggedRequest } from '../utils/redact'
import { sanitizeLogText } from '../utils/sanitize'
import { STATUS_TEXT } from '../utils/status-text'
import { CIRCULAR_TEXT, UNSERIALIZABLE_TEXT } from '../utils/unserializable'

const pad2 = (value: number): string => String(value).padStart(2, '0')
const pad3 = (value: number): string => String(value).padStart(3, '0')

const DEFAULT_SLOW_MS = 500
const DEFAULT_VERY_SLOW_MS = 1000
const METHOD_PAD = 7
const MAX_KEY_LENGTH = 256
const DEFAULT_CONTEXT_DEPTH = 2
const MAX_TTY_VALUE_LENGTH = 200

const DEFAULT_LOG_FORMAT =
  '{now} {service}{icon} {method} {pathname} {status} {duration} {message}{speed}'

const FORMAT_TOKENS = [
  'now',
  'epoch',
  'level',
  'icon',
  'duration',
  'method',
  'pathname',
  'path',
  'query',
  'status',
  'statusText',
  'message',
  'ip',
  'context',
  'service',
  'speed',
  'requestId'
] as const

type FormatToken = `{${(typeof FORMAT_TOKENS)[number]}}`

const LOG_FORMAT_REGEX = new RegExp(
  `\\{(?:${FORMAT_TOKENS.join('|')})\\}`,
  'gu'
)

export interface FormattedLogOutput {
  contextLines: string[]
  main: string
}

const isStdoutTty = (): boolean =>
  typeof process !== 'undefined' && process.stdout?.isTTY === true

type ChalkInstance = typeof chalkModule

let loadedChalk: ChalkInstance | null | undefined

// chalk detects color support as it loads, a third of this package's import
// time, so it loads when a text logger is created on a terminal and any other
// logger never pays for it. Node before 22.12 cannot require an ES module, and
// a CommonJS bundle leaves import.meta.url undefined so createRequire throws;
// either way the lines stay plain.
const loadChalk = (): ChalkInstance | null => {
  if (loadedChalk === undefined) {
    try {
      const requireChalk = createRequire(import.meta.url)
      loadedChalk = (requireChalk('chalk') as { default: ChalkInstance })
        .default
    } catch {
      loadedChalk = null
    }
  }
  return loadedChalk
}

// Styling runs only with useColors set, and shouldUseColors leaves it unset
// when chalk cannot load.
const chalk = (): ChalkInstance => loadChalk() as ChalkInstance

// A JSON console line is never styled, so it does not load chalk.
const shouldUseColors = (options: Options): boolean =>
  (options.config?.useColors ?? true) &&
  options.config?.consoleFormat !== 'json' &&
  stdoutWantsColor() &&
  loadChalk() !== null

// pino-pretty's `standard` expands to `yyyy-mm-dd HH:MM:ss.l o`; this
// formatter has no `l` or `o` token, so it uses `SSS` and drops the offset.
const STANDARD_TIMESTAMP_PATTERN = 'yyyy-mm-dd HH:MM:ss.SSS'
const TIMESTAMP_PREFIX_LENGTH = 'sys:'.length
const TTY_TIMESTAMP_PATTERN = 'HH:MM:ss.SSS'

// Someone watching a terminal knows the date. Piped output keeps the full ISO
// instant because a machine reads it.
const resolveTranslateTime = (options: Options): string | undefined => {
  const { config } = options
  if (
    config?.timestamp !== undefined ||
    config?.customLogFormat !== undefined
  ) {
    return config?.timestamp?.translateTime
  }
  return isStdoutTty() ? TTY_TIMESTAMP_PATTERN : undefined
}

const isStandard = (pattern: string): boolean =>
  pattern.toLowerCase() === 'standard'

const resolveTimestampPattern = (
  pattern: string
): { pattern: string; utc: boolean } => {
  const prefix = pattern.slice(0, TIMESTAMP_PREFIX_LENGTH).toLowerCase()
  const utc = prefix === 'utc:'
  const rest =
    utc || prefix === 'sys:' ? pattern.slice(TIMESTAMP_PREFIX_LENGTH) : pattern
  return {
    pattern: isStandard(rest) ? STANDARD_TIMESTAMP_PATTERN : rest,
    utc
  }
}

const TIMESTAMP_TOKEN = /yyyy|mm|dd|HH|MM|ss|SSS/gu
const NEEDS_QUOTING = /[A-Za-z"]/u
const PRETTY_STANDARD = 'yyyy-mm-dd HH:MM:ss.l o'
const PRETTY_EMPTY_LITERAL = "''"

// pino-pretty reads every letter outside quotes as a token, so text between
// tokens is quoted. A single quote can only be written inside double quotes.
const quotePrettyLiteral = (literal: string): string =>
  literal
    .split("'")
    .map(part => (NEEDS_QUOTING.test(part) ? `'${part}'` : part))
    .join(`"'"`)

export const toPinoPrettyTranslateTime = (pattern: string): string => {
  const prefix = pattern.slice(0, TIMESTAMP_PREFIX_LENGTH).toLowerCase()
  const utc = prefix === 'utc:'
  const rest =
    utc || prefix === 'sys:' ? pattern.slice(TIMESTAMP_PREFIX_LENGTH) : pattern
  const zone = utc ? 'UTC:' : 'SYS:'
  if (isStandard(rest)) {
    return `${zone}${PRETTY_STANDARD}`
  }

  let mask = ''
  let end = 0
  for (const match of rest.matchAll(TIMESTAMP_TOKEN)) {
    // Two tokens with nothing between them would read as one longer token.
    mask += match.index === end && mask !== '' ? PRETTY_EMPTY_LITERAL : ''
    mask += quotePrettyLiteral(rest.slice(end, match.index))
    mask += match[0] === 'SSS' ? 'l' : match[0]
    end = match.index + match[0].length
  }
  mask += quotePrettyLiteral(rest.slice(end))
  // An empty mask would make pino-pretty fall back to its default date.
  return `${zone}${mask === '' ? PRETTY_EMPTY_LITERAL : mask}`
}

const formatTimestamp = (date: Date, pattern?: string): string => {
  if (!pattern) {
    return date.toISOString()
  }

  const { pattern: resolved, utc } = resolveTimestampPattern(pattern)

  const yyyy = String(utc ? date.getUTCFullYear() : date.getFullYear())
  const mm = pad2((utc ? date.getUTCMonth() : date.getMonth()) + 1)
  const dd = pad2(utc ? date.getUTCDate() : date.getDate())
  const HH = pad2(utc ? date.getUTCHours() : date.getHours())
  const MM = pad2(utc ? date.getUTCMinutes() : date.getMinutes())
  const ss = pad2(utc ? date.getUTCSeconds() : date.getSeconds())
  const SSS = pad3(utc ? date.getUTCMilliseconds() : date.getMilliseconds())

  return resolved
    .replaceAll('yyyy', yyyy)
    .replaceAll('mm', mm)
    .replaceAll('dd', dd)
    .replaceAll('HH', HH)
    .replaceAll('MM', MM)
    .replaceAll('ss', ss)
    .replaceAll('SSS', SSS)
}

const getIp = (request: LoggedRequest): string => {
  const forwarded = request.headers.get('x-forwarded-for')
  const candidate = forwarded
    ? (forwarded.split(',')[0]?.trim() ?? '')
    : (request.headers.get('x-real-ip') ?? '')
  return sanitizeLogText(candidate, 64)
}

export const formatDuration = (ms: number): string => {
  if (ms >= 1000) {
    const sec = ms / 1000
    if (sec >= 10) {
      return `${Math.round(sec)}s`
    }
    const oneDecimal = sec.toFixed(1)
    return oneDecimal.endsWith('.0') ? `${Math.round(sec)}s` : `${oneDecimal}s`
  }
  if (ms > 0 && ms < 1) {
    return `${ms.toFixed(2)}ms`
  }
  return `${Math.round(ms)}ms`
}

// Only a pair the user set both halves of is checked at startup, so an unset
// threshold follows the set one instead of contradicting it.
const getSlowThresholds = (
  options: Options
): { slow: number; verySlow: number } => {
  const slowThreshold = options.config?.slowThreshold
  const verySlowThreshold = options.config?.verySlowThreshold
  return {
    slow:
      slowThreshold ??
      Math.min(DEFAULT_SLOW_MS, verySlowThreshold ?? DEFAULT_SLOW_MS),
    verySlow:
      verySlowThreshold ??
      Math.max(DEFAULT_VERY_SLOW_MS, slowThreshold ?? DEFAULT_VERY_SLOW_MS)
  }
}

const colorDurationText = (
  ms: number,
  useColors: boolean,
  slow: number,
  verySlow: number
): { text: string; isVerySlow: boolean } => {
  const raw = formatDuration(ms)
  const isVerySlow = ms >= verySlow

  if (!useColors) {
    return { isVerySlow, text: raw }
  }

  let colored = raw
  if (ms < slow) {
    colored = chalk().green(raw)
  } else if (ms < verySlow) {
    colored = chalk().yellow(raw)
  } else {
    colored = chalk().red.bold(raw)
  }

  return { isVerySlow, text: colored }
}

const getSpeedToken = (isVerySlow: boolean, useColors: boolean): string => {
  if (!isVerySlow) {
    return ''
  }
  const badge = '⚡ slow'
  if (!useColors) {
    return ` ${badge}`
  }
  return ` ${chalk().yellow(badge)}`
}

// Padded to the longest word so the method column lines up across levels.
const LEVEL_WORDS: Record<LogLevel, string> = {
  DEBUG: 'DEBUG',
  ERROR: 'ERROR',
  INFO: 'INFO ',
  WARNING: 'WARN '
}

const getLevelIcon = (level: LogLevel, useColors: boolean): string => {
  if (!useColors) {
    return LEVEL_WORDS[level]
  }
  if (level === 'ERROR') {
    return chalk().bgRed.black(' 🦊 ')
  }
  if (level === 'WARNING') {
    return chalk().bgYellow.black(' 🦊 ')
  }
  if (level === 'DEBUG') {
    return chalk().bgBlue.black(' 🦊 ')
  }
  return chalk().bgGreen.black(' 🦊 ')
}

const getColoredLevel = (level: LogLevel, useColors: boolean): string => {
  if (!useColors) {
    return level
  }

  if (level === 'ERROR') {
    return chalk().bgRed.black(level)
  }
  if (level === 'WARNING') {
    return chalk().bgYellow.black(level)
  }
  if (level === 'DEBUG') {
    return chalk().bgBlue.black(level)
  }

  return chalk().bgGreen.black(level)
}

const getColoredMethod = (method: string, useColors: boolean): string => {
  if (!useColors) {
    return method
  }

  const upper = method.toUpperCase()
  if (upper === 'GET') {
    return chalk().green.bold(upper)
  }
  if (upper === 'POST') {
    return chalk().blue.bold(upper)
  }
  if (upper === 'PUT') {
    return chalk().yellow.bold(upper)
  }
  if (upper === 'PATCH') {
    return chalk().yellowBright.bold(upper)
  }
  if (upper === 'DELETE') {
    return chalk().red.bold(upper)
  }
  if (upper === 'OPTIONS') {
    return chalk().cyan.bold(upper)
  }
  if (upper === 'HEAD') {
    return chalk().greenBright.bold(upper)
  }
  if (upper === 'TRACE') {
    return chalk().magenta.bold(upper)
  }
  if (upper === 'CONNECT') {
    return chalk().cyanBright.bold(upper)
  }

  return chalk().white.bold(upper)
}

const getColoredMethodToken = (method: string, useColors: boolean): string => {
  const upper = method.toUpperCase()
  const padding = ' '.repeat(Math.max(0, METHOD_PAD - upper.length))
  return getColoredMethod(upper, useColors) + padding
}

const getColoredStatus = (statusCode: number, useColors: boolean): string => {
  const status = String(statusCode)
  if (!(useColors && Number.isFinite(statusCode))) {
    return status
  }

  if (statusCode >= 500) {
    return chalk().red(status)
  }
  if (statusCode >= 400) {
    return chalk().yellow(status)
  }
  if (statusCode >= 300) {
    return chalk().cyan(status)
  }
  if (statusCode >= 200) {
    return chalk().green(status)
  }
  return chalk().gray(status)
}

const getColoredTimestamp = (timestamp: string, useColors: boolean): string => {
  if (!useColors) {
    return timestamp
  }

  return chalk().gray(timestamp)
}

const getColoredPathname = (pathname: string, useColors: boolean): string => {
  if (!useColors) {
    return pathname
  }

  return chalk().whiteBright(pathname)
}

const getStatusText = (statusCode: number): string => {
  const text = STATUS_TEXT[statusCode]
  return text ?? ''
}

const getServiceToken = (options: Options, useColors: boolean): string => {
  const name = options.config?.service?.trim()
  if (!name) {
    return ''
  }
  const bracketed = `[${name}]`
  if (!useColors) {
    return `${bracketed} `
  }
  return `${chalk().dim(bracketed)} `
}

export interface FormatContext {
  consoleFormat: 'json' | 'text'
  format: string
  serviceToken: string
  slowThreshold: number
  tokens: Set<string>
  translateTime: string | undefined
  useColors: boolean
  verySlowThreshold: number
}

export const createFormatContext = (options: Options): FormatContext => {
  const { config } = options
  const useColors = shouldUseColors(options)
  const format = config?.customLogFormat ?? DEFAULT_LOG_FORMAT
  const tokens = new Set(format.match(LOG_FORMAT_REGEX))
  const { slow: slowThreshold, verySlow: verySlowThreshold } =
    getSlowThresholds(options)
  const serviceToken = getServiceToken(options, useColors)

  return {
    consoleFormat: config?.consoleFormat ?? 'text',
    format,
    serviceToken,
    slowThreshold,
    tokens,
    translateTime: resolveTranslateTime(options),
    useColors,
    verySlowThreshold
  }
}

const stringifyTreeValue = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  if (value === undefined) {
    return 'undefined'
  }
  if (typeof value === 'string') {
    return sanitizeLogText(value)
  }
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value)
  }
  if (value instanceof Error) {
    return sanitizeLogText(value.message)
  }
  return sanitizeLogText(value)
}

const isExpandableObject = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !(value instanceof Error) &&
  !(value instanceof Date)

const shortenForTty = (value: unknown, text: string): string =>
  typeof value === 'string' && text.length > MAX_TTY_VALUE_LENGTH
    ? `${text.slice(0, MAX_TTY_VALUE_LENGTH)}… (${value.length} chars)`
    : text

/** `ancestors` holds only the objects on the current path, so a shared sibling still expands. */
const collectContextEntries = (
  obj: Record<string, unknown>,
  prefix: string,
  depthRemaining: number,
  shortenStrings: boolean,
  ancestors = new WeakSet<object>()
): [string, string][] => {
  const out: [string, string][] = []
  ancestors.add(obj)
  try {
    for (const k of Object.keys(obj)) {
      const safeKey = sanitizeLogText(k, MAX_KEY_LENGTH)
      const key = prefix ? `${prefix}.${safeKey}` : safeKey
      try {
        out.push(
          ...collectFieldEntries(
            key,
            obj[k],
            depthRemaining,
            shortenStrings,
            ancestors
          )
        )
      } catch {
        // A getter, or a Proxy trap while the value is inspected, threw.
        out.push([key, UNSERIALIZABLE_TEXT])
      }
    }
  } finally {
    ancestors.delete(obj)
  }
  return out
}

const collectFieldEntries = (
  key: string,
  value: unknown,
  depthRemaining: number,
  shortenStrings: boolean,
  ancestors: WeakSet<object>
): [string, string][] => {
  const expandable = isExpandableObject(value) && depthRemaining > 1
  if (expandable && ancestors.has(value)) {
    return [[key, CIRCULAR_TEXT]]
  }
  if (expandable) {
    return collectContextEntries(
      value,
      key,
      depthRemaining - 1,
      shortenStrings,
      ancestors
    )
  }
  const text = stringifyTreeValue(value)
  return [[key, shortenStrings ? shortenForTty(value, text) : text]]
}

type TreeEntry = [key: string, value: string, separator?: string]

const DEFAULT_ENTRY_SEPARATOR = '  '

const formatEntriesToTreeLines = (
  entries: TreeEntry[],
  useColors: boolean
): string[] => {
  if (entries.length === 0) {
    return []
  }

  const lines: string[] = []
  const last = entries.length - 1
  for (let i = 0; i < entries.length; i += 1) {
    const branch = i === last ? '└─' : '├─'
    const pair = entries[i]
    if (!pair) {
      continue
    }
    const [k, v, separator = DEFAULT_ENTRY_SEPARATOR] = pair
    const keyPart = useColors ? chalk().cyan(k) : k
    const valPart = useColors ? chalk().white(v) : v
    lines.push(`  ${branch} ${keyPart}${separator}${valPart}`)
  }
  return lines
}

const FRAME_START = 'at '
const FRAME_LINE_AND_COLUMN_REGEX = /:\d+:\d+(?=\)?$)/u
const PATH_SEPARATORS = ['/', '\\'] as const
const FILE_URL_PREFIX = 'file://'
const MAX_LOCATION_LENGTH = 256

const isInternalFrame = (location: string): boolean =>
  location.includes('/node_modules/') ||
  location.includes('\\node_modules\\') ||
  location.startsWith('node:') ||
  location.startsWith('bun:') ||
  location.startsWith('native')

const relativeToCwd = (location: string): string => {
  const cwd = process.cwd()
  for (const separator of PATH_SEPARATORS) {
    const prefix = `${cwd}${separator}`
    if (location.startsWith(prefix)) {
      return location.slice(prefix.length)
    }
  }
  return location
}

// Skips the function name up to its opening paren, then takes everything to
// `:line:col`, so a directory name with a space survives. The end is found
// first: an error message can start a line with `at ` too, and one pattern for
// the whole line takes quadratic time on a long one.
const frameLocation = (line: string): string | undefined => {
  const frame = line.trim()
  if (!frame.startsWith(FRAME_START)) {
    return
  }
  const end = FRAME_LINE_AND_COLUMN_REGEX.exec(frame)
  if (end === null) {
    return
  }
  const afterParen = frame.indexOf('(') + 1
  const start =
    afterParen > 0 && afterParen < end.index ? afterParen : FRAME_START.length
  if (start >= end.index) {
    return
  }
  const location = frame.slice(start, end.index + end[0].length)
  return location.startsWith(FILE_URL_PREFIX)
    ? location.slice(FILE_URL_PREFIX.length)
    : location
}

/** The first `path:line:col` outside node_modules and the runtime, or undefined. */
const thrownAt = (stack: string): string | undefined => {
  for (const line of stack.split('\n')) {
    const location = frameLocation(line)
    if (location !== undefined && !isInternalFrame(location)) {
      return relativeToCwd(location)
    }
  }
}

const MAX_CAUSE_LEVELS = 3
const CAUSE_LABEL = 'Caused by:'
const CAUSE_INDENT = '  '
const CAUSE_SEPARATOR = ' '

interface ErrorLike {
  message: string
  name?: unknown
}

const isErrorLike = (value: unknown): value is ErrorLike =>
  typeof value === 'object' &&
  value !== null &&
  'message' in value &&
  typeof value.message === 'string' &&
  (value instanceof Error ||
    ('name' in value && typeof value.name === 'string'))

const stackLocation = (error: unknown): string | undefined => {
  const stack =
    typeof error === 'object' && error !== null && 'stack' in error
      ? error.stack
      : undefined
  return typeof stack === 'string' ? thrownAt(stack) : undefined
}

const readCause = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'cause' in error
    ? error.cause
    : undefined

/** What an AggregateError holds, from the error itself or from its record. */
const readErrors = (error: unknown, budget: ErrorBudget): unknown[] => {
  let errors: unknown
  if (error instanceof Error) {
    errors = firstErrors(aggregatedErrors(error), budget)
  } else if (isRecord(error) && error.name === 'AggregateError') {
    // A normalized record may hold one entry more: how many were left out.
    errors = firstErrors(error.errors, { left: errorBudget().left + 1 })
  }
  if (errors === undefined) {
    return []
  }
  return Array.isArray(errors) ? errors : [errors]
}

const collectCauseEntries = (
  error: unknown,
  level = 0,
  seen = new Set<unknown>([error]),
  budget = errorBudget()
): TreeEntry[] => {
  const entries: TreeEntry[] = []
  if (level >= MAX_CAUSE_LEVELS) {
    return entries
  }
  const ownCause = readCause(error)
  const causes = readErrors(error, budget)
  for (const cause of ownCause === undefined ? causes : [...causes, ownCause]) {
    if (seen.has(cause)) {
      continue
    }
    // Two equal strings are two failures; only an object can loop back.
    if (isRecord(cause)) {
      seen.add(cause)
    }
    const label = `${CAUSE_INDENT.repeat(level)}${CAUSE_LABEL}`
    if (!isErrorLike(cause)) {
      entries.push([label, stringifyTreeValue(cause), CAUSE_SEPARATOR])
      continue
    }
    const name = typeof cause.name === 'string' ? cause.name : 'Error'
    entries.push([
      label,
      sanitizeLogText(`${name}: ${cause.message}`),
      CAUSE_SEPARATOR
    ])
    const at = stackLocation(cause)
    if (at !== undefined) {
      entries.push([
        `${CAUSE_INDENT.repeat(level + 1)}at`,
        sanitizeLogText(at, MAX_LOCATION_LENGTH),
        CAUSE_SEPARATOR
      ])
    }
    entries.push(...collectCauseEntries(cause, level + 1, seen, budget))
  }
  return entries
}

const collectStructuredErrorEntries = (
  error: unknown,
  mainLineMessage: string
): TreeEntry[] => {
  const entries: TreeEntry[] = []
  const msg = parseError(error)
  const safeMessage = msg ? sanitizeLogText(msg) : ''
  if (safeMessage && safeMessage !== mainLineMessage) {
    entries.push(['error', safeMessage])
  }
  const at = stackLocation(error)
  if (at !== undefined) {
    entries.push(['error.at', sanitizeLogText(at, MAX_LOCATION_LENGTH)])
  }
  if (isStructuredError(error)) {
    if (error.code !== undefined) {
      entries.push(['error.code', sanitizeLogText(error.code)])
    }
    if (error.why !== undefined) {
      entries.push(['error.why', sanitizeLogText(error.why)])
    }
    if (error.fix !== undefined) {
      entries.push(['error.fix', sanitizeLogText(error.fix)])
    }
    if (error.link !== undefined) {
      entries.push(['error.link', sanitizeLogText(error.link)])
    }
    if (error.internal !== undefined) {
      entries.push(['error.internal', stringifyTreeValue(error.internal)])
    }
  }
  entries.push(...collectCauseEntries(error))
  return entries
}

export const buildContextTreeLines = (
  level: LogLevel,
  data: Record<string, unknown>,
  options: Options,
  useColors: boolean = shouldUseColors(options),
  mainLineMessage = ''
): string[] => {
  if (options.config?.showContextTree === false) {
    return []
  }

  const depth = options.config?.contextDepth ?? DEFAULT_CONTEXT_DEPTH

  const entries: TreeEntry[] = []

  const ctx = data.context
  if (
    ctx &&
    typeof ctx === 'object' &&
    !Array.isArray(ctx) &&
    Object.keys(ctx as object).length > 0 &&
    depth >= 1
  ) {
    entries.push(
      ...collectContextEntries(
        ctx as Record<string, unknown>,
        '',
        depth,
        isStdoutTty()
      )
    )
  }

  if ((level === 'ERROR' || level === 'WARNING') && data.error !== undefined) {
    entries.push(...collectStructuredErrorEntries(data.error, mainLineMessage))
  }

  return formatEntriesToTreeLines(entries, useColors)
}

const getContextString = (value: unknown): string => {
  if (typeof value === 'object' && value !== null) {
    return sanitizeLogText(value, Number.POSITIVE_INFINITY)
  }

  return ''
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

const getTimestampTokens = (
  tokens: Set<string>,
  translateTime: string | undefined,
  useColors: boolean,
  time: Date | undefined
): { timestamp: string; epoch: string } => {
  if (!(tokens.has('{now}') || tokens.has('{epoch}'))) {
    return { epoch: '', timestamp: '' }
  }
  const now = time ?? new Date()
  const epoch = tokens.has('{epoch}') ? String(now.getTime()) : ''
  if (!tokens.has('{now}')) {
    return { epoch, timestamp: '' }
  }
  const rawTimestamp = formatTimestamp(now, translateTime)
  return { epoch, timestamp: getColoredTimestamp(rawTimestamp, useColors) }
}

const getMessageToken = (
  tokens: Set<string>,
  data: Record<string, unknown>
): string => {
  if (!tokens.has('{message}')) {
    return ''
  }
  return typeof data.message === 'string' ? sanitizeLogText(data.message) : ''
}

const getPathnameTokens = (
  tokens: Set<string>,
  config: Options['config'],
  useColors: boolean,
  { pathname: rawPathname, search }: PrecomputedLogParts
): { coloredPathname: string; query: string } => {
  const needsPathname = tokens.has('{pathname}') || tokens.has('{path}')
  const needsQuery = tokens.has('{query}')
  if (!(needsPathname || needsQuery)) {
    return { coloredPathname: '', query: '' }
  }

  const query = needsQuery ? search : ''
  if (!needsPathname) {
    return { coloredPathname: '', query }
  }
  const pathname = config?.logQueryParams
    ? `${rawPathname}${search}`
    : rawPathname
  return { coloredPathname: getColoredPathname(pathname, useColors), query }
}

// A line written before the response exists has no status to show.
const NO_STATUS = '-'

const getStatusTokens = (
  tokens: Set<string>,
  data: Record<string, unknown>,
  useColors: boolean
): { coloredStatus: string; statusText: string } => {
  const needsStatus = tokens.has('{status}')
  const needsStatusText = tokens.has('{statusText}')
  if (!(needsStatus || needsStatusText)) {
    return { coloredStatus: '', statusText: '' }
  }
  const statusValue = data.status
  if (statusValue === null || statusValue === undefined) {
    return {
      coloredStatus: needsStatus ? NO_STATUS : '',
      statusText: ''
    }
  }
  const statusCode = getStatusCode(statusValue)
  return {
    coloredStatus: needsStatus ? getColoredStatus(statusCode, useColors) : '',
    statusText: needsStatusText ? getStatusText(statusCode) : ''
  }
}

const getIpToken = (
  tokens: Set<string>,
  request: LoggedRequest,
  config: Options['config']
): string => (config?.ip === true && tokens.has('{ip}') ? getIp(request) : '')

const hasNonEmptyContext = (
  context: unknown
): context is Record<string, unknown> =>
  context !== null &&
  context !== undefined &&
  typeof context === 'object' &&
  !Array.isArray(context) &&
  Object.keys(context as object).length > 0

const getContextToken = (
  tokens: Set<string>,
  data: Record<string, unknown>,
  config: Options['config']
): string => {
  if (!tokens.has('{context}')) {
    return ''
  }
  const showTree = config?.showContextTree !== false
  if (showTree && hasNonEmptyContext(data.context)) {
    return ''
  }
  return getContextString(data.context)
}

const getDurationTokens = (
  tokens: Set<string>,
  useColors: boolean,
  slowThreshold: number,
  verySlowThreshold: number,
  { durationMs }: PrecomputedLogParts
): { coloredDuration: string; speedToken: string } => {
  const needsDuration = tokens.has('{duration}')
  const needsSpeed = tokens.has('{speed}')
  if (!(needsDuration || needsSpeed)) {
    return { coloredDuration: '', speedToken: '' }
  }
  const { text, isVerySlow } = colorDurationText(
    durationMs,
    useColors,
    slowThreshold,
    verySlowThreshold
  )
  return {
    coloredDuration: needsDuration ? text : '',
    speedToken: needsSpeed ? getSpeedToken(isVerySlow, useColors) : ''
  }
}

const getRequestIdToken = (
  tokens: Set<string>,
  data: Record<string, unknown>
): string => {
  if (!tokens.has('{requestId}')) {
    return ''
  }
  const ctx = data.context
  if (typeof ctx !== 'object' || ctx === null || !('requestId' in ctx)) {
    return ''
  }
  return sanitizeLogText(
    String((ctx as Record<string, unknown>).requestId),
    128
  )
}

export const formatLogOutput = ({
  level,
  request,
  data,
  options,
  formatContext,
  precomputed
}: {
  level: LogLevel
  request: LoggedRequest
  data: Record<string, unknown>
  store: StoreData
  options: Options
  formatContext?: FormatContext
  precomputed: PrecomputedLogParts
}): FormattedLogOutput => {
  const { config } = options
  const {
    format,
    serviceToken,
    slowThreshold,
    tokens,
    translateTime,
    useColors,
    verySlowThreshold
  } = formatContext ?? createFormatContext(options)

  const { timestamp, epoch } = getTimestampTokens(
    tokens,
    translateTime,
    useColors,
    precomputed.time
  )
  const message = getMessageToken(tokens, data)
  const { coloredPathname, query } = getPathnameTokens(
    tokens,
    config,
    useColors,
    precomputed
  )
  const { coloredStatus, statusText } = getStatusTokens(tokens, data, useColors)
  const ip = getIpToken(tokens, request, config)
  const ctxString = getContextToken(tokens, data, config)
  const coloredLevel = tokens.has('{level}')
    ? getColoredLevel(level, useColors)
    : ''
  const coloredMethod = tokens.has('{method}')
    ? getColoredMethodToken(request.method, useColors)
    : ''
  const { coloredDuration, speedToken } = getDurationTokens(
    tokens,
    useColors,
    slowThreshold,
    verySlowThreshold,
    precomputed
  )
  const icon = tokens.has('{icon}') ? getLevelIcon(level, useColors) : ''
  const requestId = getRequestIdToken(tokens, data)

  const tokenMap: Record<FormatToken, string> = {
    '{context}': ctxString,
    '{duration}': coloredDuration,
    '{epoch}': epoch,
    '{icon}': icon,
    '{ip}': ip,
    '{level}': coloredLevel,
    '{message}': message,
    '{method}': coloredMethod,
    '{now}': timestamp,
    '{pathname}': coloredPathname,
    '{path}': coloredPathname,
    '{query}': query,
    '{requestId}': requestId,
    '{service}': serviceToken,
    '{speed}': speedToken,
    '{statusText}': statusText,
    '{status}': coloredStatus
  }

  const main = format.replaceAll(
    LOG_FORMAT_REGEX,
    match => tokenMap[match as FormatToken]
  )

  const contextLines = buildContextTreeLines(
    level,
    data,
    options,
    useColors,
    message
  )

  return { contextLines, main }
}
