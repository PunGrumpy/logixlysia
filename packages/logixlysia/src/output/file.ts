import { getStatusCode } from '../helpers/status'
import type { LogLevel, Options, StoreData } from '../interfaces'
import type { PrecomputedLogParts } from '../logger/create-logger'
import type { LoggedRequest } from '../utils/redact'
import { createErrorReporter, reportFormatError } from '../utils/report'
import { sanitizeLogText } from '../utils/sanitize'
import { closeAllFileSinks, getFileSink } from './file-sink'
import { formatJsonLine } from './json-line'

const reportFileError = createErrorReporter(
  'file',
  'failed to write to log file'
)
const reportRotationError = createErrorReporter(
  'rotation',
  'log rotation failed'
)

interface LogToFileInput {
  data: Record<string, unknown>
  filePath: string
  level: LogLevel
  options: Options
  precomputed: PrecomputedLogParts
  request: LoggedRequest
  store: StoreData
}

const resolvePathname = (
  logQueryParams: boolean | undefined,
  { pathname, search }: PrecomputedLogParts
): string => (logQueryParams ? `${pathname}${search}` : pathname)

const resolveStatus = (status: unknown): string =>
  status === undefined || status === null ? '-' : String(getStatusCode(status))

const resolveContext = (context: unknown): string => {
  if (
    context === null ||
    typeof context !== 'object' ||
    Array.isArray(context) ||
    Object.keys(context).length === 0
  ) {
    return ''
  }
  return ` ${sanitizeLogText(context, Number.POSITIVE_INFINITY)}`
}

const formatTextLine = (
  level: LogLevel,
  data: Record<string, unknown>,
  request: LoggedRequest,
  precomputed: PrecomputedLogParts,
  config: Options['config']
): string => {
  const message = typeof data.message === 'string' ? data.message : ''
  const { durationMs, time = new Date() } = precomputed

  const pathname = resolvePathname(config?.logQueryParams, precomputed)
  const head = `${time.toISOString()} ${level} ${request.method} ${sanitizeLogText(pathname, 1024)} ${resolveStatus(data.status)} ${durationMs.toFixed(2)}ms`
  return `${head}${message ? ` ${sanitizeLogText(message)}` : ''}${resolveContext(data.context)}\n`
}

export const logToFile = async (input: LogToFileInput): Promise<void> => {
  const { filePath, level, request, data, options, precomputed } = input
  const { config } = options
  const useTransportsOnly = config?.useTransportsOnly === true
  const disableFileLogging = config?.disableFileLogging === true
  if (useTransportsOnly || disableFileLogging) {
    return
  }

  const onRotationError = (error: unknown): void =>
    reportRotationError(error, config?.onError)

  let report = reportFormatError
  try {
    const line =
      config?.fileFormat === 'json'
        ? `${formatJsonLine(level, data, request, precomputed, options)}\n`
        : formatTextLine(level, data, request, precomputed, config)
    report = reportFileError
    await getFileSink(filePath).write(line, {
      logDirMode: config?.logDirMode,
      logFileMode: config?.logFileMode,
      logRotation: config?.logRotation,
      onRotationError
    })
  } catch (error) {
    report(error, config?.onError)
    throw error
  }
}

/** A network disk may report a lost write only when its file is closed. */
export const closeLogFiles = (options: Options): Promise<void> => {
  const onCloseError = (error: unknown): void =>
    reportFileError(error, options.config?.onError)
  return closeAllFileSinks(onCloseError)
}
