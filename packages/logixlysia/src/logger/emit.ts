import { captureLogData, mergeLogDataContext } from '../context/request-context'
import type { RequestContextStore } from '../context/request-context'
import { routeOf } from '../context/route'
import type {
  LogFilter,
  LogLevel,
  Options,
  RequestInfo,
  StoreData
} from '../interfaces'
import { logToTransports } from '../output'
import { logToFile } from '../output/file'
import { formatJsonLine } from '../output/json-line'
import type { SamplingRuntime } from '../sampling'
import { elapsedMs } from '../utils/duration'
import { redact, redactRequest, redactString } from '../utils/redact'
import type { LoggedRequest, RedactRules } from '../utils/redact'
import { createErrorReporter } from '../utils/report'
import type { ErrorReporter } from '../utils/report'
import { parseRequestUrlOnce } from '../utils/request-url'
import { settle } from '../utils/settle'
import { formatLogOutput } from './create-logger'
import type { FormatContext, PrecomputedLogParts } from './create-logger'
import { resolvePathFilter } from './path-filter'
import type { PathFilter } from './path-filter'

/** With `autoRedact`: the instance's rules, and each request's redacted copy. */
interface Redaction {
  requests: WeakMap<RequestInfo, LoggedRequest>
  rules: RedactRules
}

export interface Sinks {
  hasFileLogging: boolean
  hasInternalLogger: boolean
  hasTransports: boolean
  isEffectivelyDisabled: boolean
  needsUrlParts: boolean
  pathFilter?: PathFilter
  redaction?: Redaction
}

export const resolveSinks = (config: Options['config']): Sinks => {
  const useTransportsOnly = config?.useTransportsOnly === true
  const disableInternalLogger = config?.disableInternalLogger === true
  const disableFileLogging = config?.disableFileLogging === true

  const hasTransports = (config?.transports?.length ?? 0) > 0
  const hasFileLogging =
    !(useTransportsOnly || disableFileLogging) && !!config?.logFilePath
  const hasInternalLogger = !(useTransportsOnly || disableInternalLogger)
  const isEffectivelyDisabled = !(
    hasTransports ||
    hasFileLogging ||
    hasInternalLogger
  )
  const needsUrlParts =
    hasFileLogging || (hasInternalLogger && config?.consoleFormat !== 'json')

  return {
    hasFileLogging,
    hasInternalLogger,
    hasTransports,
    isEffectivelyDisabled,
    needsUrlParts,
    pathFilter: resolvePathFilter(config?.logFilter),
    redaction:
      config?.autoRedact === true
        ? {
            requests: new WeakMap(),
            rules: { keys: config.redactKeys, patterns: config.redactPatterns }
          }
        : undefined
  }
}

export const shouldLog = (level: LogLevel, logFilter?: LogFilter): boolean => {
  if (!logFilter?.level || logFilter.level.length === 0) {
    return true
  }
  return logFilter.level.includes(level)
}

export const isExcludedRequest = (
  sinks: Sinks,
  request: RequestInfo
): boolean => sinks.pathFilter?.excludes(request) === true

export const isSuppressed = (
  sinks: Sinks,
  level: LogLevel,
  logFilter: LogFilter | undefined,
  request: RequestInfo
): boolean =>
  sinks.isEffectivelyDisabled ||
  !shouldLog(level, logFilter) ||
  isExcludedRequest(sinks, request)

export const computePrecomputedLogParts = (
  store: StoreData,
  request: LoggedRequest,
  needsUrlParts: boolean,
  durationOverride?: number,
  loggedAt?: number
): PrecomputedLogParts => {
  const durationMs = durationOverride ?? elapsedMs(store.beforeTime)
  const { pathname, search } = needsUrlParts
    ? parseRequestUrlOnce(request)
    : { pathname: '', search: '' }

  return {
    durationMs,
    pathname,
    search,
    time: new Date(loggedAt ?? Date.now())
  }
}

const consoleForLevel = (level: LogLevel): typeof console.log => {
  switch (level) {
    case 'DEBUG': {
      return console.debug
    }
    case 'INFO': {
      return console.info
    }
    case 'WARNING': {
      return console.warn
    }
    case 'ERROR': {
      return console.error
    }
    default: {
      return console.log
    }
  }
}

export interface EmitInput {
  contextStore: RequestContextStore
  data: Record<string, unknown>
  durationOverride?: number
  formatContext: FormatContext
  level: LogLevel
  /** Epoch milliseconds when the record was logged; defaults to now. */
  loggedAt?: number
  options: Options
  /**
   * A record tail sampling held and now writes: sampling has ruled, and its
   * data already carries the context it was logged with.
   */
  replayed?: boolean
  request: RequestInfo
  sampling?: SamplingRuntime
  sinks: Sinks
  store: StoreData & { dispatch?: object }
}

/** What became of a record: written now, held for the tail verdict, or neither. */
export type EmitOutcome = 'buffered' | 'dropped' | 'written'

export const reportFormatError: ErrorReporter = createErrorReporter(
  'format',
  'failed to build a log record'
)

const formatTextLine = (
  input: Parameters<typeof formatLogOutput>[0]
): string => {
  const { main, contextLines } = formatLogOutput(input)
  return contextLines.length > 0 ? `${main}\n${contextLines.join('\n')}` : main
}

/**
 * `request` as the sinks may show it. The rules are fixed per instance, so one
 * masked copy serves every line of a request. Headers are read at its first
 * line: a header set later on a user-built Request does not reach later lines.
 */
export const loggedRequest = (
  { redaction }: Sinks,
  request: RequestInfo
): LoggedRequest => {
  if (redaction === undefined) {
    return request
  }
  let copy = redaction.requests.get(request)
  if (copy === undefined) {
    copy = redactRequest(request, redaction.rules)
    redaction.requests.set(request, copy)
  }
  return copy
}

const writeRecord = ({
  contextStore,
  data,
  durationOverride,
  formatContext,
  level,
  loggedAt,
  options,
  replayed,
  request,
  sinks,
  store
}: EmitInput): void => {
  const { config } = options

  const dataWithContext = replayed
    ? data
    : mergeLogDataContext(
        data,
        contextStore.peekContext(store.dispatch ?? request)
      )
  const { redaction } = sinks
  const logData = redaction
    ? redact(dataWithContext, redaction.rules)
    : dataWithContext
  const logRequest = loggedRequest(sinks, request)

  const precomputed = computePrecomputedLogParts(
    store,
    logRequest,
    sinks.needsUrlParts,
    durationOverride,
    loggedAt
  )
  // Read from `request`: the redacted copy is a different object.
  const route = routeOf(store.dispatch ?? request) ?? routeOf(request)
  if (route !== undefined) {
    precomputed.route = redaction
      ? redactString(route, redaction.rules.patterns)
      : route
  }

  if (sinks.hasTransports) {
    logToTransports({
      data: logData,
      level,
      options,
      precomputed,
      request: logRequest,
      store
    })
  }

  if (sinks.hasFileLogging) {
    const filePath = config?.logFilePath
    if (filePath) {
      settle(
        logToFile({
          data: logData,
          filePath,
          level,
          options,
          precomputed,
          request: logRequest,
          store
        })
      )
    }
  }

  if (!sinks.hasInternalLogger) {
    return
  }

  const line =
    formatContext.consoleFormat === 'json'
      ? formatJsonLine(level, logData, logRequest, precomputed, options)
      : formatTextLine({
          data: logData,
          formatContext,
          level,
          options,
          precomputed,
          request: logRequest,
          store
        })

  consoleForLevel(level)(line)
}

export const emit = (input: EmitInput): EmitOutcome => {
  const {
    contextStore,
    data,
    level,
    options,
    replayed,
    request,
    sampling,
    sinks,
    store
  } = input
  const { config } = options

  if (isSuppressed(sinks, level, config?.logFilter, request)) {
    return 'dropped'
  }

  if (sampling && !replayed) {
    const key = store.dispatch ?? contextStore.dispatchKey?.(request) ?? request
    const decision = sampling.decide(level, key)
    if (decision === 'drop') {
      return 'dropped'
    }
    if (decision === 'buffer') {
      let captured: Record<string, unknown>
      try {
        captured = captureLogData(data, contextStore.peekContext(key))
      } catch (error) {
        reportFormatError(error, config?.onError)
        return 'dropped'
      }
      sampling.buffer(key, {
        data: captured,
        durationMs: input.durationOverride ?? elapsedMs(store.beforeTime),
        level,
        loggedAt: input.loggedAt ?? Date.now()
      })
      return 'buffered'
    }
  }

  try {
    writeRecord(input)
  } catch (error) {
    reportFormatError(error, config?.onError)
  }
  return 'written'
}
