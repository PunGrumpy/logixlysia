import { captureLogData, mergeLogDataContext } from '../context/request-context'
import type { RequestContextStore } from '../context/request-context'
import type { InstanceRecord } from '../context/shared-request'
import type {
  LogFilter,
  LogixlysiaConfig,
  LogLevel,
  Options,
  RequestInfo,
  StoreData
} from '../interfaces'
import { logToTransports } from '../output'
import { addToFile, fileOptions } from '../output/file'
import type { FileSinkOptions } from '../output/file-sink'
import { formatJsonLine } from '../output/json-line'
import type { SamplingRuntime } from '../sampling'
import { streamOf } from '../utils/color'
import { elapsedMs } from '../utils/duration'
import { redact, redactRequest, redactString } from '../utils/redact'
import type { LoggedRequest, RedactRules } from '../utils/redact'
import { isLoggedBy, reportFormatError } from '../utils/report'
import { parseRequestUrlOnce } from '../utils/request-url'
import { formatLogOutput } from './create-logger'
import type { FormatContexts } from './create-logger'
import { resolvePathFilter } from './path-filter'
import type { PathFilter } from './path-filter'

/** With `autoRedact`: the instance's rules, and each request's redacted copy. */
interface Redaction {
  requests: WeakMap<RequestInfo, LoggedRequest>
  rules: RedactRules
}

export interface Sinks {
  file?: FileSinkOptions
  hasInternalLogger: boolean
  hasTransports: boolean
  isEffectivelyDisabled: boolean
  needsUrlParts: boolean
  pathFilter?: PathFilter
  redaction?: Redaction
  /** The console and the file both write the JSON line of a record. */
  sharesJsonLine: boolean
}

export const resolveSinks = (config: LogixlysiaConfig = {}): Sinks => {
  const writesOwnLines = config.useTransportsOnly !== true
  const hasFileLogging =
    writesOwnLines && config.disableFileLogging !== true && !!config.logFilePath
  const hasInternalLogger =
    writesOwnLines && config.disableInternalLogger !== true
  const hasJsonFile = hasFileLogging && config.fileFormat === 'json'
  const hasJsonConsole = hasInternalLogger && config.consoleFormat === 'json'
  const hasTransports = (config.transports?.length ?? 0) > 0

  return {
    file: hasFileLogging ? fileOptions(config) : undefined,
    hasInternalLogger,
    hasTransports,
    isEffectivelyDisabled: !(
      hasTransports ||
      hasFileLogging ||
      hasInternalLogger
    ),
    // Only a text line shows the path, and parsing the URL takes a while.
    needsUrlParts:
      (hasFileLogging && !hasJsonFile) ||
      (hasInternalLogger && !hasJsonConsole),
    pathFilter: resolvePathFilter(config.logFilter),
    redaction:
      config.autoRedact === true
        ? {
            requests: new WeakMap(),
            rules: { keys: config.redactKeys, patterns: config.redactPatterns }
          }
        : undefined,
    sharesJsonLine: hasJsonConsole && hasJsonFile
  }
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
  (!!logFilter?.level &&
    logFilter.level.length > 0 &&
    !logFilter.level.includes(level)) ||
  isExcludedRequest(sinks, request)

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
  formatContexts: FormatContexts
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
  store: StoreData & { dispatch?: InstanceRecord }
}

/** What became of a record: written now, held for the tail verdict, or neither. */
export type EmitOutcome = 'buffered' | 'dropped' | 'written'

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

/** What the context of a request and its sampled lines are kept under. */
export const recordKey = (
  { dispatchKey }: RequestContextStore,
  request: RequestInfo,
  dispatch?: InstanceRecord
): object => dispatch ?? dispatchKey?.(request) ?? request

const loggedRoute = (key: object, { redaction }: Sinks): string | undefined => {
  const route = (key as Partial<InstanceRecord>).shared?.route
  return route !== undefined && redaction
    ? redactString(route, redaction.rules.patterns)
    : route
}

const writeRecord = (input: EmitInput): void => {
  const { contextStore, level, options, sinks, store } = input
  const { redaction } = sinks

  const key = recordKey(contextStore, input.request, store.dispatch)
  const ownData = input.replayed
    ? input.data
    : mergeLogDataContext(input.data, contextStore.peekContext(key))
  const data = redaction ? redact(ownData, redaction.rules) : ownData
  const request = loggedRequest(sinks, input.request)

  const durationMs = input.durationOverride ?? elapsedMs(store.beforeTime)
  const url = sinks.needsUrlParts ? parseRequestUrlOnce(request) : undefined
  const precomputed = {
    durationMs,
    pathname: url?.pathname ?? '',
    route: loggedRoute(key, sinks),
    search: url?.search ?? '',
    time: new Date(input.loggedAt ?? Date.now())
  }

  if (sinks.hasTransports) {
    logToTransports({ data, level, options, precomputed, request, store })
  }
  // Made once, because a value can read differently the next time.
  const jsonLine = sinks.sharesJsonLine
    ? formatJsonLine(level, data, request, precomputed, options)
    : undefined
  const filePath = options.config?.logFilePath
  if (sinks.file && filePath) {
    addToFile(
      { data, filePath, jsonLine, level, options, precomputed, request, store },
      sinks.file
    )
  }
  if (sinks.hasInternalLogger) {
    const formatContext = input.formatContexts[streamOf(level)]
    const line = formatContext.isJson
      ? (jsonLine ?? formatJsonLine(level, data, request, precomputed, options))
      : formatTextLine({
          data,
          formatContext,
          level,
          options,
          precomputed,
          request,
          store
        })
    consoleForLevel(level)(line)
  }
}

/** For a line that the `onError` hook logs: stderr gets the failures of its sinks. */
const withoutHook = (input: EmitInput): EmitInput => {
  const config = { ...input.options.config, onError: undefined }
  const file = input.sinks.file && fileOptions(config)
  return {
    ...input,
    options: { ...input.options, config },
    sinks: { ...input.sinks, file }
  }
}

export const emit = (given: EmitInput): EmitOutcome => {
  const onError = given.options.config?.onError
  const input = onError && isLoggedBy(onError) ? withoutHook(given) : given
  const { contextStore, level, request, sampling, sinks, store } = input
  const { config } = input.options

  if (isSuppressed(sinks, level, config?.logFilter, request)) {
    return 'dropped'
  }

  if (sampling && !input.replayed) {
    const key = recordKey(contextStore, request, store.dispatch)
    const decision = sampling.decide(level, key)
    if (decision === 'drop') {
      return 'dropped'
    }
    if (decision === 'buffer') {
      let captured: Record<string, unknown>
      try {
        captured = captureLogData(input.data, contextStore.peekContext(key))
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
