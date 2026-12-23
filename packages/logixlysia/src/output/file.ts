import { getStatusCode } from '../helpers/status'
import type {
  LogLevel,
  Options,
  SinkErrorContext,
  StoreData
} from '../interfaces'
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

const formatLine = ({
  data,
  level,
  options,
  precomputed,
  request
}: LogToFileInput): string =>
  options.config?.fileFormat === 'json'
    ? `${formatJsonLine(level, data, request, precomputed, options)}\n`
    : formatTextLine(level, data, request, precomputed, options.config)

const reportFailedWrite = async (
  written: Promise<void>,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  try {
    await written
  } catch (error) {
    reportFileError(error, onError)
    throw error
  }
}

/**
 * Not an async function: one holds what it was called with until it ends, and
 * a slow disk would then keep every record that waits for it.
 */
export const logToFile = (input: LogToFileInput): Promise<void> => {
  const { config } = input.options
  if (config?.useTransportsOnly || config?.disableFileLogging) {
    return Promise.resolve()
  }
  const onError = config?.onError
  let line: string
  try {
    line = formatLine(input)
  } catch (error) {
    reportFormatError(error, onError)
    return Promise.reject(error)
  }
  return reportFailedWrite(
    getFileSink(input.filePath).write(line, {
      logDirMode: config?.logDirMode,
      logFileMode: config?.logFileMode,
      logRotation: config?.logRotation,
      onRotationError: error => reportRotationError(error, onError)
    }),
    onError
  )
}

/** A network disk may report a lost write only when its file is closed. */
export const closeLogFiles = (options: Options): Promise<void> => {
  const onCloseError = (error: unknown): void =>
    reportFileError(error, options.config?.onError)
  return closeAllFileSinks(onCloseError)
}
